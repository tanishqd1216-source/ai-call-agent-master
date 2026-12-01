// A small but valid agent definition, shared by the definition tests.
export function sampleDefinition(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    key: "vetic_outbound",
    name: "Vetic outbound service recovery",
    direction: "outbound",
    prompt: { base_rules: "You are Aarya.", call_flow: "1. Greet.\n2. Help." },
    greeting: { anonymous: "Hello, this is Aarya.", named: "Hello {name}, this is Aarya." },
    goodbye: {
      normal: "Goodbye.",
      normal_named: "Goodbye, {name}.",
      silence: "I could not hear you. Goodbye.",
      silence_named: "I could not hear you, {name}. Goodbye.",
    },
    stt: { prompt: "yes, no" },
    turn_taking: { endpointing_max_delay: 1.5, turn_detector_unlikely_threshold: { en: 0.4 } },
    tools: ["end_call", "search_knowledge_base"],
    ...overrides,
  };
}
