import Link from "next/link";
import { lookupInvite } from "@/lib/erp-api";
import { AcceptInviteForm } from "@/components/erp/AcceptInviteForm";
import { formatDateTime } from "@/lib/format";

export const metadata = { title: "Join your team", robots: { index: false } };

const ROLE_MEANS = {
  admin: "an admin, who can manage people, keys and agents",
  operator: "an operator, who can launch agents and read calls",
  viewer: "a viewer, who can read calls and settings",
} as const;

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md flex flex-col gap-6">
        <Link href="/" className="flex items-center gap-2 self-center">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground font-semibold text-sm">
            M
          </span>
          <span className="font-semibold tracking-tight">Meridian</span>
        </Link>
        <div className="rounded-2xl border border-border bg-surface p-6 flex flex-col gap-5">{children}</div>
      </div>
    </main>
  );
}

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invite = await lookupInvite(token);

  if (invite === "rate_limited") {
    return (
      <Frame>
        <h1 className="text-xl font-semibold tracking-tight">Too many attempts</h1>
        <p className="text-sm text-muted-foreground">Wait a few minutes, then open your invite link again.</p>
      </Frame>
    );
  }

  if (!invite) {
    return (
      <Frame>
        <h1 className="text-xl font-semibold tracking-tight">This invite link no longer works</h1>
        <p className="text-sm text-muted-foreground">
          A link works once and for 7 days. It may also have been replaced by a newer one. Ask the person who invited
          you to send a new link.
        </p>
        <Link href="/" className="text-sm text-primary underline-offset-4 hover:underline">
          Go to sign in
        </Link>
      </Frame>
    );
  }

  return (
    <Frame>
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Join {invite.companyName}</h1>
        <p className="text-sm text-muted-foreground mt-1">
          You have been invited as {ROLE_MEANS[invite.role]}. Your sign-in address will be{" "}
          <span className="font-medium text-foreground break-all">{invite.email}</span>.
        </p>
      </div>
      <AcceptInviteForm token={token} email={invite.email} />
      <p className="text-xs text-muted-foreground">This link expires on {formatDateTime(invite.expiresAt)}.</p>
    </Frame>
  );
}
