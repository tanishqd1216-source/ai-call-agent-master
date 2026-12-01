"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import {
  ApiError,
  DefinitionRejectedError,
  activateAgentDefinitionVersion,
  cancelSimulation,
  getAgentDefinition,
  getAgentDefinitionVersion,
  getSimulation,
  publishAgentDefinition,
  setAgentKey,
  startSimulation,
  type SimulationRunDetail,
  type SimulationRunSummary,
} from "@/lib/erp-api";
import {
  definitionFromForm,
  sameDefinition,
  studioValues,
  withDefaults,
  type StudioValues,
} from "@/lib/agent-definition";

const LIST = "/erp/agents";

function studioPath(agentId: string): string {
  return `${LIST}/${encodeURIComponent(agentId)}`;
}

// One saved version's values, for the Studio's "restore from" choice. Reading
// a version is open to every signed-in user of the company, like the page.
export async function loadVersionValuesAction(
  agentId: string,
  version: number,
): Promise<StudioValues | null> {
  const { token } = await requireSession();
  if (!agentId || !Number.isInteger(version) || version < 1) return null;
  const row = await getAgentDefinitionVersion(token, agentId, version);
  return row ? studioValues(withDefaults(row.definition)) : null;
}

// ── Test calls ────────────────────────────────────────────────────────────────

export type StartSimulationResult =
  | { ok: true; run: SimulationRunSummary }
  | { ok: false; error: string; details?: string[] };

// Queues test calls for the draft in the form. Nothing is published.
export async function startSimulationAction(formData: FormData): Promise<StartSimulationResult> {
  const { token } = await requireSession();
  const agentId = String(formData.get("agentId") ?? "");
  if (!agentId) return { ok: false, error: "Missing agent." };

  const current = await getAgentDefinition(token, agentId);
  if (!current) return { ok: false, error: "This agent no longer exists." };
  if (!current.agent.key) return { ok: false, error: "Give this agent a key first." };

  const parsed = definitionFromForm(formData, current.agent.key);
  if (!parsed.ok) {
    return { ok: false, error: "Some values need fixing before this can be tested.", details: parsed.errors };
  }

  const limit = Number(formData.get("caseLimit"));
  const caseLimit = Number.isInteger(limit) && limit > 0 ? limit : null;
  try {
    const run = await startSimulation(token, agentId, parsed.definition, caseLimit);
    return { ok: true, run };
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) {
      return { ok: false, error: "Only an admin can start test calls." };
    }
    if (err instanceof DefinitionRejectedError && (err.status === 400 || err.status === 409)) {
      return { ok: false, error: err.message, details: err.issues.slice(0, 8) };
    }
    return { ok: false, error: "Could not start the test calls. Try again." };
  }
}

// The current state of one run, polled by the Studio while it is in progress.
export async function loadSimulationAction(runId: string): Promise<SimulationRunDetail | null> {
  const { token } = await requireSession();
  if (!runId) return null;
  return getSimulation(token, runId);
}

export async function cancelSimulationAction(runId: string): Promise<void> {
  const { token } = await requireSession();
  if (runId) await cancelSimulation(token, runId);
}

export type PublishState = { error?: string; details?: string[]; info?: string } | null;
export type KeyState = { error?: string } | null;

function failure(err: unknown, fallback: string): { error: string; details?: string[] } {
  if (err instanceof ApiError && err.status === 403) {
    return { error: "Only an admin can change an agent's definition." };
  }
  if (err instanceof ApiError && err.status === 404) {
    return { error: "This agent no longer exists." };
  }
  if (err instanceof DefinitionRejectedError && (err.status === 400 || err.status === 409)) {
    return { error: err.message, details: err.issues.slice(0, 8) };
  }
  return { error: fallback };
}

export async function publishDefinitionAction(
  _prev: PublishState,
  formData: FormData,
): Promise<PublishState> {
  const { token } = await requireSession();
  const agentId = String(formData.get("agentId") ?? "");
  const note = String(formData.get("note") ?? "").trim();
  if (!agentId) return { error: "Missing agent." };

  // The key and the version being edited come from the server, not the form.
  const current = await getAgentDefinition(token, agentId);
  if (!current) return { error: "This agent no longer exists." };
  if (!current.agent.key) return { error: "Give this agent a key before publishing a definition." };

  if (formData.get("confirm") !== "on") {
    return { error: "Tick the box to confirm you want this to go live." };
  }

  const parsed = definitionFromForm(formData, current.agent.key);
  if (!parsed.ok) {
    return { error: "Some values need fixing before this can be published.", details: parsed.errors };
  }

  if (current.definition && sameDefinition(current.definition, parsed.definition)) {
    return { info: `Nothing to publish: this is identical to version ${current.activeVersion}, which is already live.` };
  }

  let version: number;
  try {
    const result = await publishAgentDefinition(token, agentId, parsed.definition, note);
    version = result.version;
  } catch (err) {
    return failure(err, "Could not publish. Nothing was changed; try again.");
  }

  revalidatePath(LIST, "layout");
  redirect(`${studioPath(agentId)}?published=${version}`);
}

// Makes an earlier version the live one. This is the rollback.
export async function activateVersionAction(formData: FormData): Promise<void> {
  const { token } = await requireSession();
  const agentId = String(formData.get("agentId") ?? "");
  const version = Number(formData.get("version"));
  if (!agentId || !Number.isInteger(version) || version < 1) return;

  // Refuse to point calls at a version that is not there.
  const target = await getAgentDefinitionVersion(token, agentId, version);
  if (!target) redirect(`${studioPath(agentId)}?problem=missing-version`);

  try {
    await activateAgentDefinitionVersion(token, agentId, version);
  } catch (err) {
    const admin = !(err instanceof ApiError && err.status === 403);
    redirect(`${studioPath(agentId)}?problem=${admin ? "activate-failed" : "admin-only"}`);
  }

  revalidatePath(LIST, "layout");
  redirect(`${studioPath(agentId)}?activated=${version}`);
}

export async function setAgentKeyAction(_prev: KeyState, formData: FormData): Promise<KeyState> {
  const { token } = await requireSession();
  const agentId = String(formData.get("agentId") ?? "");
  const key = String(formData.get("key") ?? "").trim();
  if (!agentId) return { error: "Missing agent." };
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(key)) {
    return { error: "Use letters, digits, underscores and hyphens only, for example acme_sales." };
  }

  try {
    await setAgentKey(token, agentId, key);
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      return { error: err.message };
    }
    return failure(err, "Could not save the key. Try again.");
  }

  revalidatePath(LIST, "layout");
  redirect(studioPath(agentId));
}
