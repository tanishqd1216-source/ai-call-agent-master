-- Tenant scoping, roles and machine API keys.
--
-- Call, Department and Agent rows gain a required companyId. Everything that
-- existed before this migration was written while the product was
-- single-tenant, so existing rows are assigned to the oldest company. If rows
-- exist but no company does, a placeholder company is created to own them.

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('admin', 'operator', 'viewer');

-- Users that existed before roles had unrestricted access, so they keep it.
-- Users created from now on default to operator.
ALTER TABLE "User" ADD COLUMN "role" "Role" NOT NULL DEFAULT 'operator';
UPDATE "User" SET "role" = 'admin';

-- Add the tenant columns as nullable first so they can be backfilled.
ALTER TABLE "Agent" ADD COLUMN "companyId" TEXT;
ALTER TABLE "Call" ADD COLUMN "companyId" TEXT;
ALTER TABLE "Department" ADD COLUMN "companyId" TEXT;

INSERT INTO "Company" ("id", "name", "createdAt", "updatedAt")
SELECT 'legacy_default_company', 'Default Company', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "Company")
  AND (EXISTS (SELECT 1 FROM "Call")
    OR EXISTS (SELECT 1 FROM "Department")
    OR EXISTS (SELECT 1 FROM "Agent"));

UPDATE "Call"
SET "companyId" = (SELECT "id" FROM "Company" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1);
UPDATE "Department"
SET "companyId" = (SELECT "id" FROM "Company" ORDER BY "createdAt" ASC, "id" ASC LIMIT 1);
UPDATE "Agent" a
SET "companyId" = d."companyId"
FROM "Department" d
WHERE a."departmentId" = d."id";

ALTER TABLE "Agent" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "Call" ALTER COLUMN "companyId" SET NOT NULL;
ALTER TABLE "Department" ALTER COLUMN "companyId" SET NOT NULL;

-- Department slugs are now unique per company rather than globally.
DROP INDEX "Department_slug_key";
DROP INDEX "Department_sortOrder_idx";

-- CreateTable
CREATE TABLE "ApiKey" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "scopes" TEXT[],
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ApiKey_keyHash_key" ON "ApiKey"("keyHash");
CREATE INDEX "ApiKey_companyId_idx" ON "ApiKey"("companyId");
CREATE INDEX "Agent_companyId_idx" ON "Agent"("companyId");
CREATE INDEX "Call_companyId_startedAt_idx" ON "Call"("companyId", "startedAt");
CREATE INDEX "Department_companyId_sortOrder_idx" ON "Department"("companyId", "sortOrder");
CREATE UNIQUE INDEX "Department_companyId_slug_key" ON "Department"("companyId", "slug");

-- AddForeignKey
ALTER TABLE "Call" ADD CONSTRAINT "Call_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Department" ADD CONSTRAINT "Department_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Agent" ADD CONSTRAINT "Agent_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ApiKey" ADD CONSTRAINT "ApiKey_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
