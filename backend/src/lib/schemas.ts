import { z } from "zod";
import { API_KEY_SCOPES, DEFAULT_API_KEY_SCOPES } from "./apiKeys.js";

// Payload fields that map directly onto Call scalar columns. Sent by
// call_started/phase_change/call_ended events from event_reporter.py as
// whichever subset is known at that point in the call.
export const callFieldsSchema = z
  .object({
    phase: z.string().optional(),
    category: z.string().optional(),
    resolution: z.string().optional(),
    owner: z.string().optional(),
    pet: z.string().optional(),
    service: z.string().optional(),
    clinic: z.string().optional(),
    city: z.string().optional(),
  })
  .partial();

export const turnPayloadSchema = z.object({
  turn: z.number().int().nonnegative(),
  speechId: z.string().optional(),
  eouDelaySeconds: z.number().optional(),
  transcriptionDelaySeconds: z.number().optional(),
  llmTtftSeconds: z.number().optional(),
  ttsTtfbSeconds: z.number().optional(),
  responseLatencySeconds: z.number().optional(),
  inputTokens: z.number().int().optional(),
  outputTokens: z.number().int().optional(),
});

export const eventIngestionSchema = z.object({
  callId: z.string().min(1),
  direction: z.enum(["inbound", "outbound"]),
  eventType: z.enum([
    "call_started",
    "turn",
    "phase_change",
    "call_ended",
    "error",
    "transcript",
    "commitment",
  ]),
  timestamp: z.string().datetime().optional(),
  payload: z.record(z.string(), z.unknown()).optional().default({}),
});

export type EventIngestionInput = z.infer<typeof eventIngestionSchema>;

// A promise the agent made on the call, sent as a "commitment" event when it
// is made and again in the call_ended payload's `commitments` list.
export const COMMITMENT_KINDS = ["appointment", "callback", "follow_up"] as const;
export const COMMITMENT_STATUSES = ["open", "done", "cancelled"] as const;

export const commitmentPayloadSchema = z.object({
  // The agent's name for the promise within its call; sending the same key
  // again updates the promise.
  key: z.string().trim().min(1).max(200),
  kind: z.enum(COMMITMENT_KINDS),
  what: z.string().trim().min(1).max(500),
  assignee: z.string().trim().max(100).nullish(),
  // The moment it is due, with its offset: the agent knows the customer's
  // time zone and the dashboard does not. Absent when no time was promised.
  dueAt: z.string().datetime({ offset: true }).nullish(),
  dueText: z.string().trim().max(200).nullish(),
  said: z.string().trim().max(1000).nullish(),
  source: z.enum(["tool", "speech"]),
});

export type CommitmentPayload = z.infer<typeof commitmentPayloadSchema>;

// What a person can do to a promise from the dashboard.
export const updateCommitmentSchema = z.object({
  status: z.enum(COMMITMENT_STATUSES),
  note: z.string().trim().max(500).optional(),
});

// Sign-in looks the address up; it does not need to be a deliverable email.
// The platform admin's is "admin@meridian", which has no top-level domain.
export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .min(3)
    .max(254)
    .regex(/^[^\s@]+@[^\s@]+$/)
    .transform((v) => v.toLowerCase()),
  password: z.string().min(1),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const createIntegrationSchema = z.object({
  name: z.string().min(1),
  kind: z.enum(["crm", "mcp"]),
  provider: z.string().min(1),
  serverUrl: z.string().url(),
  transport: z.enum(["streamable_http", "sse"]).optional().default("streamable_http"),
  authToken: z.string().min(1).optional(),
  allowedTools: z.array(z.string()).optional().default([]),
  enabled: z.boolean().optional().default(true),
});

export type CreateIntegrationInput = z.infer<typeof createIntegrationSchema>;

// Not createIntegrationSchema.partial() — that schema's `.default(...)` calls
// still fire for omitted fields even under `.partial()`, which would reset
// e.g. allowedTools to [] on every PATCH that doesn't mention it.
export const updateIntegrationSchema = z.object({
  name: z.string().min(1).optional(),
  kind: z.enum(["crm", "mcp"]).optional(),
  provider: z.string().min(1).optional(),
  serverUrl: z.string().url().optional(),
  transport: z.enum(["streamable_http", "sse"]).optional(),
  authToken: z.string().min(1).optional(),
  allowedTools: z.array(z.string()).optional(),
  enabled: z.boolean().optional(),
});

export type UpdateIntegrationInput = z.infer<typeof updateIntegrationSchema>;

export const createApiKeySchema = z.object({
  name: z.string().min(1).max(100),
  scopes: z
    .array(z.enum(API_KEY_SCOPES))
    .min(1)
    .optional()
    .default(DEFAULT_API_KEY_SCOPES),
});

export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;

// One spoken line, sent by the agent as it happens. `seq` orders the lines
// within a call; resending the same seq replaces the line.
export const transcriptPayloadSchema = z.object({
  seq: z.number().int().min(0).max(100_000),
  role: z.enum(["user", "assistant"]),
  text: z.string().min(1).max(10_000),
});
