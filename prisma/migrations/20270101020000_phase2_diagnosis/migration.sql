-- Phase 2: diagnosis (additive only; Phase 1 tables are unchanged apart from new nullable Shop columns)

-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "storefrontDomain" TEXT,
ADD COLUMN     "syntheticEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "syntheticProductHandle" TEXT,
ADD COLUMN     "storefrontPasswordEnc" TEXT,
ADD COLUMN     "lastSyntheticAt" TIMESTAMP(3),
ADD COLUMN     "liveThemeId" TEXT,
ADD COLUMN     "liveThemeUpdatedAt" TEXT,
ADD COLUMN     "lastThemePollAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "SyntheticRun" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "failedStep" TEXT,
    "steps" JSONB NOT NULL,
    "gaps" JSONB,
    "skipReason" TEXT,
    "productHandle" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "SyntheticRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChangeEvent" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "subject" TEXT,
    "subjectId" TEXT,
    "actor" TEXT,
    "detail" JSONB,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dedupeKey" TEXT NOT NULL,

    CONSTRAINT "ChangeEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Diagnosis" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "anomalyId" TEXT NOT NULL,
    "rootCause" TEXT NOT NULL,
    "confidence" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "scores" JSONB NOT NULL,
    "evidence" JSONB NOT NULL,
    "nextChecks" JSONB NOT NULL,
    "inputs" JSONB NOT NULL,
    "engineVersion" TEXT NOT NULL,
    "aiStatus" TEXT NOT NULL DEFAULT 'none',
    "aiProvider" TEXT,
    "aiModel" TEXT,
    "aiPromptVersion" TEXT,
    "aiInputsHash" TEXT,
    "aiSummary" TEXT,
    "aiSteps" JSONB,
    "aiCaveats" JSONB,
    "aiError" TEXT,
    "aiAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Diagnosis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiUsage" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "weekStart" TEXT NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AiUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SyntheticRun_shopId_startedAt_idx" ON "SyntheticRun"("shopId", "startedAt");

-- CreateIndex
CREATE INDEX "ChangeEvent_shopId_occurredAt_idx" ON "ChangeEvent"("shopId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "ChangeEvent_shopId_dedupeKey_key" ON "ChangeEvent"("shopId", "dedupeKey");

-- CreateIndex
CREATE UNIQUE INDEX "Diagnosis_anomalyId_key" ON "Diagnosis"("anomalyId");

-- CreateIndex
CREATE INDEX "Diagnosis_shopId_createdAt_idx" ON "Diagnosis"("shopId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiUsage_shopId_weekStart_key" ON "AiUsage"("shopId", "weekStart");

-- AddForeignKey
ALTER TABLE "SyntheticRun" ADD CONSTRAINT "SyntheticRun_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeEvent" ADD CONSTRAINT "ChangeEvent_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Diagnosis" ADD CONSTRAINT "Diagnosis_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Diagnosis" ADD CONSTRAINT "Diagnosis_anomalyId_fkey" FOREIGN KEY ("anomalyId") REFERENCES "Anomaly"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiUsage" ADD CONSTRAINT "AiUsage_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
