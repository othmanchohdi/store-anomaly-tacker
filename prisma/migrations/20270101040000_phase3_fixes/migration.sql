-- Phase 3: approved fixes (additive only)

-- AlterTable
ALTER TABLE "Shop" ADD COLUMN     "fixesEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Fix" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "anomalyId" TEXT,
    "type" TEXT NOT NULL,
    "risk" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'proposed',
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "target" JSONB NOT NULL,
    "proposed" JSONB NOT NULL,
    "expectedBefore" JSONB NOT NULL,
    "steps" JSONB NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "rollback" JSONB,
    "previewUrl" TEXT,
    "metricKey" TEXT,
    "dedupeKey" TEXT NOT NULL,
    "error" TEXT,
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "appliedAt" TIMESTAMP(3),
    "rolledBackAt" TIMESTAMP(3),
    "recoveryStatus" TEXT,
    "recoveryNote" TEXT,
    "recoveryCheckedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Fix_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FixLog" (
    "id" TEXT NOT NULL,
    "fixId" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "detail" JSONB,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FixLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Fix_shopId_status_idx" ON "Fix"("shopId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Fix_shopId_dedupeKey_key" ON "Fix"("shopId", "dedupeKey");

-- CreateIndex
CREATE INDEX "FixLog_shopId_at_idx" ON "FixLog"("shopId", "at");

-- CreateIndex
CREATE INDEX "FixLog_fixId_at_idx" ON "FixLog"("fixId", "at");

-- AddForeignKey
ALTER TABLE "Fix" ADD CONSTRAINT "Fix_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Fix" ADD CONSTRAINT "Fix_anomalyId_fkey" FOREIGN KEY ("anomalyId") REFERENCES "Anomaly"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FixLog" ADD CONSTRAINT "FixLog_fixId_fkey" FOREIGN KEY ("fixId") REFERENCES "Fix"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FixLog" ADD CONSTRAINT "FixLog_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
