CREATE TABLE "resolve_tasks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "objective_id" UUID NOT NULL,
    "account_id" TEXT NOT NULL,
    "chat_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "payload" JSONB,
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "scheduled_for" TIMESTAMP(3) NOT NULL,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "last_error" TEXT,
    "result" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "resolve_tasks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "resolve_tasks_status_scheduled_for_created_at_idx" ON "resolve_tasks"("status", "scheduled_for", "created_at");
CREATE INDEX "resolve_tasks_account_id_status_scheduled_for_idx" ON "resolve_tasks"("account_id", "status", "scheduled_for");
CREATE INDEX "resolve_tasks_objective_id_created_at_idx" ON "resolve_tasks"("objective_id", "created_at");

ALTER TABLE "resolve_tasks" ADD CONSTRAINT "resolve_tasks_objective_id_fkey"
FOREIGN KEY ("objective_id") REFERENCES "resolve_objectives"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resolve_tasks" ADD CONSTRAINT "resolve_tasks_account_id_fkey"
FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resolve_tasks" ADD CONSTRAINT "resolve_tasks_chat_id_fkey"
FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE CASCADE;
