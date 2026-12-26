import { NextResponse } from "next/server";
import { prisma } from "@neup/core/database/prisma";
import { logApplicationError } from "@/app/server-logger";
import { sendChat } from "@/services/chat";

export const runtime = "nodejs";

/** Validates worker authorization using a dedicated shared secret. */
function isAuthorizedWorker(request: Request) {
  const configuredToken = process.env.RESOLVE_WORKER_TOKEN?.trim();
  const suppliedToken = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  return Boolean(configuredToken && suppliedToken && suppliedToken === configuredToken);
}

/** Atomically claims due tasks for the external two-minute Resolve processor. */
export async function POST(request: Request) {
  if (!isAuthorizedWorker(request)) return NextResponse.json({ error: "Worker authentication is required." }, { status: 401 });
  try {
    const input = await request.json().catch(() => ({})) as { limit?: unknown; taskId?: unknown; action?: unknown; result?: unknown; error?: unknown };
    if (input.action === "complete" || input.action === "fail") {
      if (typeof input.taskId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.taskId)) return NextResponse.json({ error: "Task ID must be a UUID." }, { status: 400 });
      const task = await prisma.resolveTask.findFirst({ where: { id: input.taskId, status: "running" }, select: { id: true, attempts: true, max_attempts: true } });
      if (!task) return NextResponse.json({ error: "Running task was not found." }, { status: 404 });
      const failed = input.action === "fail";
      const status = failed && task.attempts < task.max_attempts ? "scheduled" : failed ? "failed" : "completed";
      await prisma.resolveTask.update({ where: { id: task.id }, data: { status, ...(failed ? { last_error: typeof input.error === "string" ? input.error.slice(0, 8000) : "Worker reported task failure." } : { result: input.result as never, last_error: null }), ...(status === "completed" || status === "failed" ? { completed_at: new Date() } : { scheduled_for: new Date(Date.now() + Math.min(task.attempts * 60_000, 900_000)) }) } });
      return NextResponse.json({ success: true, status });
    }
    const limit = input.limit === undefined ? 10 : input.limit;
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 50) return NextResponse.json({ error: "limit must be from 1 to 50." }, { status: 400 });
    const tasks = await prisma.$queryRaw<Array<{ id: string; objective_id: string; account_id: string; chat_id: string; title: string; instructions: string; payload: unknown; attempts: number; max_attempts: number; scheduled_for: Date; objective_title: string; purpose: string; objective_instructions: string }>>`
      WITH due AS (
        SELECT id FROM resolve_tasks
        WHERE status = 'scheduled' AND scheduled_for <= CURRENT_TIMESTAMP
        ORDER BY scheduled_for ASC, created_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT ${limit}
      )
      UPDATE resolve_tasks AS task
      SET status = 'running', started_at = CURRENT_TIMESTAMP, attempts = task.attempts + 1, updated_at = CURRENT_TIMESTAMP
      FROM due, resolve_objectives AS objective
      WHERE task.id = due.id AND objective.id = task.objective_id
      RETURNING task.id, task.objective_id, task.account_id, task.chat_id, task.title, task.instructions, task.payload, task.attempts, task.max_attempts, task.scheduled_for,
        objective.title AS objective_title, objective.purpose, objective.instructions AS objective_instructions
    `;
    const results = await Promise.all(tasks.map(async (task) => {
      try {
        const liveObjective = await prisma.resolveObjective.findFirst({ where: { id: task.objective_id, account_id: task.account_id, status: "active" }, select: { title: true, purpose: true, instructions: true } });
        if (!liveObjective) throw new Error("Objective is no longer active; scheduled work was not run.");
        const message = [
          `Scheduled Resolve check-in: ${task.title}`,
          `Task instructions: ${task.instructions}`,
          `Objective purpose: ${liveObjective.purpose}`,
          `Objective instructions: ${liveObjective.instructions}`,
          task.payload === null ? "" : `Task context: ${JSON.stringify(task.payload)}`,
          "Perform the scheduled check now using available connected applications and context tools. Report what you checked, what you found, and whether more work should be scheduled. If another check is needed, clearly suggest the delay and task instructions so the owner can schedule it.",
        ].filter(Boolean).join("\n\n");
        const history = await prisma.message.findMany({ where: { chat_id: task.chat_id }, orderBy: [{ sent_on: "asc" }, { id: "asc" }], select: { type: true, content: true } });
        await prisma.message.create({ data: { chat_id: task.chat_id, type: "notification", content: `Scheduled check-in: ${task.title}` } });
        const result = await sendChat([{ role: "user", content: message }], task.chat_id, undefined, null, undefined, false, "free", [], { title: liveObjective.title, purpose: liveObjective.purpose, instructions: liveObjective.instructions });
        if ("error" in result) throw new Error(result.error);
        const assistantMessage = await prisma.message.findFirst({ where: { chat_id: task.chat_id, type: "intelligenceReply" }, orderBy: [{ sent_on: "desc" }, { id: "desc" }], select: { id: true } });
        const blockPattern = /<nia\.objective>([\s\S]*?)<\/nia\.objective>/gi;
        for (const match of result.reply.matchAll(blockPattern)) {
          const lines = match[1].trim().split(/\r?\n/);
          const title = (lines.shift() ?? "").replace(/^#+\s*/, "").trim();
          const description = lines.join("\n").trim();
          if (!title || !description) continue;
          const existing = await prisma.resolveGoal.findFirst({ where: { account_id: task.account_id, objective_id: task.objective_id, title: { equals: title, mode: "insensitive" }, status: "active" }, select: { id: true } });
          if (!existing) await prisma.resolveGoal.create({ data: { objective_id: task.objective_id, account_id: task.account_id, chat_id: task.chat_id, title, description, source_message_id: assistantMessage?.id } });
        }
        await prisma.resolveTask.update({ where: { id: task.id }, data: { status: "completed", completed_at: new Date(), result: { reply: result.reply } as never, last_error: null } });
        return { id: task.id, status: "completed", reply: result.reply };
      } catch (error) {
        const detail = error instanceof Error ? error.message : "Scheduled task failed.";
        const retry = task.attempts < task.max_attempts;
        await prisma.resolveTask.update({ where: { id: task.id }, data: { status: retry ? "scheduled" : "failed", last_error: detail.slice(0, 8000), ...(retry ? { scheduled_for: new Date(Date.now() + Math.min(task.attempts * 60_000, 900_000)) } : { completed_at: new Date() }) } });
        return { id: task.id, status: retry ? "scheduled" : "failed", error: detail };
      }
    }));
    return NextResponse.json({ processed: results.length, results });
  } catch (error) {
    await logApplicationError(error, "POST /api/resolve/worker");
    return NextResponse.json({ error: "Could not process scheduled Resolve work." }, { status: 503 });
  }
}
