import "dotenv/config";
import { PrismaClient } from "../generated/prisma/client.js";
import { PrismaPg } from "@prisma/adapter-pg";
import { hashPassword } from "../src/lib/passwords.js";
import { generateApiKey } from "../src/lib/apiKeys.js";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

const TEST_EMAIL = "operator@vetic.in";
const TEST_PASSWORD = "ChangeMe123!";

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

  const departments: {
    slug: string;
    name: string;
    sortOrder: number;
    agents: { name: string; launchUrl?: string; key?: string }[];
  }[] = [
    { slug: "sales", name: "Sales", sortOrder: 0, agents: [{ name: "Inbound Sales Agent", key: "vetic_sales" }] },
    { slug: "hr", name: "HR", sortOrder: 1, agents: [{ name: "HR Helpdesk Agent", key: "vetic_hr" }] },
    {
      slug: "customer-support",
      name: "Customer Support",
      sortOrder: 2,
      agents: [
        // `key` is how the voice agent runtime finds this agent's definition.
        { name: "Inbound Agent", launchUrl: "/inbound", key: "vetic_inbound" },
        { name: "Outbound Agent", launchUrl: "/outbound", key: "vetic_outbound" },
      ],
    },
    { slug: "marketing", name: "Marketing", sortOrder: 3, agents: [{ name: "Campaign Agent" }] },
    {
      slug: "billing-collections",
      name: "Billing & Collections",
      sortOrder: 4,
      agents: [{ name: "Collections Agent", key: "vetic_collections" }],
    },
    { slug: "onboarding", name: "Onboarding", sortOrder: 5, agents: [{ name: "Onboarding Agent", key: "vetic_onboarding" }] },
  ];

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
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
