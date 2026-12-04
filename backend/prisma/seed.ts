import "dotenv/config";
import { PrismaClient } from "../generated/prisma/client.js";
import { PrismaPg } from "@prisma/adapter-pg";
import { hashPassword } from "../src/lib/passwords.js";
import { generateApiKey } from "../src/lib/apiKeys.js";
import { DEFAULT_DEPARTMENTS } from "../src/lib/companyDefaults.js";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

const TEST_EMAIL = "operator@vetic.in";
const TEST_PASSWORD = "ChangeMe123!";
// The platform operator's own company, and its admin: the one login that can
// open every company on the platform. Starts with the same password as the
// test login above. Change both before anyone else can reach the site.
const PLATFORM_COMPANY = "Meridian";
const PLATFORM_ADMIN_EMAIL = "admin@meridian";

async function main() {
  const company = await prisma.company.upsert({
    where: { name: "Vetic Demo Clinic" },
    update: {},
    create: { name: "Vetic Demo Clinic" },
  });

  await prisma.user.upsert({
    where: { email: TEST_EMAIL },
    update: {},
    create: {
      email: TEST_EMAIL,
      passwordHash: await hashPassword(TEST_PASSWORD),
      name: "Operator",
      role: "admin",
      companyId: company.id,
    },
  });

  const platformCompany = await prisma.company.upsert({
    where: { name: PLATFORM_COMPANY },
    update: {},
    create: { name: PLATFORM_COMPANY },
  });
  await prisma.user.upsert({
    where: { email: PLATFORM_ADMIN_EMAIL },
    // An existing account keeps its password; it is only made a platform admin.
    update: { platformAdmin: true },
    create: {
      email: PLATFORM_ADMIN_EMAIL,
      passwordHash: await hashPassword(TEST_PASSWORD),
      name: "Meridian admin",
      role: "admin",
      companyId: platformCompany.id,
      platformAdmin: true,
    },
  });

  // The same departments and agents a newly created company starts with.
  const departments = DEFAULT_DEPARTMENTS;

  for (const dept of departments) {
    const department = await prisma.department.upsert({
      where: { companyId_slug: { companyId: company.id, slug: dept.slug } },
      update: { name: dept.name, sortOrder: dept.sortOrder },
      create: { companyId: company.id, slug: dept.slug, name: dept.name, sortOrder: dept.sortOrder },
    });

    for (const [index, agent] of dept.agents.entries()) {
      const existing = await prisma.agent.findFirst({
        where: { departmentId: department.id, name: agent.name },
      });
      const launchUrl = agent.launchUrl ?? null;
      if (existing) {
        await prisma.agent.update({
          where: { id: existing.id },
          // Never clears a key an admin set by hand.
          data: { sortOrder: index, launchUrl, ...(agent.key ? { key: agent.key } : {}) },
        });
      } else {
        await prisma.agent.create({
          data: {
            name: agent.name,
            departmentId: department.id,
            companyId: company.id,
            sortOrder: index,
            launchUrl,
            key: agent.key ?? null,
          },
        });
      }
    }
  }

  // The voice agent needs a key to report call events and load integrations
  // and agent definitions. This first key may also publish definitions
  // (agents:write), so a fresh install can run tools/sync_agent_definitions.py.
  // Only its hash is stored, so it can be printed just this once.
  const existingKeys = await prisma.apiKey.count({ where: { companyId: company.id } });
  if (existingKeys === 0) {
    const { key, prefix, keyHash } = generateApiKey();
    await prisma.apiKey.create({
      data: {
        companyId: company.id,
        name: "Voice agent (seed)",
        scopes: [
          "events:write",
          "integrations:read",
          "agents:read",
          "agents:write",
          "simulations:run",
          "calls:review",
        ],
        prefix,
        keyHash,
      },
    });
    console.log(`Agent API key (shown once, set as MERIDIAN_API_KEY in livekit_agent/.env): ${key}`);
  }

  console.log("Seed complete.");
  console.log(`Company: ${company.name}`);
  console.log(`Test login -> email: ${TEST_EMAIL}  password: ${TEST_PASSWORD}`);
  console.log(`Platform admin -> email: ${PLATFORM_ADMIN_EMAIL}  (same password unless it already existed)`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
