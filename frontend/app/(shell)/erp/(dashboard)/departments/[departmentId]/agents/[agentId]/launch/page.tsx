import { notFound } from "next/navigation";
import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { getDepartmentAgents } from "@/lib/erp-api";
import { getDepartmentDescription } from "@/lib/department-marketing-copy";
import { LaunchFrame } from "@/components/erp/LaunchFrame";

// Where the calling console is, as this page should address it.
//
// Next to a console it can reach (a developer machine, or a hosted site given
// WEBCALL_URL), the console is proxied through this app's own origin by
// next.config.ts, so the path is used as it is.
//
// On the hosted site with no WEBCALL_URL there is nothing to proxy to: the
// console runs on the operator's own computer, which the server cannot reach
// but the operator's browser can. Browsers allow a secure page to embed
// http://localhost, so the frame points straight at it.
function consoleAddress(launchUrl: string | null): { src: string; onThisComputer: boolean } {
  const path = launchUrl ?? "/webcall";
  if (/^https?:\/\//.test(path)) return { src: path, onThisComputer: false };
  const proxied = Boolean(process.env.WEBCALL_URL) || !process.env.VERCEL;
  if (proxied) return { src: path, onThisComputer: false };
  const local = (process.env.LOCAL_WEBCALL_URL ?? "http://localhost:8080").replace(/\/+$/, "");
  // "/webcall" is this app's name for the console's own front page.
  return { src: `${local}${path === "/webcall" ? "/" : path}`, onThisComputer: true };
}

export default async function AgentLaunchPage({
  params,
}: {
  params: Promise<{ departmentId: string; agentId: string }>;
}) {
  const { departmentId, agentId } = await params;
  const session = await requireSession();
  const department = await getDepartmentAgents(session.token, departmentId);
  const agent = department?.agents.find((a) => a.id === agentId);

  if (!department || !agent) {
    notFound();
  }
  const { src, onThisComputer } = consoleAddress(agent.launchUrl);

  return (
    // Breaks out of the shell layout's padded/max-width <main> so the console
    // fills the entire viewport below the (fixed) top nav bar.
    <LaunchFrame>
      <div className="flex items-center gap-3 border-b border-border bg-surface px-4 py-3 shrink-0">
        <Link
          href="/erp"
          aria-label={`Back to ${department.name}`}
          title={`Back to ${department.name}`}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
        >
          ←
        </Link>
        <div className="min-w-0">
          <h1 className="text-sm font-semibold leading-tight">{agent.name}</h1>
          <p className="truncate text-xs text-muted-foreground">
            {getDepartmentDescription(department.slug)}
          </p>
        </div>
      </div>

      {onThisComputer && (
        <p className="border-b border-border bg-muted/40 px-4 py-2 text-xs text-muted-foreground shrink-0">
          Calls run on your own computer. This shows the calling console from {src.replace(/^https?:\/\//, "")}, so it
          works only on the computer where the console is running. If the area below stays empty, start the console,
          allow access to the local network if your browser asks, or{" "}
          <a href={src} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-4">
            open the console in a new tab
          </a>
          .
        </p>
      )}

      {/* Either a same-origin path proxied by next.config.ts's rewrites, or the
          console on the operator's own computer (see consoleAddress). */}
      <iframe
        src={src}
        title={agent.name}
        allow="microphone; autoplay; local-network-access"
        className="w-full flex-1 border-0"
      />
    </LaunchFrame>
  );
}
