import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { agentDefinitionSchema, canonicalJson, definitionHash } from "../lib/agentDefinitions.js";
import { sampleDefinition } from "./agentDefinitionFixture.js";

describe("canonicalJson", () => {
  it("hashes to the same value as the voice agent's canonical_json()", () => {
    // The agent repository pins this exact fixture and hash in
    // livekit_agent/tests/test_agent_definition.py. If one side changes how it
    // serializes, the two stop agreeing on what a definition's hash is.
    const value = { b: 1.5, a: 'é — "q"\n', n: 15.0, list: [1, 2.0, 0.4], nested: { z: null, y: true } };
    const text = canonicalJson(value);
    expect(text).toBe('{"a":"é — \\"q\\"\\n","b":1.5,"list":[1,2,0.4],"n":15,"nested":{"y":true,"z":null}}');
    expect(createHash("sha256").update(text, "utf8").digest("hex")).toBe(
      "fd0844c306343f51c5543243c7c1fb3359edff353404c50bd6f5f1f5d62f32e5",
    );
  });

  it("does not depend on key order", () => {
    expect(definitionHash({ a: 1, b: { c: 2, d: 3 } })).toBe(definitionHash({ b: { d: 3, c: 2 }, a: 1 }));
    expect(definitionHash({ a: [1, 2] })).not.toBe(definitionHash({ a: [2, 1] }));
  });
});

describe("agentDefinitionSchema", () => {
  it("accepts a definition with only the required fields, and stores it as sent", () => {
    const parsed = agentDefinitionSchema.parse(sampleDefinition());
    expect(parsed).toEqual(sampleDefinition());
  });

  it("accepts an inbound lookup agent with the live dashboard", () => {
    const inbound = sampleDefinition({
      key: "vetic_inbound",
      direction: "inbound",
      customer_context: "lookup",
      ops_dashboard: true,
      tools: ["end_call", "lookup_customer", "report_dashboard_state", "search_knowledge_base", "use_caller_id"],
      turn_taking: { endpointing_max_delay: 2.5 },
    });
    expect(agentDefinitionSchema.safeParse(inbound).success).toBe(true);
  });

  it("accepts the live dashboard without the reporting tool: the agent works the phase out itself", () => {
    const tracked = sampleDefinition({ ops_dashboard: true, tools: ["book_appointment", "end_call"] });
    expect(agentDefinitionSchema.safeParse(tracked).success).toBe(true);
  });

  it("accepts an agent that books appointments through the booking tool", () => {
    const booking = sampleDefinition({ tools: ["book_appointment", "end_call"] });
    expect(agentDefinitionSchema.safeParse(booking).success).toBe(true);
  });

  it.each([
    ["an unknown field", { voice: "priya" }],
    ["an unknown nested field", { stt: { prompt: "x", accent: "en" } }],
    ["an unknown tool", { tools: ["end_call", "fly_to_moon"] }],
    ["no end_call", { tools: ["search_knowledge_base"] }],
    ["a repeated tool", { tools: ["end_call", "end_call"] }],
    ["lookup tools without lookup mode", { tools: ["end_call", "lookup_customer"] }],
    ["lookup mode without lookup tools", { customer_context: "lookup" }],
    ["the dashboard tool without ops_dashboard", { tools: ["end_call", "report_dashboard_state"] }],
    ["an empty prompt", { prompt: { base_rules: "  ", call_flow: "x" } }],
    ["an unknown assembler", { prompt: { base_rules: "x", call_flow: "y", assembler: "nope" } }],
    ["a bad direction", { direction: "sideways" }],
    ["a key with spaces", { key: "has spaces" }],
    ["a future schema version", { schema_version: 2 }],
    [
      "an out-of-range threshold",
      { turn_taking: { endpointing_max_delay: 2, turn_detector_unlikely_threshold: { en: 4 } } },
    ],
  ])("rejects %s", (_label, overrides) => {
    expect(agentDefinitionSchema.safeParse(sampleDefinition(overrides)).success).toBe(false);
  });
});
