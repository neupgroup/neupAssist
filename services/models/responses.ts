import "server-only";
import { requestModel } from "./index";

export type ResponsePromptItem = { type: "text"; role: string; text: string };
type TokenUsage = { inputTokens: number; outputTokens: number };
type ProviderResponse = { output: string; usage: TokenUsage } | { error: string; status: number };

/** Converts Responses API input items into the shared model runner message format. */
function toModelMessages(input: ResponsePromptItem[]) {
  return input.map(({ role, text }) => ({
    role: role === "assistant" ? "assistant" as const : "user" as const,
    content: role === "system" || role === "developer" ? `${role} instructions:\n${text}` : text,
  }));
}

/** Runs a Responses API request through the same provider adapters used by chat. */
export async function requestResponsesModel({ provider, model, apiKey, input }: {
  provider: string;
  model: string;
  apiKey: string;
  input: ResponsePromptItem[];
}): Promise<ProviderResponse> {
  const result = await requestModel({ provider, model, apiKey, messages: toModelMessages(input), tools: [] });
  if ("error" in result) return result;
  return { output: result.output, usage: { inputTokens: 0, outputTokens: 0 } };
}

/** Streams the shared model runner's completed response in Responses API event chunks. */
export async function streamResponsesModel({ provider, model, apiKey, input, onText }: {
  provider: string;
  model: string;
  apiKey: string;
  input: ResponsePromptItem[];
  onText: (text: string) => void;
}): Promise<{ error: string; status: number } | { usage: TokenUsage } | null> {
  const result = await requestResponsesModel({ provider, model, apiKey, input });
  if ("error" in result) return result;
  onText(result.output);
  return { usage: result.usage };
}
