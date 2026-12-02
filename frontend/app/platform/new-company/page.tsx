import Link from "next/link";
import { NewCompanyForm } from "@/components/erp/NewCompanyForm";

export const metadata = { title: "Create a company", robots: { index: false } };

// For whoever runs the platform. The page is reachable by anyone, but it does
// nothing without the platform secret, which the backend checks and rate limits.
export default function NewCompanyPage() {
  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md flex flex-col gap-6">
        <Link href="/" className="flex items-center gap-2 self-center">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground font-semibold text-sm">
            M
          </span>
          <span className="font-semibold tracking-tight">Meridian</span>
        </Link>
        <div className="rounded-2xl border border-border bg-surface p-6 flex flex-col gap-5">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Create a company</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Sets up a new customer with the standard departments and agents, and gives you an invite link for its
              first admin. No password is set here.
            </p>
          </div>
          <NewCompanyForm />
        </div>
      </div>
    </main>
  );
}
