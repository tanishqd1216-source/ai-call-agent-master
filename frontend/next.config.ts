import type { NextConfig } from "next";

// Proxies the existing calling-agent console (webcall_server.py, unmodified)
// through this app's own origin, so "Launch" never leaves the ERP's single
// URL/tab and the HTTPS site never has to embed plain-HTTP content (which
// browsers block as mixed content). webcall.html's own JS
// calls these exact paths as root-absolute fetches, so the rewrite targets
// must match them verbatim rather than living under a prefix.
//
// On a hosted deployment (Vercel) WEBCALL_URL must be a public HTTPS URL for
// the webcall server; the localhost default only works on a developer machine.
const webcallTarget = process.env.WEBCALL_URL ?? "http://localhost:8080";

const nextConfig: NextConfig = {
  // Dev-mode static-paths generation forks a worker process per dynamic route
  // request; this sandbox blocks that kind of process spawn (same failure as
  // headless-browser launches here), which surfaces as "Jest worker
  // encountered N child process exceptions". Worker threads stay in-process
  // and sidestep it entirely.
  experimental: {
    workerThreads: true,
  },
  async rewrites() {
    return [
      { source: "/webcall", destination: `${webcallTarget}/` },
      { source: "/outbound", destination: `${webcallTarget}/outbound` },
      { source: "/inbound", destination: `${webcallTarget}/inbound` },
      { source: "/token", destination: `${webcallTarget}/token` },
      { source: "/recording", destination: `${webcallTarget}/recording` },
      { source: "/live", destination: `${webcallTarget}/live` },
      { source: "/api/:path*", destination: `${webcallTarget}/api/:path*` },
    ];
  },
};

export default nextConfig;
