-- AlterTable
ALTER TABLE "Agent" ADD COLUMN     "activeDefinitionVersion" INTEGER,
ADD COLUMN     "key" TEXT;

-- CreateTable
CREATE TABLE "AgentDefinitionVersion" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "note" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentDefinitionVersion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentDefinitionVersion_companyId_idx" ON "AgentDefinitionVersion"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "AgentDefinitionVersion_agentId_version_key" ON "AgentDefinitionVersion"("agentId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "Agent_companyId_key_key" ON "Agent"("companyId", "key");

-- AddForeignKey
ALTER TABLE "AgentDefinitionVersion" ADD CONSTRAINT "AgentDefinitionVersion_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentDefinitionVersion" ADD CONSTRAINT "AgentDefinitionVersion_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Give the two agents the voice runtime already knows a key, so definitions
-- can be published for them. They are recognised by the console they launch.
-- If a company somehow has two agents on the same console, only the oldest
-- gets the key (the key is unique per company).
UPDATE "Agent" a SET "key" = 'vetic_inbound'
WHERE a."launchUrl" = '/inbound'
  AND NOT EXISTS (
    SELECT 1 FROM "Agent" b
    WHERE b."companyId" = a."companyId" AND b."launchUrl" = '/inbound'
      AND (b."createdAt", b."id") < (a."createdAt", a."id")
  );

UPDATE "Agent" a SET "key" = 'vetic_outbound'
WHERE a."launchUrl" = '/outbound'
  AND NOT EXISTS (
    SELECT 1 FROM "Agent" b
    WHERE b."companyId" = a."companyId" AND b."launchUrl" = '/outbound'
      AND (b."createdAt", b."id") < (a."createdAt", a."id")
  );
