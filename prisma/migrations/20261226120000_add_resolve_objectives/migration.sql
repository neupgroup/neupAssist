CREATE TABLE "resolve_objectives" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" TEXT NOT NULL,
    "chat_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "resolve_objectives_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "resolve_objectives_chat_id_key" ON "resolve_objectives"("chat_id");
CREATE INDEX "resolve_objectives_account_id_status_updated_at_idx" ON "resolve_objectives"("account_id", "status", "updated_at");

ALTER TABLE "resolve_objectives" ADD CONSTRAINT "resolve_objectives_account_id_fkey"
FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "resolve_objectives" ADD CONSTRAINT "resolve_objectives_chat_id_fkey"
FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE CASCADE;
