"use client";

import { startTransition, useActionState, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AGENT_TOOLS,
  sameStudioValue,
  studioValues,
  type FullAgentDefinition,
  type StudioField,
  type StudioValues,
} from "@/lib/agent-definition";
import type { SimulationOverview, SimulationRunSummary } from "@/lib/erp-api";
import { SimulationPanel } from "@/components/erp/SimulationPanel";
import {
  loadVersionValuesAction,
  publishDefinitionAction,
  setAgentKeyAction,
  type KeyState,
  type PublishState,
} from "@/app/(shell)/erp/(dashboard)/agents/actions";

const CONTROL =
  "w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none transition-colors " +
  "placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 " +
  "disabled:cursor-not-allowed disabled:opacity-70 dark:bg-input/30";

// Field -> the words used for it in summaries and on its Restore button.
const LABELS: Record<StudioField, string> = {
  name: "Name",
  direction: "Direction",
  customer_context: "How the caller is identified",
  ops_dashboard: "Live operations dashboard",
  tools: "Tools",
  base_rules: "Rules",
  call_flow: "Call flow",
  assembler: "How the prompt is put together",
  identified_caller_note: "Note added once the caller is identified",
  greeting_anonymous: "Greeting",
  greeting_named: "Greeting, with the caller's name",
  goodbye_normal: "Goodbye",
  goodbye_normal_named: "Goodbye, with the caller's name",
  goodbye_silence: "Goodbye after silence",
  goodbye_silence_named: "Goodbye after silence, with the caller's name",
  silence_nudge: "Nudge",
  silence_timeout_seconds: "Silence before a nudge",
  silence_max_nudges: "Nudges before hanging up",
  stt_prompt: "Transcription vocabulary",
  stt_model: "Transcription model",
  stt_language: "Transcription language",
  tts_speaker: "Voice",
  tts_model: "Voice model",
  tts_language: "Voice language",
  tts_sample_rate: "Sample rate",
  tts_codec: "Audio format",
  llm_model: "Language model",
  knowledge_collection: "Knowledge base",
  endpointing_max_delay: "Longest wait after the caller stops",
  threshold_en: "Turn detector threshold",
  interruption_min_duration: "Shortest interruption",
  interruption_min_words: "Words needed to interrupt",
  preemptive_tts: "Start speaking early",
};
const FIELDS = Object.keys(LABELS) as StudioField[];

type TextField = { [K in StudioField]: StudioValues[K] extends string ? K : never }[StudioField];
type ToggleField = { [K in StudioField]: StudioValues[K] extends boolean ? K : never }[StudioField];

export type StudioVersion = { version: number; active: boolean };

function Field({
  label,
  hint,
  restore,
  children,
}: {
  label: string;
  hint?: string;
  // Rendered after the control, so the label still points at the control.
  restore?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium text-muted-foreground">{label}</span>
      {children}
      {(hint || restore) && (
        <span className="flex items-start justify-between gap-3">
          <span className="text-xs text-muted-foreground">{hint}</span>
          {restore}
        </span>
      )}
    </label>
  );
}

function Group({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-6 flex flex-col gap-5">
      <div>
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        {description && <p className="text-sm text-muted-foreground mt-0.5">{description}</p>}
      </div>
      {children}
    </section>
  );
}

function Notice({ tone, children }: { tone: "error" | "info"; children: React.ReactNode }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={
        tone === "error"
          ? "text-sm text-status-error-fg bg-status-error-bg rounded-lg px-3 py-2"
          : "text-sm rounded-lg border border-border bg-muted/40 px-3 py-2"
      }
    >
      {children}
    </div>
  );
}

export function AgentDefinitionForm({
  agentId,
  definition,
  liveDefinition,
  versions,
  canEdit,
  basedOn,
  simulation = null,
}: {
  agentId: string;
  // What fills the form.
  definition: FullAgentDefinition;
  // What calls run today, if anything is published.
  liveDefinition: FullAgentDefinition | null;
  versions: StudioVersion[];
  canEdit: boolean;
  basedOn: { kind: "active"; version: number } | { kind: "older"; version: number } | { kind: "template" };
  // Present when this agent has a test suite: recent test runs, and the hash
  // of the live version so runs of it can be recognised.
  simulation?: { overview: SimulationOverview; liveHash: string | null } | null;
}) {
  const [state, formAction, isPending] = useActionState<PublishState, FormData>(
    publishDefinitionAction,
    null,
  );

  const initial = useMemo(() => studioValues(definition), [definition]);
  const [values, setValues] = useState<StudioValues>(initial);
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);

  // ── Restore ──
  // Every field can be put back to what a saved version holds. The live
  // version is the default source; any earlier one can be chosen instead.
  const liveVersion = versions.find((v) => v.active)?.version ?? null;
  const [sources, setSources] = useState<Record<number, StudioValues>>(() => {
    const known: Record<number, StudioValues> = {};
    if (liveVersion !== null && liveDefinition) known[liveVersion] = studioValues(liveDefinition);
    if (basedOn.kind !== "template") known[basedOn.version] = initial;
    return known;
  });
  const [sourceVersion, setSourceVersion] = useState<number | null>(liveVersion);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);

  // With nothing published (a template), "restore" means back to the template.
  const source = sourceVersion !== null ? (sources[sourceVersion] ?? null) : initial;
  const sourceName = sourceVersion !== null ? `version ${sourceVersion}` : "the template";

  async function chooseSource(version: number) {
    setSourceError(null);
    setSourceVersion(version);
    if (sources[version]) return;
    setSourceLoading(true);
    try {
      const loaded = await loadVersionValuesAction(agentId, version);
      if (loaded) {
        setSources((known) => ({ ...known, [version]: loaded }));
      } else {
        setSourceError(`Version ${version} could not be loaded.`);
      }
    } catch {
      setSourceError(`Version ${version} could not be loaded. Check your connection and try again.`);
    } finally {
      setSourceLoading(false);
    }
  }

  const differing = source ? FIELDS.filter((field) => !sameStudioValue(field, values, source)) : [];
  const changed = FIELDS.filter((field) => !sameStudioValue(field, values, initial));

  function set<K extends StudioField>(field: K, value: StudioValues[K]) {
    setValues((current) => ({ ...current, [field]: value }));
  }

  function restore(fields: StudioField[]) {
    if (!source) return;
    setValues((current) => {
      const next = { ...current };
      for (const field of fields) {
        // Same key on both sides, so the types line up; TypeScript cannot see that through a loop.
        (next as Record<StudioField, unknown>)[field] = Array.isArray(source[field])
          ? [...(source[field] as string[])]
          : source[field];
      }
      return next;
    });
  }

  // The per-field Restore button: only there when the field differs from the
  // chosen saved version, so an untouched form shows none.
  function restoreButton(field: StudioField) {
    if (!canEdit || !source || !differing.includes(field)) return null;
    return (
      <button
        type="button"
        onClick={() => restore([field])}
        aria-label={`Restore ${LABELS[field]} from ${sourceName}`}
        title={`Put back the value from ${sourceName}`}
        className="shrink-0 text-xs font-medium text-primary hover:underline underline-offset-4"
      >
        Restore
      </button>
    );
  }

  const text = (field: TextField) => ({
    name: field,
    value: values[field],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      set(field, e.currentTarget.value),
  });

  const toggle = (field: ToggleField) => ({
    name: field,
    checked: values[field],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(field, e.currentTarget.checked),
  });

  function toggleTool(name: string, on: boolean) {
    set("tools", on ? [...values.tools.filter((t) => t !== name), name].sort() : values.tools.filter((t) => t !== name));
  }

  // The draft as form data, built from state rather than read from the page.
  // Publishing and test calls both send exactly this.
  function draftFormData(): FormData {
    const formData = new FormData();
    formData.set("agentId", agentId);
    formData.set(
      "threshold_other",
      JSON.stringify(definition.turn_taking.turn_detector_unlikely_threshold ?? {}),
    );
    for (const field of FIELDS) {
      const value = values[field];
      if (Array.isArray(value)) {
        for (const item of value) formData.append(field, item);
      } else if (typeof value === "boolean") {
        if (value) formData.set(field, "on");
      } else {
        formData.set(field, value);
      }
    }
    return formData;
  }

  // Submitted by hand: a form's own `action` would reset the fields when the
  // server answers with a validation message.
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = draftFormData();
    formData.set("note", note);
    if (confirmed) formData.set("confirm", "on");
    startTransition(() => formAction(formData));
  }

  // Which draft the last finished test run belongs to, so the publish box can
  // say whether what is about to go live was tested.
  const draftFingerprint = useMemo(() => JSON.stringify(values), [values]);
  const [tested, setTested] = useState<{ fingerprint: string; run: SimulationRunSummary } | null>(null);
  const testedThisDraft = tested !== null && tested.fingerprint === draftFingerprint ? tested.run : null;

  const isTemplate = basedOn.kind === "template";
  const canPublish = canEdit && confirmed && !isPending && (changed.length > 0 || isTemplate);
  const line = (field: TextField) => (
    <textarea {...text(field)} rows={2} className={`${CONTROL} py-1.5 resize-y`} />
  );
  const prompt = (field: TextField, rows: number) => (
    <>
      <textarea
        {...text(field)}
        rows={rows}
        spellCheck={false}
        className={`${CONTROL} py-2 font-mono text-xs leading-relaxed resize-y`}
      />
      <span className="text-xs text-muted-foreground tabular-nums">
        {values[field].length.toLocaleString("en-IN")} characters
      </span>
    </>
  );
  const number = (field: TextField, props: React.ComponentProps<typeof Input>) => (
    <Input {...text(field)} type="number" {...props} />
  );

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      {canEdit && (
        <section className="rounded-2xl border border-border bg-surface px-6 py-4 flex flex-col gap-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-sm">
              <span className="font-medium">Restore</span>
              <span className="text-muted-foreground">
                {" "}
                — a Restore button appears next to any field that differs from the saved version chosen
                here.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {versions.length > 0 && (
                <select
                  aria-label="Restore from"
                  value={sourceVersion ?? ""}
                  onChange={(e) => chooseSource(Number(e.currentTarget.value))}
                  disabled={sourceLoading || isPending}
                  className={`${CONTROL} h-8 w-auto`}
                >
                  {versions.map((v) => (
                    <option key={v.version} value={v.version}>
                      Version {v.version}
                      {v.active ? " (live)" : ""}
                      {v.version === 1 && !v.active ? " (first)" : ""}
                    </option>
                  ))}
                </select>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!source || differing.length === 0 || isPending}
                onClick={() => restore(differing)}
              >
                Restore everything
              </Button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground" role="status">
            {sourceLoading
              ? "Loading that version…"
              : !source
                ? "Choose a version to restore from."
                : differing.length === 0
                  ? `Every field matches ${sourceName}.`
                  : `${differing.length} ${differing.length === 1 ? "field differs" : "fields differ"} from ${sourceName}: ${differing
                      .map((field) => LABELS[field])
                      .join(", ")}.`}
            {" Restoring only changes this form. Nothing goes live until you publish."}
          </p>
          {sourceError && <Notice tone="error">{sourceError}</Notice>}
        </section>
      )}

      <fieldset disabled={!canEdit || isPending} className="flex flex-col gap-6 min-w-0">
        <Group
          title="Prompt"
          description="What the language model is told. The model is sensitive to wording: a small edit to one rule can change behaviour elsewhere."
        >
          <Field
            label="Rules"
            hint="Who the agent is, its tone, and the rules it must never break."
            restore={restoreButton("base_rules")}
          >
            {prompt("base_rules", 18)}
          </Field>
          <Field
            label="Call flow"
            hint="The steps of the call and what to do for each kind of issue."
            restore={restoreButton("call_flow")}
          >
            {prompt("call_flow", 24)}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="How the prompt is put together"
              hint="“Vetic service recovery” also fills the customer's last service and pet name into the text."
              restore={restoreButton("assembler")}
            >
              <select {...text("assembler")} className={`${CONTROL} h-8`}>
                <option value="sections">Rules, customer record, call flow</option>
                <option value="vetic_service_recovery">Vetic service recovery</option>
              </select>
            </Field>
            <Field
              label="Note added once the caller is identified"
              hint="Optional. {owner_name} becomes the caller's first name."
              restore={restoreButton("identified_caller_note")}
            >
              {line("identified_caller_note")}
            </Field>
          </div>
        </Group>

        <Group
          title="Spoken lines"
          description="Said word for word by the agent, not written by the language model. {name} becomes the caller's first name."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Greeting" restore={restoreButton("greeting_anonymous")}>
              {line("greeting_anonymous")}
            </Field>
            <Field
              label="Greeting, with the caller's name"
              hint="Optional. Used when the name is known at the start."
              restore={restoreButton("greeting_named")}
            >
              {line("greeting_named")}
            </Field>
            <Field label="Goodbye" restore={restoreButton("goodbye_normal")}>
              {line("goodbye_normal")}
            </Field>
            <Field label="Goodbye, with the caller's name" restore={restoreButton("goodbye_normal_named")}>
              {line("goodbye_normal_named")}
            </Field>
            <Field label="Goodbye after silence" restore={restoreButton("goodbye_silence")}>
              {line("goodbye_silence")}
            </Field>
            <Field
              label="Goodbye after silence, with the caller's name"
              restore={restoreButton("goodbye_silence_named")}
            >
              {line("goodbye_silence_named")}
            </Field>
            <Field label="Nudge" hint="Said when the caller goes quiet." restore={restoreButton("silence_nudge")}>
              {line("silence_nudge")}
            </Field>
            <div className="grid gap-4 grid-cols-2">
              <Field
                label="Silence before a nudge"
                hint="Seconds."
                restore={restoreButton("silence_timeout_seconds")}
              >
                {number("silence_timeout_seconds", { min: 1, step: "any" })}
              </Field>
              <Field label="Nudges before hanging up" restore={restoreButton("silence_max_nudges")}>
                {number("silence_max_nudges", { min: 1, step: 1 })}
              </Field>
            </div>
          </div>
        </Group>

        <Group title="Behaviour" description="What kind of call this is and what the agent is able to do during it.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" restore={restoreButton("name")}>
              <Input {...text("name")} />
            </Field>
            <Field label="Direction" restore={restoreButton("direction")}>
              <select {...text("direction")} className={`${CONTROL} h-8`}>
                <option value="inbound">Inbound: the customer calls in</option>
                <option value="outbound">Outbound: the agent places the call</option>
              </select>
            </Field>
            <Field
              label="How the caller is identified"
              hint="This also decides which lookup tools make sense below."
              restore={restoreButton("customer_context")}
            >
              <select {...text("customer_context")} className={`${CONTROL} h-8`}>
                <option value="preloaded">Known before the call starts</option>
                <option value="lookup">Looked up during the call</option>
              </select>
            </Field>
            <div className="flex flex-col gap-1 sm:pt-6">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" {...toggle("ops_dashboard")} className="mt-0.5" />
                <span>
                  <span className="font-medium">Live operations dashboard</span>
                  <span className="block text-xs text-muted-foreground">
                    Tracks the call&rsquo;s phase and reports the end of the call before the goodbye.
                  </span>
                </span>
              </label>
              <span className="self-end">{restoreButton("ops_dashboard")}</span>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-muted-foreground">Tools</span>
              {restoreButton("tools")}
            </span>
            <ul className="grid gap-2 sm:grid-cols-2">
              {AGENT_TOOLS.map((tool) => (
                <li key={tool.name}>
                  <label className="flex items-start gap-2 text-sm rounded-lg border border-border px-3 py-2 h-full">
                    <input
                      type="checkbox"
                      name="tools"
                      value={tool.name}
                      checked={tool.required ? true : values.tools.includes(tool.name)}
                      disabled={tool.required}
                      onChange={(e) => toggleTool(tool.name, e.currentTarget.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="font-medium">{tool.label}</span>
                      <span className="block text-xs text-muted-foreground">{tool.description}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        </Group>

        <Group
          title="Voice and models"
          description="An environment variable set on the voice agent (for example SARVAM_SPEAKER) still wins over the value here."
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Voice" restore={restoreButton("tts_speaker")}>
              <Input {...text("tts_speaker")} />
            </Field>
            <Field label="Voice model" restore={restoreButton("tts_model")}>
              <Input {...text("tts_model")} />
            </Field>
            <Field label="Voice language" restore={restoreButton("tts_language")}>
              <Input {...text("tts_language")} />
            </Field>
            <Field label="Sample rate" hint="Hz." restore={restoreButton("tts_sample_rate")}>
              {number("tts_sample_rate", { min: 8000, step: 1 })}
            </Field>
            <Field label="Audio format" restore={restoreButton("tts_codec")}>
              <Input {...text("tts_codec")} />
            </Field>
            <Field label="Language model" restore={restoreButton("llm_model")}>
              <Input {...text("llm_model")} />
            </Field>
            <Field label="Transcription model" restore={restoreButton("stt_model")}>
              <Input {...text("stt_model")} />
            </Field>
            <Field label="Transcription language" restore={restoreButton("stt_language")}>
              <Input {...text("stt_language")} />
            </Field>
            <Field
              label="Knowledge base"
              hint="The collection the search tool reads."
              restore={restoreButton("knowledge_collection")}
            >
              <Input {...text("knowledge_collection")} />
            </Field>
          </div>
          <Field
            label="Transcription vocabulary"
            hint="Words the transcriber should expect, comma-separated. Brand names and digits help most."
            restore={restoreButton("stt_prompt")}
          >
            {line("stt_prompt")}
          </Field>
        </Group>

        <Group
          title="Turn-taking"
          description="How quickly the agent answers and how easily it can be interrupted. These were tuned against real calls; change one at a time."
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Longest wait after the caller stops"
              hint="Seconds. Lower answers faster but cuts callers off more."
              restore={restoreButton("endpointing_max_delay")}
            >
              {number("endpointing_max_delay", { min: 0.1, step: "any" })}
            </Field>
            <Field
              label="Turn detector threshold"
              hint="English, between 0 and 1. Lower treats more pauses as the end of a turn. Empty uses the detector's default."
              restore={restoreButton("threshold_en")}
            >
              {number("threshold_en", { min: 0, max: 1, step: "any" })}
            </Field>
            <Field
              label="Shortest interruption"
              hint="Seconds of caller speech before the agent pauses."
              restore={restoreButton("interruption_min_duration")}
            >
              {number("interruption_min_duration", { min: 0, step: "any" })}
            </Field>
            <Field
              label="Words needed to interrupt"
              hint="0 pauses on sound alone, which is fastest."
              restore={restoreButton("interruption_min_words")}
            >
              {number("interruption_min_words", { min: 0, step: 1 })}
            </Field>
            <div className="flex flex-col gap-1">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" {...toggle("preemptive_tts")} className="mt-0.5" />
                <span>
                  <span className="font-medium">Start speaking early</span>
                  <span className="block text-xs text-muted-foreground">
                    Prepares the voice while still deciding whether the caller has finished.
                  </span>
                </span>
              </label>
              <span className="self-end">{restoreButton("preemptive_tts")}</span>
            </div>
          </div>
        </Group>
      </fieldset>

      {simulation && (
        <SimulationPanel
          canRun={canEdit}
          overview={simulation.overview}
          liveHash={simulation.liveHash}
          liveVersion={liveVersion}
          draftFingerprint={draftFingerprint}
          buildFormData={draftFormData}
          onTested={setTested}
        />
      )}

      {canEdit && (
        <section className="rounded-2xl border border-primary/40 bg-primary/5 p-6 flex flex-col gap-4">
          <div>
            <h2 className="text-base font-semibold tracking-tight">Publish</h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              Publishing creates a new version and makes it live. The agent uses it from its next call.
              Earlier versions are kept, so you can roll back.
            </p>
          </div>

          {basedOn.kind === "older" && (
            <Notice tone="info">
              You are looking at version {basedOn.version}, which is not the live one. Edit it and publish to
              create a new version from it, or use “Make live” in the history to switch back to it unchanged.
            </Notice>
          )}
          {isTemplate && (
            <Notice tone="info">
              This is a starting template, not something the agent runs today. Replace the placeholder
              prompt before publishing.
            </Notice>
          )}

          <p className="text-sm">
            {changed.length === 0
              ? isTemplate
                ? "Nothing edited yet."
                : "No changes yet."
              : `Changed: ${changed.map((field) => LABELS[field]).join(", ")}.`}
          </p>

          {simulation && (changed.length > 0 || isTemplate) && (
            <p className="text-sm">
              {testedThisDraft === null
                ? "This draft has not been through the test calls."
                : testedThisDraft.status === "completed"
                  ? `Test calls on this exact draft: ${testedThisDraft.passed} of ${
                      testedThisDraft.totalCases ?? testedThisDraft.passed + testedThisDraft.failed + testedThisDraft.errored
                    } passed${testedThisDraft.caseLimit !== null ? " (quick check only)" : ""}.`
                  : "The test calls on this draft did not finish."}
            </p>
          )}

          <Field label="Note for this version" hint="Optional. Say what changed and why; it appears in the history.">
            <Input
              name="note"
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.currentTarget.value)}
              placeholder="Tightened the identity rule after the eval run"
            />
          </Field>

          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              name="confirm"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.currentTarget.checked)}
              className="mt-0.5"
            />
            <span>
              I understand this changes what the agent says on live calls. A change to the prompt should be
              run through the eval harness first.
            </span>
          </label>

          {state?.error && (
            <Notice tone="error">
              {state.error}
              {state.details && state.details.length > 0 && (
                <ul className="list-disc pl-5 mt-1">
                  {state.details.map((detail) => (
                    <li key={detail}>{detail}</li>
                  ))}
                </ul>
              )}
            </Notice>
          )}
          {state?.info && <Notice tone="info">{state.info}</Notice>}

          <div>
            <Button type="submit" disabled={!canPublish}>
              {isPending ? "Publishing…" : "Publish new version"}
            </Button>
          </div>
        </section>
      )}
    </form>
  );
}

export function AgentKeyForm({ agentId, suggestion }: { agentId: string; suggestion: string }) {
  const [state, formAction, isPending] = useActionState<KeyState, FormData>(setAgentKeyAction, null);

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="agentId" value={agentId} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <Field
            label="Key"
            hint="Letters, digits, underscores and hyphens. It cannot be changed once a definition is published."
          >
            <Input name="key" required defaultValue={suggestion} pattern="[A-Za-z0-9_\-]{1,64}" />
          </Field>
        </div>
        <Button type="submit" disabled={isPending}>
          {isPending ? "Saving…" : "Save key"}
        </Button>
      </div>
      {state?.error && <Notice tone="error">{state.error}</Notice>}
    </form>
  );
}
