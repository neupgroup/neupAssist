import "server-only";
import { prisma } from "@neup/core/database/prisma";
import { contextManager, isContextRequest } from "@/services/request/context-manager";
import { requestModel } from "@/services/models";
import { defaultModel as defaultGoogleModel } from "@/services/models/google.default";
import { defaultModel as defaultNvidiaModel } from "@/services/models/nvidia.default";
import { logServiceRun } from "@/services/service-logger";
import { contextTools, executeContextTool, formatToolResult, type ToolDefinition } from "@/services/tools";
import { callMcpTool, discoverMcpTools, getApplicationMcpEndpoints, type McpToolDefinition } from "@/services/mcp/client";
import { ensureAccount } from "@neup/shared/account/self";
import { logApplicationError } from "@/app/server-logger";
import { generateChatTitle } from "@/services/chat-title";

const directNiaBlockGuideline = 'If application data contains a complete <nia block="name">...</nia> element, preserve the element and its contents verbatim. Do not summarize, rewrite, or convert its contents to Markdown unless the user explicitly asks for that conversion.';
export const chatModes = ["free", "freeWithoutApp", "closedInOneApp", "closedInMultiApp"] as const;
export type ChatMode = typeof chatModes[number];

/** Lists one page of the most recently updated chats for an account. */
export async function listChats(accountId: string | undefined, limit = 10, offset = 0) {
  await logServiceRun("chat.list", { limit, offset });
  const where = accountId ? { account_id: accountId } : { account_id: null };
  const [chats, total] = await prisma.$transaction([
    prisma.chat.findMany({ where, select: { id: true, title: true, mode: true, lastUpdated: true }, orderBy: { lastUpdated: "desc" }, take: limit, skip: offset }),
    prisma.chat.count({ where }),
  ]);
  return { chats, pagination: { limit, offset, total, hasMore: offset + chats.length < total } };
}

/** Updates an owned chat title or pinned state. */
export async function updateChatDetails(chatId: string, accountId: string, title: string) {
  const result = await prisma.chat.updateMany({ where: { id: chatId, account_id: accountId }, data: { title: title.trim().slice(0, 120) } });
  return result.count > 0;
}

/** Creates an empty chat and returns its public identity. */
export async function createChat(accountId: string | undefined, title = "New chat", mode: ChatMode = "free", applicationIds: string[] = []) {
  await logServiceRun("chat.create");
  const selectedApplicationIds = [...new Set(applicationIds)];
  if ((mode === "free" || mode === "freeWithoutApp") && selectedApplicationIds.length > 0) throw new Error("Application selections are only supported in closed chat modes.");
  if (mode === "closedInOneApp" && selectedApplicationIds.length !== 1) throw new Error("Choose exactly one connected application for this chat mode.");
  if (mode === "closedInMultiApp" && selectedApplicationIds.length < 1) throw new Error("Choose at least one connected application for this chat mode.");
  const chat = await prisma.chat.create({ data: { title: title.trim().slice(0, 120) || "New chat", account_id: accountId ?? null, mode, applications: { create: selectedApplicationIds.map((application_id) => ({ application_id })) } }, select: { id: true, title: true, mode: true, applications: { select: { application_id: true } } } });
  return { id: chat.id, title: chat.title, mode: chat.mode, applicationIds: chat.applications.map(({ application_id }) => application_id) };
}

/** Loads a page of messages in chronological order for one account-owned chat. */
export async function listChatMessages(chatId: string, accountId: string | undefined, limit = 20, offset = 0) {
  await logServiceRun("chat.messages.list", { chatId, limit, offset });
  const chat = await prisma.chat.findFirst({ where: { id: chatId, ...(accountId ? { account_id: accountId } : { account_id: null }) }, select: { id: true } });
  if (!chat) return null;
  const [messages, total] = await prisma.$transaction([
    prisma.message.findMany({ where: { chat_id: chatId }, orderBy: [{ sent_on: "asc" }, { id: "asc" }], skip: offset, take: limit, select: { id: true, type: true, content: true, sent_on: true } }),
    prisma.message.count({ where: { chat_id: chatId } }),
  ]);
  return { messages: messages.map(({ type, ...message }) => ({ ...message, role: type === "userSent" ? "user" as const : type === "intelligenceReply" ? "assistant" as const : "notification" as const })), pagination: { limit, offset, total, hasMore: offset + messages.length < total } };
}

/** Loads a chat and converts stored messages to the conversation format. */
export async function getChat(chatId: string, accountId: string) {
  await logServiceRun("chat.get", { chatId });
  const chat = await prisma.chat.findFirst({ where: { id: chatId, account_id: accountId }, select: { id: true, title: true, status: true, mode: true, applications: { select: { application_id: true } }, messages: { orderBy: [{ sent_on: "asc" }, { id: "asc" }], select: { type: true, content: true } } } });
  if (!chat) return null;
  return { id: chat.id, title: chat.title, status: chat.status, mode: chat.mode, applicationIds: chat.applications.map(({ application_id }) => application_id), messages: chat.messages.map((message) => ({ role: message.type === "userSent" ? "user" as const : "assistant" as const, text: message.content })) };
}

/** Loads the latest messages needed to render a saved chat on the server. */
export async function getRecentChat(chatId: string, accountId: string, messageLimit = 10) {
  await logServiceRun("chat.get_recent", { chatId, messageLimit });
  const chat = await prisma.chat.findFirst({ where: { id: chatId, account_id: accountId }, select: { id: true, title: true, status: true, mode: true, applications: { select: { application_id: true } }, messages: { orderBy: [{ sent_on: "desc" }, { id: "desc" }], take: messageLimit, select: { type: true, content: true } } } });
  if (!chat) return null;
  return { id: chat.id, title: chat.title, status: chat.status, mode: chat.mode, applicationIds: chat.applications.map(({ application_id }) => application_id), messages: chat.messages.reverse().map((message) => ({ role: message.type === "userSent" ? "user" as const : "assistant" as const, text: message.content })) };
}

/** Deletes a saved chat and its related messages. */
export async function deleteChat(chatId: string) {
  await logServiceRun("chat.delete", { chatId });
  const result = await prisma.chat.deleteMany({ where: { id: chatId } });
  return result.count > 0;
}

/** Deletes every chat and cascading message owned by one account. */
export async function deleteAllAccountChats(accountId: string) {
  await logServiceRun("chat.delete_all", { accountId });
  const result = await prisma.chat.deleteMany({ where: { account_id: accountId } });
  return result.count;
}

export type ChatMessage = { role: "user" | "assistant"; content: string };

type SavedCredential = {
  provider: string;
  model: string | null;
  key: string;
};

type ResolvedCredential = SavedCredential & { model: string };

const CHAT_REQUEST_ATTEMPTS = 5;

/** Resolves provider defaults and returns at most one credential per provider. */
function getFallbackCredentials(credentials: SavedCredential[]): ResolvedCredential[] {
  const providers = new Set<string>();
  const resolved: ResolvedCredential[] = [];

  for (const credential of credentials) {
    const provider = credential.provider.trim().toLowerCase();
    const model = credential.model?.trim() || (provider === "google" ? defaultGoogleModel : provider === "nvidia" ? defaultNvidiaModel : "");
    if (!provider || !model || providers.has(provider)) continue;
    providers.add(provider);
    resolved.push({ ...credential, model });
    if (resolved.length === 5) break;
  }

  return resolved;
}

/** Tries saved providers in order and returns the first successful model response. */
async function requestWithFallback(credentials: ResolvedCredential[], messages: ChatMessage[], tools: ToolDefinition[]) {
  let lastFailure: { error: string; status: number } | null = null;

  for (const credential of credentials) {
    const provider = credential.provider.trim().toLowerCase();
    const model = credential.model.trim();
    const result = await requestModel({ provider, model, apiKey: credential.key, messages, tools });
    if (!("error" in result)) return { result, provider: credential.provider, model } as const;
    lastFailure = result;
  }

  return {
    result: lastFailure ?? { error: "No saved AI provider is available.", status: 409 },
    provider: credentials[0]?.provider ?? "",
    model: credentials[0]?.model ?? "",
  } as const;
}

/** Retries failed or empty model responses before returning a safe chat fallback. */
async function requestChatResponse(credentials: ResolvedCredential[], messages: ChatMessage[], tools: ToolDefinition[]) {
  let lastError: unknown = new Error("The AI provider returned no response.");

  for (let attemptNumber = 1; attemptNumber <= CHAT_REQUEST_ATTEMPTS; attemptNumber += 1) {
    try {
      const attempt = await requestWithFallback(credentials, messages, tools);
      if ("error" in attempt.result) {
        lastError = new Error(attempt.result.error);
      } else if (attempt.result.toolCalls?.length || attempt.result.output.trim()) {
        return { result: attempt.result, provider: attempt.provider, model: attempt.model, exhausted: false } as const;
      } else {
        lastError = new Error("The AI provider returned an empty response.");
      }
    } catch (error) {
      lastError = error;
    }

    if (attemptNumber < CHAT_REQUEST_ATTEMPTS) {
      await logApplicationError(lastError, `POST /api/chat attempt ${attemptNumber}/${CHAT_REQUEST_ATTEMPTS}`);
    }
  }

  await logApplicationError(lastError, `POST /api/chat exhausted after ${CHAT_REQUEST_ATTEMPTS} attempts`);
  return {
    error: lastError instanceof Error ? lastError.message : "The configured AI providers could not complete the request.",
  } as const;
}

/** Sends a chat through saved providers, falling back across up to five providers. */
export type ChatProgressEvent = { type: "personalizing" } | { type: "connecting" | "communicating"; app: string; logo: string | null };

/** Sends app discovery and tool execution progress to the active chat stream. */
type ChatProgressHandler = (event: ChatProgressEvent) => void;

/** Persists the new user message before any provider or application request starts. */
async function persistUserMessage(content: string, requestedChatId: string | undefined, accountId: string | undefined, mode: ChatMode, applicationIds: string[], title: string) {
  return prisma.$transaction(async (transaction) => {
    const chat = requestedChatId === undefined
      ? await transaction.chat.create({ data: { title, status: "toserve", account_id: accountId ?? null, mode, applications: { create: applicationIds.map((application_id) => ({ application_id })) } } })
      : await transaction.chat.update({ where: { id: requestedChatId }, data: { status: "toserve", lastUpdated: new Date(), ...(accountId ? { account_id: accountId } : {}) } });
    await transaction.message.create({ data: { chat_id: chat.id, type: "userSent", content, sent_by: accountId ?? null } });
    return chat;
  });
}

/** Persists the assistant response after the provider finishes. */
async function persistAssistantMessage(chatId: string, content: string) {
  if (!content.trim()) return false;
  await prisma.$transaction(async (transaction) => {
    await transaction.message.create({ data: { chat_id: chatId, type: "intelligenceReply", content } });
    await transaction.chat.update({ where: { id: chatId }, data: { status: "served", lastUpdated: new Date() } });
  });
  return true;
}

/** Finds the connected application identity shown beside chat progress. */
async function getConnectedAppIdentity(accountId: string | undefined, fallbackName: string) {
  const fallback = { app: fallbackName, logo: null as string | null, id: undefined as string | undefined, instructions: "", endpoints: [] as ReturnType<typeof getApplicationMcpEndpoints> };
  if (!accountId) return fallback;
  const integration = await prisma.integration.findFirst({
    where: { account_id: accountId, status: "active" },
    select: { application: { select: { id: true, name: true, displayImage: true, instructions: true, endpoints: true } } },
    orderBy: { addedOn: "desc" },
  });
  return integration?.application ? { app: integration.application.name, logo: integration.application.displayImage, id: integration.application.id, instructions: integration.application.instructions, endpoints: getApplicationMcpEndpoints(integration.application.endpoints) } : fallback;
}

/** Loads every distinct active application connected to the signed-in account. */
async function getConnectedAppIdentities(accountId: string | undefined) {
  if (!accountId) return [];
  const integrations = await prisma.integration.findMany({
    where: { account_id: accountId, status: "active" },
    select: { application: { select: { id: true, name: true, displayImage: true, instructions: true, endpoints: true } } },
    orderBy: { addedOn: "desc" },
  });
  const applications = new Map<string, { app: string; logo: string | null; id: string; instructions: string; endpoints: ReturnType<typeof getApplicationMcpEndpoints> }>();
  for (const { application } of integrations) {
    if (!applications.has(application.id)) applications.set(application.id, {
      app: application.name,
      logo: application.displayImage,
      id: application.id,
      instructions: application.instructions,
      endpoints: getApplicationMcpEndpoints(application.endpoints),
    });
  }
  return [...applications.values()];
}

/** Lists the connected apps that can be mentioned in chat. */
export async function listConnectedChatApps(accountId: string | undefined) {
  const applications = await getConnectedAppIdentities(accountId);
  return applications.map(({ id, app, logo }) => ({ id, name: app, logo }));
}

/** Extracts the distinct application IDs explicitly mentioned in a chat message. */
function getMentionedApplicationIds(content: string) {
  return [...new Set(Array.from(content.matchAll(/@@\{\{\{([^{}]+)\}\}\}/g), (match) => match[1]))];
}

/** Replaces internal app mention markers with readable names for the model. */
function renderAppMentionsForModel(content: string, applications: Awaited<ReturnType<typeof getConnectedAppIdentities>>) {
  const applicationNames = new Map(applications.map((application) => [application.id, application.app]));
  return content.replace(/@@\{\{\{([^{}]+)\}\}\}/g, (_marker, id: string) => `@${applicationNames.get(id) ?? "app"}`);
}

/** Records a redacted app communication event without interrupting chat on log failure. */
async function logCallerEvent({ accountId, applicationId, log }: { accountId?: string; applicationId?: string; log: Record<string, unknown> }) {
  try {
    await prisma.callerLog.create({ data: {
      account_id: accountId ?? null,
      application_id: applicationId ?? null,
      log: log as never,
    } });
  } catch (error) {
    console.error("Could not record app communication log.", error);
  }
}

/** Sends a chat through saved providers, falling back across up to five providers. */
export async function sendChat(messages: ChatMessage[], requestedChatId?: string, onProgress?: ChatProgressHandler, authAccountToken?: string | null, onChatSaved?: (chatId: string) => void, retryPending = false, requestedMode: ChatMode = "free", requestedApplicationIds: string[] = [], resolveObjective?: { title: string; purpose: string; instructions: string }, resolveAccountId?: string) {
  await logServiceRun("chat.send", { messageCount: messages.length, requestedChatId: requestedChatId ?? null, retryPending });
  let requestMessages = messages;
  let latestUserMessage = [...messages].reverse().find((message) => message.role === "user");
  if (retryPending) {
    if (requestedChatId === undefined) return { error: "A chat ID is required to retry a pending response.", status: 400 } as const;
    const pendingChat = await prisma.chat.findUnique({ where: { id: requestedChatId }, select: { status: true, mode: true, applications: { select: { application_id: true } }, messages: { orderBy: [{ sent_on: "asc" }, { id: "asc" }], select: { type: true, content: true } } } });
    if (!pendingChat || pendingChat.status !== "toserve" || pendingChat.messages.at(-1)?.type !== "userSent") return { error: "This chat has no pending response to retry.", status: 409 } as const;
    requestMessages = pendingChat.messages.map((message) => ({ role: message.type === "userSent" ? "user" as const : "assistant" as const, content: message.content }));
    requestedMode = pendingChat.mode;
    requestedApplicationIds = pendingChat.applications.map(({ application_id }) => application_id);
    latestUserMessage = [...requestMessages].reverse().find((message) => message.role === "user");
  }
  if (!latestUserMessage) return { error: "The conversation must include a user message.", status: 400 } as const;
  let account: Awaited<ReturnType<typeof ensureAccount>> = null;
  try {
    account = await ensureAccount(authAccountToken);
    if (account) {
      await prisma.chat.updateMany({ where: { account_id: null }, data: { account_id: account.id } });
      await prisma.message.updateMany({
        where: { type: "userSent", chat: { is: { account_id: account.id } } },
        data: { sent_by: account.id },
      });
    }
  } catch { /* Keep chat available if account synchronization or legacy chat linking fails. */ }
  const selectedApplicationIds = [...new Set(requestedApplicationIds)];
  if (!retryPending && (requestedMode === "free" || requestedMode === "freeWithoutApp") && selectedApplicationIds.length > 0) return { error: "Application selections are only supported in closed chat modes.", status: 400 } as const;
  if (requestedMode === "closedInOneApp" && selectedApplicationIds.length !== 1) return { error: "Choose exactly one connected application for this chat mode.", status: 400 } as const;
  if (requestedMode === "closedInMultiApp" && selectedApplicationIds.length < 1) return { error: "Choose at least one connected application for this chat mode.", status: 400 } as const;
  if (!retryPending && requestedChatId === undefined && selectedApplicationIds.length) {
    const allowed = await prisma.integration.findMany({ where: { account_id: account?.id, status: "active", application_id: { in: selectedApplicationIds } }, select: { application_id: true }, distinct: ["application_id"] });
    if (allowed.length !== selectedApplicationIds.length) return { error: "One or more selected applications are not connected to this account.", status: 400 } as const;
  }
  if (!retryPending && resolveAccountId) await prisma.resolveMessage.create({ data: { account_id: resolveAccountId, direction: "sent", message: latestUserMessage.content } });
  const generatedTitle = !retryPending && requestedChatId === undefined && !resolveAccountId ? await generateChatTitle(latestUserMessage.content) : "New chat";
  const savedChat = retryPending || resolveAccountId ? null : await persistUserMessage(latestUserMessage.content, requestedChatId, account?.id, requestedMode, selectedApplicationIds, generatedTitle);
  const chatId = resolveAccountId ? undefined : savedChat?.id ?? requestedChatId!;
  if (chatId) onChatSaved?.(chatId);
  const credentials = await prisma.intelligenceKey.findMany({ orderBy: { addedOn: "desc" }, select: { provider: true, model: true, key: true } });
  const fallbackCredentials = getFallbackCredentials(credentials);
  if (fallbackCredentials.length === 0) return { error: "Add an AI provider key in Manage keys to enable chat.", status: 409, setupRequired: true } as const;
  const storedChat = chatId ? await prisma.chat.findUnique({ where: { id: chatId }, select: { mode: true, applications: { select: { application_id: true } } } }) : null;
  const mode = storedChat?.mode ?? requestedMode;
  const closedMode = mode === "closedInOneApp" || mode === "closedInMultiApp";
  const mentionedApplicationIds = getMentionedApplicationIds(latestUserMessage.content);
  const selectedIds = closedMode ? storedChat?.applications.map(({ application_id }) => application_id) ?? selectedApplicationIds : mentionedApplicationIds;
  const hasExplicitAppMentions = closedMode || mentionedApplicationIds.length > 0;
  onProgress?.({ type: "personalizing" });
  let applicationTools: Array<{ endpoint: string; tool: McpToolDefinition; application: Awaited<ReturnType<typeof getConnectedAppIdentities>>[number] }> = [];
  const discoveryStartedAt = Date.now();
  const allConnectedApplications = await getConnectedAppIdentities(account?.id).catch(() => []);
  const connectedApplications = mode === "freeWithoutApp"
    ? []
    : hasExplicitAppMentions
    ? allConnectedApplications.filter((application) => selectedIds.includes(application.id))
    : allConnectedApplications;
  try {
    const discovered = await Promise.all(connectedApplications.flatMap((application) => application.endpoints.map(async (endpoint) => {
      try {
        const tools = await discoverMcpTools(endpoint.url, authAccountToken);
        return { endpoint: endpoint.url, application, tools, failed: false };
      } catch {
        return { endpoint: endpoint.url, application, tools: [] as McpToolDefinition[], failed: true };
      }
    })));
    applicationTools = discovered.flatMap(({ endpoint, application, tools }) => tools.map((tool) => ({ endpoint, application, tool })));
    await Promise.all(connectedApplications.map((application) => {
      const appTools = applicationTools.filter((entry) => entry.application.id === application.id);
      const failed = discovered.some((entry) => entry.application.id === application.id && entry.failed);
      return logCallerEvent({ accountId: account?.id, applicationId: application.id, log: { phase: "tool_discovery", application: application.app, outcome: failed && appTools.length === 0 ? "empty_or_failed" : "success", toolCount: appTools.length, durationMs: Date.now() - discoveryStartedAt } });
    }));
  } catch { /* Keep chat available if the optional MCP server cannot be reached. */ }
  if (applicationTools.length === 0) {
    if (connectedApplications.length === 0) {
      await logCallerEvent({ accountId: account?.id, log: { phase: "tool_discovery", outcome: authAccountToken?.trim() ? "no_active_applications" : "skipped_unauthenticated", durationMs: Date.now() - discoveryStartedAt } });
    }
  }
  const applicationToolEndpoints = new Map<string, { name: string; endpoint: string; application: typeof connectedApplications[number] }>();
  const applicationToolNames = new Set<string>();
  const modelTools: ToolDefinition[] = [
    ...(closedMode || hasExplicitAppMentions ? [] : contextTools.filter((tool) => mode !== "freeWithoutApp" || tool.name !== "app_discoverTools")),
    ...applicationTools.map(({ endpoint, tool, application }, index) => {
      let name = `application__${tool.name}`;
      if (applicationToolNames.has(name)) name = `application__${application.app.replace(/[^a-zA-Z0-9]/g, "_")}__${tool.name}`;
      if (applicationToolNames.has(name)) name = `${name}__${index + 1}`;
      applicationToolNames.add(name);
      applicationToolEndpoints.set(name, { name: tool.name, endpoint, application });
      return {
        name,
        description: `${application.app}: ${tool.description}`,
        parameters: { type: "object" as const, properties: tool.inputSchema.properties ?? {}, required: tool.inputSchema.required ?? [] },
        format: `Structured data returned by ${application.app}; summarize it in readable Markdown, never raw JSON, except preserve any complete nia block verbatim.`,
        guidelines: `${directNiaBlockGuideline} Summarize other returned ${application.app} data in clear, presentable Markdown. For structured records such as leads, properties, cards, or contacts, use readable Markdown headings and lists. Generate HTML outside nia blocks only when the user explicitly requests HTML. Use Markdown tables when requested or useful for comparison. Never output raw JSON or JSON syntax except when it is inside a preserved nia block. Preserve returned facts, say when requested information is absent, and do not invent details. Show phone numbers as Markdown links such as [phone](tel:+15551234567) and emails as [email@example.com](mailto:email@example.com).`,
      };
    }),
  ];
  requestMessages = requestMessages.map((message) => ({
    ...message,
    content: message.role === "user" ? renderAppMentionsForModel(message.content, allConnectedApplications) : message.content,
  }));
  if (resolveObjective) requestMessages.unshift({ role: "assistant", content: `You are operating in persistent Resolve mode. Continue the conversation naturally and help proactively based on user intent. The user's earlier chats may be supplied as read-only context: never copy or replay those messages in this Resolve conversation. Infer worthwhile goals from conversation. When you identify a distinct actionable objective, include a block exactly in this format in your response: <nia.objective>Short objective title\nClear objective description</nia.objective>. Include one block per new objective; do not repeat objectives already stated in this Resolve conversation. Keep normal helpful response text outside the block. When the user has asked for follow-up work, schedule it using the available task mechanism where possible.\n\nObjective guidance: ${resolveObjective.title}\nCurrent goal context: ${resolveObjective.purpose}\nInstructions: ${resolveObjective.instructions}` });
  if (hasExplicitAppMentions) {
    const selectedAppNames = connectedApplications.map((application) => application.app);
    requestMessages.push({
      role: "user",
      content: `The user explicitly selected these applications for this request: ${selectedAppNames.join(", ") || "none available"}. Use tools only from these selected applications. Call at least one relevant tool from every selected application before answering. Do not use personal context tools or tools from other applications.`,
    });
  }
  const requestInstructions: string[] = [];
  const toolFormats: Array<{ name: string; format: string; guidelines: string }> = [];
  const calledApplicationIds = new Set<string>();
  let text = "";
  let provider = fallbackCredentials[0].provider;
  let model = fallbackCredentials[0].model!;
  for (let turn = 0; turn < 6; turn += 1) {
    const attempt = await requestChatResponse(fallbackCredentials, requestMessages, modelTools);
    if ("error" in attempt) return { error: attempt.error, status: 503 } as const;
    provider = attempt.provider;
    model = attempt.model;
    text = attempt.result.output;
    if (attempt.result.toolCalls?.length) {
      const toolResults = await Promise.all(attempt.result.toolCalls.map(async (toolCall) => {
        try {
          const applicationTool = applicationToolEndpoints.get(toolCall.name);
          if (applicationTool) {
            calledApplicationIds.add(applicationTool.application.id);
            const token = authAccountToken?.trim();
            if (!token) throw new Error("Sign in is required to use application tools.");
            onProgress?.({ type: "communicating", app: applicationTool.application.app, logo: applicationTool.application.logo });
            const startedAt = Date.now();
            const data = await callMcpTool(applicationTool.endpoint, token, applicationTool.name, toolCall.arguments);
            await logCallerEvent({ accountId: account?.id, applicationId: applicationTool.application.id, log: { phase: "tool_call", application: applicationTool.application.app, tool: applicationTool.name, argumentKeys: Object.keys(toolCall.arguments), outcome: "success", durationMs: Date.now() - startedAt } });
            const result = { name: toolCall.name, data, format: `Structured data returned by ${applicationTool.application.app}; summarize it in readable Markdown, never raw JSON, except preserve any complete nia block verbatim.`, guidelines: `${directNiaBlockGuideline} Summarize other returned ${applicationTool.application.app} data in clear, presentable Markdown. For structured records such as leads, properties, cards, or contacts, use readable Markdown headings and lists. Generate HTML outside nia blocks only when the user explicitly requests HTML. Use Markdown tables when requested or useful for comparison. Never output raw JSON or JSON syntax except when it is inside a preserved nia block. Preserve returned facts, say when requested information is absent, and do not invent details. Show phone numbers as Markdown links such as [phone](tel:+15551234567) and emails as Markdown links such as [email@example.com](mailto:email@example.com).` };
            toolFormats.push({ name: result.name, format: result.format, guidelines: result.guidelines });
            return { id: toolCall.id, ...result };
          }
          const toolAppIdentity = await getConnectedAppIdentity(account?.id, "Personal").catch(() => ({ app: "Personal", logo: null, id: undefined, instructions: "", endpoints: [] }));
          onProgress?.({ type: "communicating", ...toolAppIdentity });
          const startedAt = Date.now();
          const data = await executeContextTool({ name: toolCall.name, authAccountToken, arguments: toolCall.arguments });
          await logCallerEvent({ accountId: account?.id, applicationId: toolAppIdentity.id, log: { phase: "tool_call", application: toolAppIdentity.app, tool: toolCall.name, argumentKeys: Object.keys(toolCall.arguments), outcome: "success", durationMs: Date.now() - startedAt } });
          const result = formatToolResult({ name: toolCall.name, data });
          toolFormats.push({ name: result.name, format: result.format, guidelines: result.guidelines });
          return { id: toolCall.id, ...result };
        } catch (error) {
          const application = applicationToolEndpoints.get(toolCall.name)?.application;
          const failedIdentity = application ?? await getConnectedAppIdentity(account?.id, "Personal").catch(() => ({ app: "Personal", logo: null, id: undefined, instructions: "", endpoints: [] }));
          await logCallerEvent({ accountId: account?.id, applicationId: failedIdentity.id, log: { phase: "tool_call", application: failedIdentity.app, tool: toolCall.name, outcome: "error", error: error instanceof Error ? error.message : "The context tool failed." } });
          return { id: toolCall.id, name: toolCall.name, error: error instanceof Error ? error.message : "The context tool failed." };
        }
      }));
      requestMessages.push({ role: "assistant", content: text || "I’m checking the requested information." });
      requestMessages.push({ role: "user", content: `Tool results:\n${JSON.stringify(toolResults)}` });
      requestInstructions.push(...toolResults.map(({ name }) => `tool:${name}`));
      if (hasExplicitAppMentions) {
        const remainingApplications = connectedApplications.filter((application) => !calledApplicationIds.has(application.id));
        if (remainingApplications.length) requestMessages.push({ role: "user", content: `Continue by calling at least one relevant available tool from each of these selected applications before answering: ${remainingApplications.map((application) => application.app).join(", ")}. Use no other tools.` });
      }
      if (turn === 5) text = "I couldn’t complete the information lookup after several requests. Please try asking in a different way.";
      continue;
    }
    if (hasExplicitAppMentions) {
      const remainingApplications = connectedApplications.filter((application) => !calledApplicationIds.has(application.id));
      if (remainingApplications.length) {
        if (turn === 5) {
          text = `I couldn’t reach a relevant tool from ${remainingApplications.map((application) => application.app).join(" and ")}. Please try again.`;
          break;
        }
        requestMessages.push({ role: "assistant", content: text || "I’m checking the selected applications." });
        requestMessages.push({ role: "user", content: `Before answering, call at least one relevant available tool from each of these selected applications: ${remainingApplications.map((application) => application.app).join(", ")}. Use no other tools.` });
        continue;
      }
    }
    const contextRequest = isContextRequest(text);
    if (!contextRequest || hasExplicitAppMentions) break;
    if (contextRequest) {
      requestInstructions.push(contextRequest);
      onProgress?.({ type: "personalizing" });
      const context = await contextManager.collect(contextRequest, authAccountToken);
      requestMessages.push({ role: "assistant", content: text });
      requestMessages.push({ role: "user", content: `Context data for ${contextRequest}:\n${JSON.stringify(context)}` });
    }
    if (turn === 5) {
      text = "I couldn’t complete the information lookup after several requests. Please try asking in a different way.";
      break;
    }
  }
  const savedReply = resolveAccountId
    ? Boolean(text.trim() && await prisma.resolveMessage.create({ data: { account_id: resolveAccountId, direction: "received", message: text } }))
    : await persistAssistantMessage(chatId!, text);
  return { reply: savedReply ? text : "", provider, model, chatId, requests: requestInstructions, toolFormats } as const;
}
