// The agent definition: the JSON document the voice agent runs a call from.
//
// The format is owned by the voice agent repository
// (livekit_agent/agent_definition.py). The types, defaults and tool list here
// mirror it so the Agent Studio can show and edit a definition. If a field is
// added there, add it here too, or the Studio will drop it on the next publish.

export type AgentDirection = "inbound" | "outbound";
export type CustomerContextMode = "preloaded" | "lookup";
export type PromptAssembler = "sections" | "vetic_service_recovery";

// As stored: everything the runtime has a default for may be absent.
export type AgentDefinition = {
  schema_version?: 1;
  key: string;
  name: string;
  direction: AgentDirection;
  customer_context?: CustomerContextMode;
  ops_dashboard?: boolean;
  prompt: {
    base_rules: string;
    call_flow: string;
    assembler?: PromptAssembler;
    identified_caller_note?: string;
  };
  greeting: { anonymous: string; named?: string };
  goodbye: { normal: string; normal_named: string; silence: string; silence_named: string };
  stt: { prompt: string; model?: string; language?: string };
  tts?: { speaker?: string; model?: string; language?: string; sample_rate?: number; codec?: string };
  turn_taking: {
    endpointing_max_delay: number;
    turn_detector_unlikely_threshold?: Record<string, number> | null;
    interruption_min_duration?: number;
    interruption_min_words?: number;
    preemptive_tts?: boolean;
  };
  silence?: { timeout_seconds?: number; max_nudges?: number; nudge?: string };
  tools: string[];
  llm_model?: string;
  knowledge_collection?: string;
};

// With every default filled in. This is the form the Studio edits and
// publishes, and the form the agent's own sync tool publishes.
export type FullAgentDefinition = {
  schema_version: 1;
  key: string;
  name: string;
  direction: AgentDirection;
  customer_context: CustomerContextMode;
  ops_dashboard: boolean;
  prompt: {
    base_rules: string;
    call_flow: string;
    assembler: PromptAssembler;
    identified_caller_note: string;
  };
  greeting: { anonymous: string; named: string };
  goodbye: { normal: string; normal_named: string; silence: string; silence_named: string };
  stt: { prompt: string; model: string; language: string };
  tts: { speaker: string; model: string; language: string; sample_rate: number; codec: string };
  turn_taking: {
    endpointing_max_delay: number;
    turn_detector_unlikely_threshold: Record<string, number> | null;
    interruption_min_duration: number;
    interruption_min_words: number;
    preemptive_tts: boolean;
  };
  silence: { timeout_seconds: number; max_nudges: number; nudge: string };
  tools: string[];
  llm_model: string;
  knowledge_collection: string;
};

export function withDefaults(d: AgentDefinition): FullAgentDefinition {
  const threshold = d.turn_taking.turn_detector_unlikely_threshold;
  return {
    schema_version: 1,
    key: d.key,
    name: d.name,
    direction: d.direction,
    customer_context: d.customer_context ?? "preloaded",
    ops_dashboard: d.ops_dashboard ?? false,
    prompt: {
      base_rules: d.prompt.base_rules,
      call_flow: d.prompt.call_flow,
      assembler: d.prompt.assembler ?? "sections",
      identified_caller_note: d.prompt.identified_caller_note ?? "",
    },
    greeting: { anonymous: d.greeting.anonymous, named: d.greeting.named ?? "" },
    goodbye: { ...d.goodbye },
    stt: {
      prompt: d.stt.prompt,
      model: d.stt.model ?? "saaras:v3",
      language: d.stt.language ?? "en-IN",
    },
    tts: {
      speaker: d.tts?.speaker ?? "priya",
      model: d.tts?.model ?? "bulbul:v3",
      language: d.tts?.language ?? "en-IN",
      sample_rate: d.tts?.sample_rate ?? 22050,
      codec: d.tts?.codec ?? "linear16",
    },
    turn_taking: {
      endpointing_max_delay: d.turn_taking.endpointing_max_delay,
      turn_detector_unlikely_threshold:
        threshold && Object.keys(threshold).length > 0 ? { ...threshold } : null,
      interruption_min_duration: d.turn_taking.interruption_min_duration ?? 0.5,
      interruption_min_words: d.turn_taking.interruption_min_words ?? 0,
      preemptive_tts: d.turn_taking.preemptive_tts ?? true,
    },
    silence: {
      timeout_seconds: d.silence?.timeout_seconds ?? 15,
      max_nudges: d.silence?.max_nudges ?? 2,
      nudge: d.silence?.nudge ?? "Hello? Are you still there?",
    },
    tools: [...d.tools],
    llm_model: d.llm_model ?? "gpt-4o-mini",
    knowledge_collection: d.knowledge_collection ?? "vetic_knowledge",
  };
}

export type AgentToolInfo = { name: string; label: string; description: string; required?: boolean };

export const AGENT_TOOLS: AgentToolInfo[] = [
  {
    name: "end_call",
    label: "End the call",
    description: "Says the goodbye line and hangs up. Every agent needs it.",
    required: true,
  },
  {
    name: "search_knowledge_base",
    label: "Search the knowledge base",
    description: "Looks up policies, pricing and services before the agent says it does not know.",
  },
  {
    name: "book_appointment",
    label: "Book an appointment",
    description:
      "Books one specific time on one day. Refuses a window such as “between 6 and 9 PM”, and keeps the call open until the booking is finished.",
  },
  {
    name: "lookup_customer",
    label: "Look up the caller by mobile number",
    description: "Finds the caller's record from the number they say. Needs “looked up during the call”.",
  },
  {
    name: "use_caller_id",
    label: "Look up the caller by caller ID",
    description: "Uses the number the call is coming from. Needs “looked up during the call”.",
  },
  {
    name: "report_dashboard_state",
    label: "Report the call's phase",
    description: "Older way: the model reports each phase itself, which adds a model request and slows replies. The live operations dashboard now tracks the phase without it. Needs “live operations dashboard”.",
  },
];

// Agents whose definition is built into the voice agent's code. Before one of
// these has a published version, the real prompt exists only there, so the
// Studio must not offer to start it from a blank template.
export const BUILT_IN_AGENT_KEYS: readonly string[] = [
  "vetic_inbound",
  "vetic_outbound",
  "vetic_sales",
  "vetic_collections",
  "vetic_onboarding",
  "vetic_hr",
];

// A starting point for an agent that has no definition anywhere yet.
export function templateDefinition(key: string, name: string): FullAgentDefinition {
  return withDefaults({
    key,
    name,
    direction: "inbound",
    prompt: {
      base_rules:
        "You are an AI voice agent for <company>.\n\n" +
        "HARD RULES:\n" +
        "- English only. Do not use markdown, symbols or emojis.\n" +
        "- Never invent facts, policies or solutions. If unsure, say a colleague will follow up.\n",
      call_flow:
        "CALL FLOW — one question at a time.\n\n" +
        "1. Greet the caller and ask how you can help.\n" +
        "2. Listen, and ask one clarifying question if needed.\n" +
        "3. Offer the resolution.\n" +
        "4. When the caller needs nothing more, call the end_call tool. Do not say goodbye yourself.\n",
    },
    greeting: { anonymous: "Hello, thank you for calling. How can I help you today?" },
    goodbye: {
      normal: "Thank you for calling. Goodbye.",
      normal_named: "Thank you for calling, {name}. Goodbye.",
      silence: "I'm sorry, I did not hear anything from you. Please feel free to call us back. Goodbye.",
      silence_named:
        "I'm sorry, I did not hear anything from you, {name}. Please feel free to call us back. Goodbye.",
    },
    stt: { prompt: "yes, no, okay, sorry" },
    turn_taking: { endpointing_max_delay: 2.5 },
    tools: ["end_call", "search_knowledge_base"],
  });
}

// Sorted keys, no whitespace: the same canonical form the backend and the
// voice agent hash. Used here only to tell whether two definitions are equal.
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .filter((k) => record[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`)
    .join(",")}}`;
}

export function sameDefinition(a: AgentDefinition, b: AgentDefinition): boolean {
  return canonicalJson(withDefaults(a)) === canonicalJson(withDefaults(b));
}

// ── Form <-> definition ───────────────────────────────────────────────────────

// A definition as the Studio form holds it: one entry per editable field,
// keyed by the form field name. Numbers are kept as the text typed.
export type StudioValues = {
  name: string;
  direction: string;
  customer_context: string;
  ops_dashboard: boolean;
  tools: string[];
  base_rules: string;
  call_flow: string;
  assembler: string;
  identified_caller_note: string;
  greeting_anonymous: string;
  greeting_named: string;
  goodbye_normal: string;
  goodbye_normal_named: string;
  goodbye_silence: string;
  goodbye_silence_named: string;
  silence_nudge: string;
  silence_timeout_seconds: string;
  silence_max_nudges: string;
  stt_prompt: string;
  stt_model: string;
  stt_language: string;
  tts_speaker: string;
  tts_model: string;
  tts_language: string;
  tts_sample_rate: string;
  tts_codec: string;
  llm_model: string;
  knowledge_collection: string;
  endpointing_max_delay: string;
  threshold_en: string;
  interruption_min_duration: string;
  interruption_min_words: string;
  preemptive_tts: boolean;
};

export type StudioField = keyof StudioValues;

const NUMBER_FIELDS: readonly StudioField[] = [
  "silence_timeout_seconds",
  "silence_max_nudges",
  "tts_sample_rate",
  "endpointing_max_delay",
  "threshold_en",
  "interruption_min_duration",
  "interruption_min_words",
];

export function studioValues(d: FullAgentDefinition): StudioValues {
  const thresholdEn = d.turn_taking.turn_detector_unlikely_threshold?.en;
  return {
    name: d.name,
    direction: d.direction,
    customer_context: d.customer_context,
    ops_dashboard: d.ops_dashboard,
    tools: [...d.tools].sort(),
    base_rules: d.prompt.base_rules,
    call_flow: d.prompt.call_flow,
    assembler: d.prompt.assembler,
    identified_caller_note: d.prompt.identified_caller_note,
    greeting_anonymous: d.greeting.anonymous,
    greeting_named: d.greeting.named,
    goodbye_normal: d.goodbye.normal,
    goodbye_normal_named: d.goodbye.normal_named,
    goodbye_silence: d.goodbye.silence,
    goodbye_silence_named: d.goodbye.silence_named,
    silence_nudge: d.silence.nudge,
    silence_timeout_seconds: String(d.silence.timeout_seconds),
    silence_max_nudges: String(d.silence.max_nudges),
    stt_prompt: d.stt.prompt,
    stt_model: d.stt.model,
    stt_language: d.stt.language,
    tts_speaker: d.tts.speaker,
    tts_model: d.tts.model,
    tts_language: d.tts.language,
    tts_sample_rate: String(d.tts.sample_rate),
    tts_codec: d.tts.codec,
    llm_model: d.llm_model,
    knowledge_collection: d.knowledge_collection,
    endpointing_max_delay: String(d.turn_taking.endpointing_max_delay),
    threshold_en: thresholdEn === undefined ? "" : String(thresholdEn),
    interruption_min_duration: String(d.turn_taking.interruption_min_duration),
    interruption_min_words: String(d.turn_taking.interruption_min_words),
    preemptive_tts: d.turn_taking.preemptive_tts,
  };
}

// Whether one field holds the same thing in two sets of values. "1.5" and
// "1.50" are the same number, and the order tools are ticked in is irrelevant.
export function sameStudioValue(field: StudioField, a: StudioValues, b: StudioValues): boolean {
  const left = a[field];
  const right = b[field];
  if (Array.isArray(left) && Array.isArray(right)) {
    return [...left].sort().join("\u0000") === [...right].sort().join("\u0000");
  }
  if (NUMBER_FIELDS.includes(field) && typeof left === "string" && typeof right === "string") {
    const l = left.trim();
    const r = right.trim();
    if (l === "" || r === "") return l === r;
    return Number(l) === Number(r) || l === r;
  }
  return left === right;
}

// A browser submits a textarea's line breaks as CRLF. The prompts are stored
// with LF, and the model sees every byte, so put them back.
function text(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").replace(/\r\n?/g, "\n");
}

function line(formData: FormData, name: string): string {
  return text(formData, name).trim();
}

function numberField(formData: FormData, name: string): number {
  const raw = line(formData, name);
  return raw === "" ? Number.NaN : Number(raw);
}

export type ParsedForm =
  | { ok: true; definition: FullAgentDefinition }
  | { ok: false; errors: string[] };

// Builds the definition a submitted Studio form describes. Field names match
// components/erp/AgentDefinitionForm.tsx. The backend validates the result
// again; the checks here are the ones worth explaining in plain words.
export function definitionFromForm(formData: FormData, key: string): ParsedForm {
  const errors: string[] = [];

  const numbers = {
    endpointing_max_delay: numberField(formData, "endpointing_max_delay"),
    interruption_min_duration: numberField(formData, "interruption_min_duration"),
    interruption_min_words: numberField(formData, "interruption_min_words"),
    silence_timeout_seconds: numberField(formData, "silence_timeout_seconds"),
    silence_max_nudges: numberField(formData, "silence_max_nudges"),
    tts_sample_rate: numberField(formData, "tts_sample_rate"),
  };
  const numberLabels: Record<keyof typeof numbers, string> = {
    endpointing_max_delay: "Longest wait after the caller stops",
    interruption_min_duration: "Shortest interruption",
    interruption_min_words: "Words needed to interrupt",
    silence_timeout_seconds: "Silence before a nudge",
    silence_max_nudges: "Nudges before hanging up",
    tts_sample_rate: "Sample rate",
  };
  for (const name of Object.keys(numbers) as (keyof typeof numbers)[]) {
    if (!Number.isFinite(numbers[name])) errors.push(`${numberLabels[name]} must be a number.`);
  }

  // The threshold is edited for English only; other languages are carried over.
  let threshold: Record<string, number> = {};
  try {
    const carried = JSON.parse(String(formData.get("threshold_other") ?? "{}"));
    if (carried && typeof carried === "object" && !Array.isArray(carried)) {
      threshold = carried as Record<string, number>;
    }
  } catch {
    threshold = {};
  }
  delete threshold.en;
  const thresholdEn = line(formData, "threshold_en");
  if (thresholdEn !== "") {
    const value = Number(thresholdEn);
    if (!Number.isFinite(value) || value <= 0 || value >= 1) {
      errors.push("The turn detector threshold must be between 0 and 1, or empty.");
    } else {
      threshold.en = value;
    }
  }

  const tools = formData
    .getAll("tools")
    .map(String)
    .filter((name) => AGENT_TOOLS.some((t) => t.name === name));
  if (!tools.includes("end_call")) tools.push("end_call");
  tools.sort();

  const customerContext: CustomerContextMode =
    formData.get("customer_context") === "lookup" ? "lookup" : "preloaded";
  const opsDashboard = formData.get("ops_dashboard") === "on";
  const usesLookup = tools.includes("lookup_customer") || tools.includes("use_caller_id");

  if (customerContext === "lookup" && !usesLookup) {
    errors.push("An agent that looks the caller up during the call needs at least one of the two lookup tools.");
  }
  if (customerContext !== "lookup" && usesLookup) {
    errors.push("The lookup tools only work when the caller is looked up during the call.");
  }
  if (tools.includes("report_dashboard_state") && !opsDashboard) {
    errors.push("“Report the call's phase” needs the live operations dashboard switched on.");
  }

  const required: [string, string][] = [
    ["name", "Name"],
    ["base_rules", "Rules"],
    ["call_flow", "Call flow"],
    ["greeting_anonymous", "Greeting"],
    ["goodbye_normal", "Goodbye"],
    ["goodbye_normal_named", "Goodbye, with the caller's name"],
    ["goodbye_silence", "Goodbye after silence"],
    ["goodbye_silence_named", "Goodbye after silence, with the caller's name"],
    ["silence_nudge", "Nudge"],
    ["stt_model", "Transcription model"],
    ["stt_language", "Transcription language"],
    ["tts_speaker", "Voice"],
    ["tts_model", "Voice model"],
    ["tts_language", "Voice language"],
    ["tts_codec", "Audio format"],
    ["llm_model", "Language model"],
    ["knowledge_collection", "Knowledge base"],
  ];
  for (const [name, label] of required) {
    if (line(formData, name) === "") errors.push(`${label} cannot be empty.`);
  }

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    definition: {
      schema_version: 1,
      key,
      name: line(formData, "name"),
      direction: formData.get("direction") === "outbound" ? "outbound" : "inbound",
      customer_context: customerContext,
      ops_dashboard: opsDashboard,
      prompt: {
        base_rules: text(formData, "base_rules"),
        call_flow: text(formData, "call_flow"),
        assembler:
          formData.get("assembler") === "vetic_service_recovery" ? "vetic_service_recovery" : "sections",
        identified_caller_note: text(formData, "identified_caller_note"),
      },
      greeting: {
        anonymous: text(formData, "greeting_anonymous"),
        named: text(formData, "greeting_named"),
      },
      goodbye: {
        normal: text(formData, "goodbye_normal"),
        normal_named: text(formData, "goodbye_normal_named"),
        silence: text(formData, "goodbye_silence"),
        silence_named: text(formData, "goodbye_silence_named"),
      },
      stt: {
        prompt: text(formData, "stt_prompt"),
        model: line(formData, "stt_model"),
        language: line(formData, "stt_language"),
      },
      tts: {
        speaker: line(formData, "tts_speaker"),
        model: line(formData, "tts_model"),
        language: line(formData, "tts_language"),
        sample_rate: numbers.tts_sample_rate,
        codec: line(formData, "tts_codec"),
      },
      turn_taking: {
        endpointing_max_delay: numbers.endpointing_max_delay,
        turn_detector_unlikely_threshold: Object.keys(threshold).length > 0 ? threshold : null,
        interruption_min_duration: numbers.interruption_min_duration,
        interruption_min_words: numbers.interruption_min_words,
        preemptive_tts: formData.get("preemptive_tts") === "on",
      },
      silence: {
        timeout_seconds: numbers.silence_timeout_seconds,
        max_nudges: numbers.silence_max_nudges,
        nudge: text(formData, "silence_nudge"),
      },
      tools,
      llm_model: line(formData, "llm_model"),
      knowledge_collection: line(formData, "knowledge_collection"),
    },
  };
}
