-- CreateTable
CREATE TABLE "CallTranscriptLine" (
    "id" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "role" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallTranscriptLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallReview" (
    "id" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "claimedAt" TIMESTAMP(3) NOT NULL,
    "summary" TEXT,
    "sentiment" TEXT,
    "resolved" TEXT,
    "rulesChecked" INTEGER NOT NULL DEFAULT 0,
    "rulesFailed" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "ruleResults" JSONB,
    "model" TEXT,
    "error" TEXT,
    "reviewedAt" TIMESTAMP(3),

    CONSTRAINT "CallReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallReviewer" (
    "companyId" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CallReviewer_pkey" PRIMARY KEY ("companyId")
);

-- CreateIndex
CREATE UNIQUE INDEX "CallTranscriptLine_callId_seq_key" ON "CallTranscriptLine"("callId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "CallReview_callId_key" ON "CallReview"("callId");

-- CreateIndex
CREATE INDEX "CallReview_companyId_status_idx" ON "CallReview"("companyId", "status");

-- AddForeignKey
ALTER TABLE "CallTranscriptLine" ADD CONSTRAINT "CallTranscriptLine_callId_fkey" FOREIGN KEY ("callId") REFERENCES "Call"("callId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallReview" ADD CONSTRAINT "CallReview_callId_fkey" FOREIGN KEY ("callId") REFERENCES "Call"("callId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallReview" ADD CONSTRAINT "CallReview_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallReviewer" ADD CONSTRAINT "CallReviewer_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

