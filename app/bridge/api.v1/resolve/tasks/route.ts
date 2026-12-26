import { NextResponse } from "next/server";
import { prisma } from "@neup/core/database/prisma";
import { ensureAccount } from "@neup/shared/account/self";
import { logApplicationError } from "@/app/server-logger";
import { getBridgeEndpointAccountToken } from "@/services/request/auth";

export const runtime = "nodejs";

/** Checks whether a value is a UUID. */
function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

/** Creates a durable scheduled task for an owned active or paused objective. */
export async function POST(request: Request) {
  try {
    const account = await ensureAccount(await getBridgeEndpointAccountToken(request));
    if (!account) return NextResponse.json({ error: "Authentication is required." }, { status: 401 });
    const input = await request.json().catch(() => null) as { objectiveId?: unknown; title?: unknown; instructions?: unknown; scheduledFor?: unknown; delaySeconds?: unknown; payload?: unknown; maxAttempts?: unknown } | null;
    if (!input || !isUuid(input.objectiveId) || typeof input.title !== "string" || !input.title.trim() || typeof input.instructions !== "string" || !input.instructions.trim()) return NextResponse.json({ error: "Objective, title, and instructions are required." }, { status: 400 });
    let scheduledFor: Date;
    if (input.scheduledFor !== undefined) {
      if (typeof input.scheduledFor !== "string" || !Number.isFinite(Date.parse(input.scheduledFor))) return NextResponse.json({ error: "scheduledFor must be a valid ISO date." }, { status: 400 });
      scheduledFor = new Date(input.scheduledFor);
    } else {
      const delaySeconds = input.delaySeconds;
      if (typeof delaySeconds !== "number" || !Number.isInteger(delaySeconds) || delaySeconds < 1 || delaySeconds > 31_536_000) return NextResponse.json({ error: "Provide a future scheduledFor date or delaySeconds from 1 to 31536000." }, { status: 400 });
      scheduledFor = new Date(Date.now() + delaySeconds * 1000);
    }
    if (scheduledFor.getTime() <= Date.now()) return NextResponse.json({ error: "Scheduled work must be in the future." }, { status: 400 });
    const maxAttempts = input.maxAttempts === undefined ? 5 : input.maxAttempts;
    if (typeof maxAttempts !== "number" || !Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20) return NextResponse.json({ error: "maxAttempts must be from 1 to 20." }, { status: 400 });
    const objective = await prisma.resolveObjective.findFirst({ where: { id: input.objectiveId, account_id: account.id, status: { in: ["active", "paused"] } }, select: { id: true, chat_id: true } });
    if (!objective) return NextResponse.json({ error: "Resolve objective was not found." }, { status: 404 });
    const task = await prisma.resolveTask.create({ data: { objective_id: objective.id, account_id: account.id, chat_id: objective.chat_id, title: input.title.trim().slice(0, 200), instructions: input.instructions.trim(), scheduled_for: scheduledFor, max_attempts: maxAttempts, ...(input.payload === undefined ? {} : { payload: input.payload as never }) }, select: { id: true, objective_id: true, title: true, instructions: true, status: true, scheduled_for: true, attempts: true, max_attempts: true, created_at: true } });
    return NextResponse.json({ task }, { status: 201 });
  } catch (error) {
    await logApplicationError(error, "POST /api/resolve/tasks");
    return NextResponse.json({ error: "Could not schedule Resolve work." }, { status: 503 });
  }
}

/** Lists an account's scheduled work, optionally filtered by objective. */
export async function GET(request: Request) {
  try {
    const account = await ensureAccount(await getBridgeEndpointAccountToken(request));
    if (!account) return NextResponse.json({ error: "Authentication is required." }, { status: 401 });
    const objectiveId = new URL(request.url).searchParams.get("objectiveId");
    if (objectiveId && !isUuid(objectiveId)) return NextResponse.json({ error: "Objective ID must be a UUID." }, { status: 400 });
    const tasks = await prisma.resolveTask.findMany({ where: { account_id: account.id, ...(objectiveId ? { objective_id: objectiveId } : {}) }, orderBy: [{ scheduled_for: "asc" }, { created_at: "asc" }], take: 100, select: { id: true, objective_id: true, title: true, instructions: true, status: true, scheduled_for: true, started_at: true, completed_at: true, attempts: true, max_attempts: true, last_error: true, result: true, created_at: true } });
    return NextResponse.json({ tasks });
  } catch (error) {
    await logApplicationError(error, "GET /api/resolve/tasks");
    return NextResponse.json({ error: "Could not load scheduled Resolve work." }, { status: 503 });
  }
}

/** Cancels an owned task that has not started processing. */
export async function DELETE(request: Request) {
  try {
    const account = await ensureAccount(await getBridgeEndpointAccountToken(request));
    if (!account) return NextResponse.json({ error: "Authentication is required." }, { status: 401 });
    const taskId = new URL(request.url).searchParams.get("id");
    if (!isUuid(taskId)) return NextResponse.json({ error: "Task ID must be a UUID." }, { status: 400 });
    const updated = await prisma.resolveTask.updateMany({ where: { id: taskId, account_id: account.id, status: "scheduled" }, data: { status: "cancelled", completed_at: new Date() } });
    return updated.count ? NextResponse.json({ success: true }) : NextResponse.json({ error: "Scheduled task was not found or has already started." }, { status: 404 });
  } catch (error) {
    await logApplicationError(error, "DELETE /api/resolve/tasks");
    return NextResponse.json({ error: "Could not cancel scheduled work." }, { status: 503 });
  }
}
