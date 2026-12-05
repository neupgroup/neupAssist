CREATE TYPE "ChatMode" AS ENUM ('free', 'freeWithoutApp', 'closedInOneApp', 'closedInMultiApp');

ALTER TABLE "chats"
ADD COLUMN "mode" "ChatMode" NOT NULL DEFAULT 'free';

CREATE TABLE "chat_applications" (
    "chat_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    CONSTRAINT "chat_applications_pkey" PRIMARY KEY ("chat_id", "application_id")
);

CREATE INDEX "chat_applications_application_id_idx" ON "chat_applications"("application_id");

ALTER TABLE "chat_applications"
ADD CONSTRAINT "chat_applications_chat_id_fkey"
FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "chat_applications"
ADD CONSTRAINT "chat_applications_application_id_fkey"
FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
