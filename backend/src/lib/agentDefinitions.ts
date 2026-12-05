import { createHash } from "node:crypto";
import { z } from "zod";

// The JSON document the voice agent runtime runs a call from. This mirrors
// AgentDefinition in the agent repository (livekit_agent/agent_definition.py),
// which is the authority on what the fields mean. The check here keeps
// malformed documents out of the database; the runtime validates again and
// falls back to its built-in definition if it cannot use what it is given.
//
// Fields the runtime has defaults for stay optional and are stored as sent.

export const AGENT_TOOLS = [
  "book_appointment",
  "end_call",
  "lookup_customer",
  "report_dashboard_state",
  "search_knowledge_base",
  "use_caller_id",
] as const;

const LOOKUP_TOOLS: readonly string[] = ["lookup_customer", "use_caller_id"];

const text = z.string().refine((v) => v.trim().length > 0, "must not be empty");
const spoken = text.max(2_000);

export const agentDefinitionSchema = z
  .object({
    schema_version: z.literal(1).optional(),
    key: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/, "may only contain letters, digits, '_' and '-'"),
    name: text.max(200),
    direction: z.enum(["inbound", "outbound"]),
    customer_context: z.enum(["preloaded", "lookup"]).optional(),
    ops_dashboard: z.boolean().optional(),
    prompt: z
      .object({
        base_rules: text,
        call_flow: text,
        assembler: z.enum(["sections", "vetic_service_recovery"]).optional(),
        identified_caller_note: z.string().max(2_000).optional(),
      })
      .strict(),
    greeting: z.object({ anonymous: spoken, named: z.string().max(2_000).optional() }).strict(),
    goodbye: z
      .object({ normal: spoken, normal_named: spoken, silence: spoken, silence_named: spoken })
      .strict(),
    stt: z
      .object({ prompt: z.string().max(2_000), model: text.optional(), language: text.optional() })
      .strict(),
    tts: z
      .object({
        speaker: text.optional(),
        model: text.optional(),
        language: text.optional(),
        sample_rate: z.number().int().min(8_000).optional(),
        codec: text.optional(),
      })
      .strict()
      .optional(),
    turn_taking: z
      .object({
        endpointing_max_delay: z.number().min(0.1),
        turn_detector_unlikely_threshold: z
          .record(z.string().min(1), z.number().gt(0).lt(1))
          .nullable()
          .optional(),
        interruption_min_duration: z.number().min(0).optional(),
        interruption_min_words: z.number().int().min(0).optional(),
        preemptive_tts: z.boolean().optional(),
      })
      .strict(),
    silence: z
      .object({
        timeout_seconds: z.number().min(1).optional(),
        max_nudges: z.number().int().min(1).optional(),
        nudge: spoken.optional(),
      })
      .strict()
      .optional(),
    tools: z.array(z.enum(AGENT_TOOLS)).min(1),
    llm_model: text.optional(),
    knowledge_collection: text.optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    const fail = (message: string, path: string) => ctx.addIssue({ code: "custom", message, path: [path] });
    const mode = d.customer_context ?? "preloaded";
    const usesLookup = d.tools.some((t) => LOOKUP_TOOLS.includes(t));

    if (new Set(d.tools).size !== d.tools.length) fail("tools must not repeat", "tools");
    if (!d.tools.includes("end_call")) fail("tools must include end_call, or the agent cannot hang up", "tools");
    if (mode === "lookup" && !usesLookup) {
      fail("customer_context 'lookup' needs lookup_customer or use_caller_id in tools", "tools");
    }
    if (mode !== "lookup" && usesLookup) {
      fail("lookup_customer / use_caller_id need customer_context 'lookup'", "customer_context");
    }
    // The agent works the call's stage out in code when ops_dashboard is on; the
    // reporting tool, from before that, still needs it.
    if (d.tools.includes("report_dashboard_state") && !(d.ops_dashboard ?? false)) {
      fail("report_dashboard_state needs ops_dashboard", "ops_dashboard");
    }
  });

export type AgentDefinition = z.infer<typeof agentDefinitionSchema>;

export const publishDefinitionSchema = z.object({
  definition: agentDefinitionSchema,
  note: z.string().trim().max(500).optional(),
});

export const activateDefinitionSchema = z.object({
  version: z.number().int().positive(),
});

export const setAgentKeySchema = z.object({
  key: agentDefinitionSchema.shape.key.nullable(),
});

// Sorted keys, no whitespace. Whole numbers print without a fraction in
// JavaScript already, which is what the agent repository's canonical_json()
// does too, so both sides hash a definition to the same value.
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const members = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  return `{${members.join(",")}}`;
}

export function definitionHash(definition: unknown): string {
  return createHash("sha256").update(canonicalJson(definition), "utf8").digest("hex");
}
