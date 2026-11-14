-- CreateEnum
CREATE TYPE "ContactStatus" AS ENUM ('NEW', 'IN_PROGRESS', 'REPLIED', 'CLOSED', 'SPAM');

-- AlterTable: giữ dữ liệu cũ (NEW → NEW, READ → IN_PROGRESS, DONE → CLOSED).
ALTER TABLE "contacts" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "contacts" ALTER COLUMN "status" TYPE "ContactStatus" USING (
  CASE "status" WHEN 'READ' THEN 'IN_PROGRESS' WHEN 'DONE' THEN 'CLOSED' ELSE 'NEW' END
)::"ContactStatus";
ALTER TABLE "contacts" ALTER COLUMN "status" SET DEFAULT 'NEW';

-- CreateTable
CREATE TABLE "contact_replies" (
    "id" BIGSERIAL NOT NULL,
    "contact_id" BIGINT NOT NULL,
    "channel" VARCHAR(10) NOT NULL,
    "body" TEXT NOT NULL,
    "author_id" BIGINT NOT NULL,
    "sent_ok" BOOLEAN,
    "error" VARCHAR(300),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_replies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "contact_replies_contact_id_created_at_idx" ON "contact_replies"("contact_id", "created_at");

-- CreateIndex
CREATE INDEX "contacts_status_created_at_idx" ON "contacts"("status", "created_at");

-- AddForeignKey
ALTER TABLE "contact_replies" ADD CONSTRAINT "contact_replies_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_replies" ADD CONSTRAINT "contact_replies_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


