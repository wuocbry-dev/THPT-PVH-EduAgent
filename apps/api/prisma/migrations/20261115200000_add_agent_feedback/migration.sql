-- Bước 42: đánh giá 👍/👎 lượt trả lời của chatbot. Không có cột nội dung (câu hỏi/câu trả lời không bao giờ được lưu).


-- CreateEnum
CREATE TYPE "AgentFeedbackRating" AS ENUM ('UP', 'DOWN');

-- CreateEnum
CREATE TYPE "AgentFeedbackReason" AS ENUM ('WRONG', 'MISUNDERSTOOD', 'NO_SOURCE', 'SLOW', 'OTHER');

-- CreateTable
CREATE TABLE "agent_feedback" (
    "id" BIGSERIAL NOT NULL,
    "run_id" BIGINT NOT NULL,
    "user_id" BIGINT NOT NULL,
    "source" VARCHAR(20) NOT NULL,
    "rating" "AgentFeedbackRating" NOT NULL,
    "reason" "AgentFeedbackReason",
    "tools" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "agent_feedback_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "agent_feedback_source_check" CHECK ("source" IN ('chat', 'study')),
    CONSTRAINT "agent_feedback_reason_check" CHECK ("rating" = 'DOWN' OR "reason" IS NULL)
);

-- CreateIndex
CREATE INDEX "agent_feedback_created_at_idx" ON "agent_feedback"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "agent_feedback_run_id_user_id_key" ON "agent_feedback"("run_id", "user_id");

-- AddForeignKey
ALTER TABLE "agent_feedback" ADD CONSTRAINT "agent_feedback_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "audit_logs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_feedback" ADD CONSTRAINT "agent_feedback_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
