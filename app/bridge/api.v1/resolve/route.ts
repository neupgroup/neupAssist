import { NextResponse } from "next/server";
import { prisma } from "@neup/core/database/prisma";
import { ensureAccount } from "@neup/shared/account/self";
import { logApplicationError } from "@/app/server-logger";
import { sendChat } from "@/services/chat";
import { getBridgeEndpointAccountToken } from "@/services/request/auth";
import { randomUUID } from "node:crypto";

export const runtime = "nodejs";

/** Checks whether a value is a UUID. */
function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

/** Returns the signed in account for a Resolve request. */
async function getResolveAccount(request: Request) {
  return ensureAccount(await getBridgeEndpointAccountToken(request));
}

/** Loads the account's single private Resolve conversation and current goal context. */
export async function GET(request: Request) {
  try {
    const account = await getResolveAccount(request);
    if (!account) return NextResponse.json({ error: "Authentication is required." }, { status: 401 });
    let objective = await prisma.resolveObjective.findFirst({ where: { account_id: account.id, status: { in: ["active", "paused"] } }, orderBy: { updated_at: "desc" } });
    if (!objective) {
      objective = await prisma.resolveObjective.create({ data: { account_id: account.id, title: "User goals", purpose: "Infer and maintain the user's goals from their conversation and prior context.", instructions: "Continue the conversation naturally. Identify goals and useful next actions from what the user says; do not ask them to define an objective before helping. When appropriate, use tools and schedule follow-up work. Be proactive while respecting the user's intent.", status: "active" } });
      const history = await prisma.chat.findMany({ where: { account_id: account.id }, orderBy: { lastUpdated: "desc" }, take: 5, select: { title: true, messages: { orderBy: { sent_on: "desc" }, take: 10, select: { type: true, content: true } } } });
      const priorContext = history.flatMap((savedChat) => savedChat.messages.reverse().map(({ type, content }) => `[Prior chat: ${savedChat.title}] ${type === "userSent" ? "User" : "Assistant"}: ${content}`)).slice(-30).join("\n");
      // Prior chats are read-only context and never copied or modified here.
      void priorContext;
    }
    const messages = await prisma.resolveMessage.findMany({ where: { account_id: account.id }, orderBy: [{ sent_on: "asc" }, { id: "asc" }], select: { direction: true, message: true } });
    return NextResponse.json({ objective: { id: objective.id, title: objective.title, purpose: objective.purpose, instructions: objective.instructions, status: objective.status, messages: messages.map(({ direction, message }) => ({ role: direction === "sent" ? "user" : "assistant", text: message })) } });
  } catch (error) {
    await logApplicationError(error, "GET /api/resolve");
    return NextResponse.json({ error: "Could not load the Resolve objective." }, { status: 503 });
  }
}

/** Persists each explicit objective block emitted by Nia without copying source history into Resolve. */
async function saveObjectiveBlocks(objectiveId: string, accountId: string, reply: string) {
  const pattern = /<nia\.objective>([\s\S]*?)<\/nia\.objective>/gi;
  const created = [];
  for (const match of reply.matchAll(pattern)) {
    const lines = match[1].trim().split(/\r?\n/);
    const title = (lines.shift() ?? "").replace(/^#+\s*/, "").trim();
    const description = lines.join("\n").trim();
    if (!title || !description) continue;
    const existing = await prisma.resolveGoal.findFirst({ where: { account_id: accountId, objective_id: objectiveId, title: { equals: title, mode: "insensitive" }, status: "active" }, select: { id: true } });
    if (existing) continue;
    created.push(await prisma.resolveGoal.create({ data: { objective_id: objectiveId, account_id: accountId, title, description }, select: { id: true, title: true, description: true } }));
  }
  return created;
}

/** Accepts legacy objective creation requests without requiring them in the Resolve UI. */
export async function POST(request: Request) {
  try {
    const account = await getResolveAccount(request);
    if (!account) return NextResponse.json({ error: "Authentication is required." }, { status: 401 });
    const input = await request.json().catch(() => null) as { title?: unknown; purpose?: unknown; instructions?: unknown } | null;
    if (!input || typeof input.title !== "string" || !input.title.trim() || typeof input.purpose !== "string" || !input.purpose.trim() || typeof input.instructions !== "string") return NextResponse.json({ error: "Title, purpose, and instructions are required." }, { status: 400 });
    const title = input.title.trim().slice(0, 160);
    const purpose = input.purpose.trim();
    const instructions = input.instructions.trim();
    const objective = await prisma.$transaction(async (transaction) => {
      const existing = await transaction.resolveObjective.findFirst({ where: { account_id: account.id, status: { in: ["active", "paused"] } }, orderBy: { updated_at: "desc" }, select: { id: true } });
      if (existing) return transaction.resolveObjective.update({ where: { id: existing.id }, data: { title, purpose, instructions, status: "active" }, select: { id: true, title: true, purpose: true, instructions: true, status: true } });
      return transaction.resolveObjective.create({ data: { account_id: account.id, title, purpose, instructions }, select: { id: true, title: true, purpose: true, instructions: true, status: true } });
    });
    return NextResponse.json({ objective }, { status: 201 });
  } catch (error) {
    await logApplicationError(error, "POST /api/resolve");
    return NextResponse.json({ error: "Could not create the Resolve objective." }, { status: 503 });
  }
}

/** Updates the active objective instructions or lifecycle state. */
export async function PATCH(request: Request) {
  try {
    const account = await getResolveAccount(request);
    if (!account) return NextResponse.json({ error: "Authentication is required." }, { status: 401 });
    const input = await request.json().catch(() => null) as Record<string, unknown> | null;
    if (!input || !isUuid(input.objectiveId)) return NextResponse.json({ error: "A valid objective ID is required." }, { status: 400 });
    const data: { title?: string; purpose?: string; instructions?: string; status?: string } = {};
    for (const key of ["title", "purpose", "instructions"] as const) if (input[key] !== undefined) {
      if (typeof input[key] !== "string" || (key !== "instructions" && !input[key].trim())) return NextResponse.json({ error: `${key} must be a non-empty string.` }, { status: 400 });
      data[key] = input[key].trim();
    }
    if (input.status !== undefined) {
      if (!["active", "paused", "completed", "cancelled"].includes(String(input.status))) return NextResponse.json({ error: "Choose a valid objective status." }, { status: 400 });
      data.status = String(input.status);
    }
    const result = await prisma.resolveObjective.updateMany({ where: { id: input.objectiveId, account_id: account.id }, data });
    return result.count ? NextResponse.json({ success: true }) : NextResponse.json({ error: "Resolve objective was not found." }, { status: 404 });
  } catch (error) {
    await logApplicationError(error, "PATCH /api/resolve");
    return NextResponse.json({ error: "Could not update the Resolve objective." }, { status: 503 });
  }
}

/** Sends a message to the persistent objective chat with its instructions attached. */
export async function PUT(request: Request) {
  try {
    const account = await getResolveAccount(request);
    if (!account) return NextResponse.json({ error: "Authentication is required." }, { status: 401 });
    const input = await request.json().catch(() => null) as { objectiveId?: unknown; content?: unknown } | null;
    if (!input || !isUuid(input.objectiveId) || typeof input.content !== "string" || !input.content.trim()) return NextResponse.json({ error: "A valid objective and message are required." }, { status: 400 });
    const objective = await prisma.resolveObjective.findFirst({ where: { id: input.objectiveId, account_id: account.id, status: { in: ["active", "paused"] } }, select: { id: true, title: true, purpose: true, instructions: true } });
    if (!objective) return NextResponse.json({ error: "Active Resolve objective was not found." }, { status: 404 });
    const history = await prisma.resolveMessage.findMany({ where: { account_id: account.id }, orderBy: [{ sent_on: "asc" }, { id: "asc" }], select: { direction: true, message: true } });
    const priorChats = await prisma.chat.findMany({ where: { account_id: account.id }, orderBy: { lastUpdated: "desc" }, take: 3, select: { title: true, messages: { orderBy: { sent_on: "desc" }, take: 8, select: { type: true, content: true } } } });
    const priorContext = priorChats.flatMap((chat) => chat.messages.reverse().map(({ type, content }) => `[Prior chat: ${chat.title}] ${type === "userSent" ? "User" : "Assistant"}: ${content}`)).slice(-18).join("\n");
    const objectiveContext = { ...objective, purpose: `${objective.purpose}${priorContext ? `\n\nRecent context from the user's other chats:\n${priorContext}` : ""}` };
    const result = await sendChat([...history.map(({ direction, message }) => ({ role: direction === "sent" ? "user" as const : "assistant" as const, content: message })), { role: "user", content: input.content.trim() }], undefined, undefined, await getBridgeEndpointAccountToken(request), undefined, false, "free", [], objectiveContext, account.id);
    if ("error" in result) return NextResponse.json({ error: result.error, ...( "setupRequired" in result ? { setupRequired: result.setupRequired } : {}) }, { status: result.status });
    await saveObjectiveBlocks(objective.id, account.id, result.reply);
    return NextResponse.json({ reply: result.reply });
  } catch (error) {
    await logApplicationError(error, "PUT /api/resolve");
    return NextResponse.json({ error: "Could not continue the Resolve objective." }, { status: 503 });
  }
}
