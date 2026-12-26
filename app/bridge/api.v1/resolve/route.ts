import { NextResponse } from "next/server";
import { prisma } from "@neup/core/database/prisma";
import { ensureAccount } from "@neup/shared/account/self";
import { logApplicationError } from "@/app/server-logger";
import { sendChat } from "@/services/chat";
import { getBridgeEndpointAccountToken } from "@/services/request/auth";

export const runtime = "nodejs";

/** Checks whether a value is a UUID. */
function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

/** Returns the signed in account for a Resolve request. */
async function getResolveAccount(request: Request) {
  return ensureAccount(await getBridgeEndpointAccountToken(request));
}

/** Loads the current account's latest persistent objective and its chat. */
export async function GET(request: Request) {
  try {
    const account = await getResolveAccount(request);
    if (!account) return NextResponse.json({ error: "Authentication is required." }, { status: 401 });
    const objective = await prisma.resolveObjective.findFirst({ where: { account_id: account.id, status: { in: ["active", "paused"] } }, orderBy: { updated_at: "desc" }, include: { chat: { select: { id: true, title: true, status: true, messages: { orderBy: [{ sent_on: "asc" }, { id: "asc" }], select: { type: true, content: true } } } } } });
    return NextResponse.json({ objective: objective ? { id: objective.id, title: objective.title, purpose: objective.purpose, instructions: objective.instructions, status: objective.status, chatId: objective.chat.id, messages: objective.chat.messages.map(({ type, content }) => ({ role: type === "userSent" ? "user" : "assistant", text: content })) } : null });
  } catch (error) {
    await logApplicationError(error, "GET /api/resolve");
    return NextResponse.json({ error: "Could not load the Resolve objective." }, { status: 503 });
  }
}

/** Creates a Resolve objective together with its persistent chat. */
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
      await transaction.resolveObjective.updateMany({ where: { account_id: account.id, status: "active" }, data: { status: "paused" } });
      const chat = await transaction.chat.create({ data: { title: `Resolve: ${title.slice(0, 110)}`, account_id: account.id, mode: "free" } });
      return transaction.resolveObjective.create({ data: { account_id: account.id, chat_id: chat.id, title, purpose, instructions }, select: { id: true, title: true, purpose: true, instructions: true, status: true, chat_id: true } });
    });
    return NextResponse.json({ objective: { ...objective, chatId: objective.chat_id } }, { status: 201 });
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
    const input = await request.json().catch(() => null) as { objectiveId?: unknown; chatId?: unknown; content?: unknown } | null;
    if (!input || !isUuid(input.objectiveId) || !isUuid(input.chatId) || typeof input.content !== "string" || !input.content.trim()) return NextResponse.json({ error: "A valid objective, chat, and message are required." }, { status: 400 });
    const objective = await prisma.resolveObjective.findFirst({ where: { id: input.objectiveId, chat_id: input.chatId, account_id: account.id, status: "active" }, select: { title: true, purpose: true, instructions: true } });
    if (!objective) return NextResponse.json({ error: "Active Resolve objective was not found." }, { status: 404 });
    const result = await sendChat([{ role: "user", content: input.content.trim() }], input.chatId, undefined, await getBridgeEndpointAccountToken(request), undefined, false, "free", [], objective);
    if ("error" in result) return NextResponse.json({ error: result.error, ...( "setupRequired" in result ? { setupRequired: result.setupRequired } : {}) }, { status: result.status });
    return NextResponse.json({ reply: result.reply, chatId: result.chatId });
  } catch (error) {
    await logApplicationError(error, "PUT /api/resolve");
    return NextResponse.json({ error: "Could not continue the Resolve objective." }, { status: 503 });
  }
}
