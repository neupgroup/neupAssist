CREATE TYPE "ResolveMessageDirection" AS ENUM ('sent', 'received');

CREATE TABLE "resolve_messages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" TEXT NOT NULL,
    "direction" "ResolveMessageDirection" NOT NULL,
    "message" TEXT NOT NULL,
    "sent_on" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "resolve_messages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "resolve_messages_account_id_sent_on_id_idx" ON "resolve_messages"("account_id", "sent_on", "id");
ALTER TABLE "resolve_messages" ADD CONSTRAINT "resolve_messages_account_id_fkey"
FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "resolve_messages" ("account_id", "direction", "message", "sent_on")
SELECT objective."account_id",
       CASE WHEN message."type" = 'userSent' THEN 'sent'::"ResolveMessageDirection" ELSE 'received'::"ResolveMessageDirection" END,
       message."content",
       message."sent_on"
FROM "resolve_objectives" AS objective
JOIN "messages" AS message ON message."chat_id" = objective."chat_id"
ORDER BY message."sent_on", message."id";

CREATE TEMP TABLE "resolve_legacy_chat_ids" AS SELECT DISTINCT "chat_id" FROM "resolve_objectives";

ALTER TABLE "resolve_tasks" DROP CONSTRAINT "resolve_tasks_chat_id_fkey";
ALTER TABLE "resolve_tasks" DROP COLUMN "chat_id";
ALTER TABLE "resolve_goals" DROP CONSTRAINT "resolve_goals_chat_id_fkey";
ALTER TABLE "resolve_goals" DROP COLUMN "chat_id";
ALTER TABLE "resolve_goals" DROP COLUMN "source_message_id";
ALTER TABLE "resolve_objectives" DROP CONSTRAINT "resolve_objectives_chat_id_fkey";
DROP INDEX "resolve_objectives_chat_id_key";
ALTER TABLE "resolve_objectives" DROP COLUMN "chat_id";

CREATE INDEX "resolve_goals_objective_id_created_at_idx" ON "resolve_goals"("objective_id", "created_at");
DELETE FROM "chats" WHERE "id" IN (SELECT "chat_id" FROM "resolve_legacy_chat_ids");
