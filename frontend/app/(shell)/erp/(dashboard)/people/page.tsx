import { requireSession } from "@/lib/auth";
import { listPeople } from "@/lib/erp-api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InviteForm, PersonControls, ROLE_LABELS } from "@/components/erp/PeopleForms";
import { formatDateTime } from "@/lib/format";
import { revokeInviteAction } from "./actions";

export const metadata = { title: "People" };

function Section({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-6 flex flex-col gap-5">
      <div>
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        <p className="text-sm text-muted-foreground mt-0.5">{description}</p>
      </div>
      {children}
    </section>
  );
}

export default async function PeoplePage() {
  const session = await requireSession();

  if (session.user.role !== "admin") {
    return (
      <div className="flex flex-col gap-6">
        <h1 className="text-xl font-semibold tracking-tight">People</h1>
        <p className="text-sm rounded-lg border border-border bg-muted/40 px-4 py-3 text-muted-foreground">
          Only an admin of {session.company.name} can see who has access and invite others.
        </p>
      </div>
    );
  }

  const { users, invites } = await listPeople(session.token);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">People</h1>
        <p className="text-sm text-muted-foreground mt-0.5">
          Who can sign in to {session.company.name}, and what each of them can do.
        </p>
      </div>

      <Section
        title="Invite someone"
        description="You get a link to send them. They choose their own password when they open it."
      >
        <InviteForm />
      </Section>

      {invites.length > 0 && (
        <Section title="Invites not yet used" description="A link stops working when it is used, revoked or 7 days old.">
          <ul className="flex flex-col divide-y divide-border">
            {invites.map((invite) => (
              <li key={invite.id} className="py-3 first:pt-0 last:pb-0 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-sm break-all">{invite.email}</span>
                    <Badge variant="secondary">{ROLE_LABELS[invite.role]}</Badge>
                    {invite.status === "expired" && <Badge variant="outline">Expired</Badge>}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1">
                    Invited by {invite.invitedBy ?? "someone"} on {formatDateTime(invite.createdAt)}.{" "}
                    {invite.status === "expired" ? "Expired" : "Expires"} {formatDateTime(invite.expiresAt)}.
                  </div>
                </div>
                <form action={revokeInviteAction}>
                  <input type="hidden" name="id" value={invite.id} />
                  <Button type="submit" variant="outline" size="sm">
                    {invite.status === "expired" ? "Clear" : "Revoke"}
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section
        title={`${users.length} ${users.length === 1 ? "person has" : "people have"} access`}
        description="Changing a role takes effect at once. Removing someone signs them out everywhere."
      >
        <ul className="flex flex-col divide-y divide-border">
          {users.map((user) => {
            const isMe = user.id === session.user.id;
            return (
              <li key={user.id} className="py-3 first:pt-0 last:pb-0 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-sm break-all">{user.name || user.email}</span>
                    {isMe && <Badge variant="outline">You</Badge>}
                  </div>
                  <div className="text-xs text-muted-foreground mt-1 break-all">
                    {user.name ? `${user.email} · ` : ""}Joined {formatDateTime(user.createdAt)}
                  </div>
                </div>
                {isMe ? (
                  // An admin cannot change or remove themselves, so the company always keeps one.
                  <Badge variant="secondary">{ROLE_LABELS[user.role]}</Badge>
                ) : (
                  <PersonControls id={user.id} email={user.email} role={user.role} />
                )}
              </li>
            );
          })}
        </ul>
      </Section>
    </div>
  );
}
