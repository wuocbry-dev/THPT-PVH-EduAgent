-- CreateEnum
CREATE TYPE "LibraryScoutRunEnd" AS ENUM ('COMPLETED', 'BUDGET', 'TURNS', 'ERROR', 'BLOCKED');

-- AlterTable
ALTER TABLE "library_scout_runs" ADD COLUMN     "cost_usd" DECIMAL(10,4),
ADD COLUMN     "end_kind" "LibraryScoutRunEnd",
ADD COLUMN     "model" VARCHAR(80),
ADD COLUMN     "turns" INTEGER;
