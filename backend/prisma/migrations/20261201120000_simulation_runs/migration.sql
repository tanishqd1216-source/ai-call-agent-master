-- CreateTable
CREATE TABLE "SimulationRun" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "definition" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "caseIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "caseLimit" INTEGER,
    "totalCases" INTEGER,
    "passed" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "errored" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "requestedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "SimulationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SimulationCase" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "caseType" TEXT,
    "verdict" TEXT NOT NULL,
    "violatedRules" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reasoning" TEXT,
    "transcript" TEXT NOT NULL DEFAULT '',
    "turnCount" INTEGER,
    "latencyMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SimulationCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SimulationRunner" (
    "companyId" TEXT NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SimulationRunner_pkey" PRIMARY KEY ("companyId")
);

-- CreateIndex
CREATE INDEX "SimulationRun_agentId_createdAt_idx" ON "SimulationRun"("agentId", "createdAt");

-- CreateIndex
CREATE INDEX "SimulationRun_companyId_status_createdAt_idx" ON "SimulationRun"("companyId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SimulationCase_runId_caseId_key" ON "SimulationCase"("runId", "caseId");

-- AddForeignKey
ALTER TABLE "SimulationRun" ADD CONSTRAINT "SimulationRun_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SimulationRun" ADD CONSTRAINT "SimulationRun_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SimulationCase" ADD CONSTRAINT "SimulationCase_runId_fkey" FOREIGN KEY ("runId") REFERENCES "SimulationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SimulationRunner" ADD CONSTRAINT "SimulationRunner_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

