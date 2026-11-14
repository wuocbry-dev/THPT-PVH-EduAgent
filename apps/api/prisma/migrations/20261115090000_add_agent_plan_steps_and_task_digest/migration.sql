-- Bước 39: kế hoạch nhiều bước của Trợ lý AI (xác nhận một lần) và bản tin tuần cho người giao việc.
-- CreateEnum
CREATE TYPE "AgentPlanStepStatus" AS ENUM ('PENDING', 'SKIPPED', 'DONE', 'FAILED', 'NOT_RUN');

-- AlterEnum
ALTER TYPE "AgentActionStatus" ADD VALUE 'RUNNING';

-- AlterEnum
ALTER TYPE "AgentPreferenceKind" ADD VALUE 'TASK_DIGEST';

-- CreateTable
CREATE TABLE "agent_action_steps" (
    "id" BIGSERIAL NOT NULL,
    "action_id" BIGINT NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "data" JSONB NOT NULL,
    "description" VARCHAR(1500) NOT NULL,
    "selected" BOOLEAN NOT NULL DEFAULT true,
    "status" "AgentPlanStepStatus" NOT NULL DEFAULT 'PENDING',
    "result" JSONB,
    "error" VARCHAR(500),

    CONSTRAINT "agent_action_steps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agent_action_steps_action_id_position_key" ON "agent_action_steps"("action_id", "position");

-- AddForeignKey
ALTER TABLE "agent_action_steps" ADD CONSTRAINT "agent_action_steps_action_id_fkey" FOREIGN KEY ("action_id") REFERENCES "agent_actions"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Thứ tự bước bắt đầu từ 1, tối đa 20 (giới hạn cấu hình agent.plan_max_steps nhỏ hơn).
ALTER TABLE "agent_action_steps" ADD CONSTRAINT "agent_action_steps_position_check" CHECK ("position" BETWEEN 1 AND 20);
