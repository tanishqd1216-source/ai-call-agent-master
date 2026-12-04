// The departments and agents every company starts with. Used by the seed
// (prisma/seed.ts) and when a new company is created (routes/platform.ts).

export type DefaultAgent = {
  name: string;
  // The calling console page that launches it, for agents that have one.
  launchUrl?: string;
  // How the voice agent runtime finds this agent's definition.
  key?: string;
};

export type DefaultDepartment = { slug: string; name: string; sortOrder: number; agents: DefaultAgent[] };

export const DEFAULT_DEPARTMENTS: DefaultDepartment[] = [
  { slug: "sales", name: "Sales", sortOrder: 0, agents: [{ name: "Inbound Sales Agent", key: "vetic_sales" }] },
  { slug: "hr", name: "HR", sortOrder: 1, agents: [{ name: "HR Helpdesk Agent", key: "vetic_hr" }] },
  {
    slug: "customer-support",
    name: "Customer Support",
    sortOrder: 2,
    agents: [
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
