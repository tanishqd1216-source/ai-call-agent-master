import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { listCompanies } from "@/lib/erp-api";
import { formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { NewCompanyForm } from "@/components/erp/NewCompanyForm";
import { leaveCompanyAction, openCompanyAction } from "./actions";

export const metadata = { title: "Companies", robots: { index: false } };

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

// For the Meridian admin only: every company on the platform, with a way into
// each. To anyone else this page does not exist.
export default async function CompaniesPage() {
  const session = await requireSession();
  const list = session.platformAdmin ? await listCompanies(session.token) : null;
  if (!list) notFound();

  const customers = list.companies.filter((c) => c.id !== list.homeCompanyId);
  const working = session.actingAsPlatformAdmin ? session.company : null;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Companies</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Every company that uses Meridian. Open one to see its calls, agents, people and settings exactly as its own
          admin does. Opening a company is written to that company’s audit log.
        </p>
      </div>

      <section className="rounded-2xl border border-border bg-surface p-6">
        {customers.length === 0 ? (
          <p className="text-sm text-muted-foreground">No companies yet. Create the first one below.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {customers.map((company) => {
              const isOpen = working?.id === company.id;
              return (
                <li
                  key={company.id}
                  className="py-4 first:pt-0 last:pb-0 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium break-words">{company.name}</span>
                      {isOpen && (
                        <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs">
                          Open now
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      {count(company.people, "person", "people")} · {count(company.agents, "agent", "agents")} ·{" "}
                      {count(company.calls, "call", "calls")} · added {formatDateTime(company.createdAt)}
                    </div>
                  </div>
                  {isOpen ? (
                    <form action={leaveCompanyAction} className="shrink-0">
                      <Button type="submit" variant="outline">
                        Leave
                      </Button>
                    </form>
                  ) : (
                    <form action={openCompanyAction} className="shrink-0">
                      <input type="hidden" name="companyId" value={company.id} />
                      <Button type="submit">Open</Button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-border bg-surface p-6 flex flex-col gap-5">
        <div>
          <h2 className="text-base font-semibold tracking-tight">Add a company</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Sets up a new customer with the standard departments and agents, and gives you an invite link for its first
            admin. No password is set here.
          </p>
        </div>
        <div className="max-w-md">
          <NewCompanyForm mode="session" />
        </div>
      </section>
    </div>
  );
}
