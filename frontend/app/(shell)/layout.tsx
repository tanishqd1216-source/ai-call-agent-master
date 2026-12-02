import { getSession } from "@/lib/auth";
import { listDepartmentsWithAgents } from "@/lib/erp-api";
import { Sidebar } from "@/components/layout/Sidebar";
import { leaveCompanyAction } from "@/app/(shell)/platform/actions";

export default async function ShellLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSession();
  const departments = session ? await listDepartmentsWithAgents(session.token) : [];

  return (
    <div className="min-h-screen bg-background text-foreground">
      <Sidebar session={session} departments={departments} />
      <div className="pt-16 md:pt-0 md:pl-72">
        {session?.actingAsPlatformAdmin && (
          <div
            role="status"
            className="flex flex-col gap-2 border-b border-primary/40 bg-primary/10 px-6 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
          >
            <span>
              You are working in <strong className="font-semibold">{session.company.name}</strong> as the Meridian
              admin. What you change here is recorded in its audit log.
            </span>
            <form action={leaveCompanyAction} className="shrink-0">
              <button
                type="submit"
                className="rounded-lg border border-primary/40 bg-background px-3 py-1.5 text-sm font-medium hover:bg-muted transition-colors"
              >
                Back to all companies
              </button>
            </form>
          </div>
        )}
        <main className="px-6 py-6 max-w-6xl mx-auto w-full">{children}</main>
      </div>
    </div>
  );
}
