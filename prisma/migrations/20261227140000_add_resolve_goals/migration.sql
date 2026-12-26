CREATE TABLE "resolve_goals" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "objective_id" UUID NOT NULL,
    "account_id" TEXT NOT NULL,
    "chat_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "source_message_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "resolve_goals_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "resolve_goals_account_id_status_updated_at_idx" ON "resolve_goals"("account_id", "status", "updated_at");
CREATE INDEX "resolve_goals_chat_id_created_at_idx" ON "resolve_goals"("chat_id", "created_at");
ALTER TABLE "resolve_goals" ADD CONSTRAINT "resolve_goals_objective_id_fkey" FOREIGN KEY ("objective_id") REFERENCES "resolve_objectives"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resolve_goals" ADD CONSTRAINT "resolve_goals_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resolve_goals" ADD CONSTRAINT "resolve_goals_chat_id_fkey" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE CASCADE;
