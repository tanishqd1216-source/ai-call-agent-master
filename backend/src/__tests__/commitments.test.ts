import { describe, it, expect } from "vitest";
import { commitmentPayloadSchema, eventIngestionSchema, updateCommitmentSchema } from "../lib/schemas.js";

// What the agent sends for an appointment booked through its booking tool
// (commitments.py, Commitment.payload()).
const booked = {
  key: "appointment:clinic visit",
  kind: "appointment",
  what: "clinic visit",
  assignee: "clinic",
  dueAt: "2026-12-12T18:00+05:30",
  dueText: "6 PM tomorrow",
  said: "",
  source: "tool",
};

describe("commitmentPayloadSchema", () => {
  it("accepts a tool booking as the agent sends it", () => {
    const result = commitmentPayloadSchema.safeParse(booked);
    expect(result.success).toBe(true);
  });

  it("accepts a promise with no time", () => {
    const result = commitmentPayloadSchema.safeParse({
      key: "callback",
      kind: "callback",
      what: "Call the customer back",
      assignee: "agent",
      dueAt: null,
      dueText: "",
      said: "I will call you back after some time.",
      source: "speech",
    });
    expect(result.success).toBe(true);
  });

  it("rejects a due moment with no offset, which would be read in the server's time zone", () => {
    expect(commitmentPayloadSchema.safeParse({ ...booked, dueAt: "2026-12-12T18:00" }).success).toBe(false);
    expect(commitmentPayloadSchema.safeParse({ ...booked, dueAt: "tomorrow" }).success).toBe(false);
  });

  it("rejects an unknown kind, a missing key and a missing description", () => {
    expect(commitmentPayloadSchema.safeParse({ ...booked, kind: "refund" }).success).toBe(false);
    expect(commitmentPayloadSchema.safeParse({ ...booked, key: "" }).success).toBe(false);
    expect(commitmentPayloadSchema.safeParse({ ...booked, what: "  " }).success).toBe(false);
    expect(commitmentPayloadSchema.safeParse({ ...booked, source: "guess" }).success).toBe(false);
  });
});

describe("commitment events and updates", () => {
  it("is an event type the agent may send", () => {
    const result = eventIngestionSchema.safeParse({
      callId: "web-call-abc123",
      direction: "inbound",
      eventType: "commitment",
      payload: booked,
    });
    expect(result.success).toBe(true);
  });

  it("lets a person mark a promise done, not needed, or open again", () => {
    expect(updateCommitmentSchema.safeParse({ status: "done" }).success).toBe(true);
    expect(updateCommitmentSchema.safeParse({ status: "cancelled", note: "said twice" }).success).toBe(true);
    expect(updateCommitmentSchema.safeParse({ status: "open" }).success).toBe(true);
    expect(updateCommitmentSchema.safeParse({ status: "overdue" }).success).toBe(false);
    expect(updateCommitmentSchema.safeParse({}).success).toBe(false);
  });
});
