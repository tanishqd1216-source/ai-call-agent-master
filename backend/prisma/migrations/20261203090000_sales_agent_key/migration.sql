-- The voice runtime now has a built-in sales agent, vetic_sales. Give the
-- seeded "Inbound Sales Agent" in each company's Sales department that key,
-- so its definition can be published and tested from Agent Studio.
-- Skipped where a company already uses the key, or has given the agent a key
-- of its own. If a Sales department has two agents by that name, only the
-- oldest gets it (the key is unique per company).
UPDATE "Agent" a SET "key" = 'vetic_sales'
FROM "Department" d
WHERE d."id" = a."departmentId"
  AND d."slug" = 'sales'
  AND a."name" = 'Inbound Sales Agent'
  AND a."key" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "Agent" b
    WHERE b."companyId" = a."companyId" AND b."key" = 'vetic_sales'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "Agent" b
    WHERE b."departmentId" = a."departmentId" AND b."name" = a."name" AND b."key" IS NULL
      AND (b."createdAt", b."id") < (a."createdAt", a."id")
  );
