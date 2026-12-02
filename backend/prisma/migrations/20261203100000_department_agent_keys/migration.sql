-- The voice runtime now has built-in collections, onboarding and HR helpdesk
-- agents. Give the seeded agent of each department its key, so its definition
-- can be published and tested from Agent Studio. Same conditions as the sales
-- agent's migration: skipped where the company already uses the key or the
-- agent already has one, and only the oldest of two same-named agents gets it.

UPDATE "Agent" a SET "key" = 'vetic_collections'
FROM "Department" d
WHERE d."id" = a."departmentId"
  AND d."slug" = 'billing-collections'
  AND a."name" = 'Collections Agent'
  AND a."key" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "Agent" b
    WHERE b."companyId" = a."companyId" AND b."key" = 'vetic_collections'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "Agent" b
    WHERE b."departmentId" = a."departmentId" AND b."name" = a."name" AND b."key" IS NULL
      AND (b."createdAt", b."id") < (a."createdAt", a."id")
  );

UPDATE "Agent" a SET "key" = 'vetic_onboarding'
FROM "Department" d
WHERE d."id" = a."departmentId"
  AND d."slug" = 'onboarding'
  AND a."name" = 'Onboarding Agent'
  AND a."key" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "Agent" b
    WHERE b."companyId" = a."companyId" AND b."key" = 'vetic_onboarding'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "Agent" b
    WHERE b."departmentId" = a."departmentId" AND b."name" = a."name" AND b."key" IS NULL
      AND (b."createdAt", b."id") < (a."createdAt", a."id")
  );

UPDATE "Agent" a SET "key" = 'vetic_hr'
FROM "Department" d
WHERE d."id" = a."departmentId"
  AND d."slug" = 'hr'
  AND a."name" = 'HR Helpdesk Agent'
  AND a."key" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "Agent" b
    WHERE b."companyId" = a."companyId" AND b."key" = 'vetic_hr'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "Agent" b
    WHERE b."departmentId" = a."departmentId" AND b."name" = a."name" AND b."key" IS NULL
      AND (b."createdAt", b."id") < (a."createdAt", a."id")
  );
