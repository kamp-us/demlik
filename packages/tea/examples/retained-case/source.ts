import {
  type AgentTurn,
  type DefinedAgentMsg,
  isAgentTurn,
  tool,
} from "@demlik/tea/agent";
import { z } from "zod";

export type Evidence = { readonly snippet: string };
export type CaseRecord = { readonly version: 1; readonly msg: Msg };

export const runIdSchema = z.string().min(1).max(120);
export const evidenceSchema = z.object({ snippet: z.string() }).strict();
const searchArgsSchema = z.object({ turn: z.number().int().positive() });

/** The one service the search tool reads off the run's ctx. */
export interface SearchPort {
  readonly search: (turn: number) => Promise<unknown>;
}

/** Look one source up by its number. A lookup that fails settles `search_err`. */
export const search = tool(
  "search",
  {
    description: "Look up the evidence for one source, by its number",
    input: searchArgsSchema,
    ok: evidenceSchema,
    err: ["lookup_failed"],
  },
  async ({ turn }, ctx: SearchPort, { ok, fail }) => {
    try {
      return ok(evidenceSchema.parse(await ctx.search(turn)));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return fail({ _tag: "lookup_failed", message });
    }
  },
);

export type Msg = DefinedAgentMsg<typeof search>;

const at = z.number().finite().nonnegative();
const id = z.string().min(1);
const purpose = z.literal("act");
const compact = z.literal("$compact");
const turn = z.custom<AgentTurn>(isAgentTurn);
// A Cmd's `id` names the call it starts, and the settle Msg carries the Cmd back.
// A schema that drops it leaves a replayed settle with no call to answer, and the
// run drops it, so every Cmd below keeps its `id`.
const brainCmd = z.object({
  _tag: z.literal("resilient_run"),
  key: purpose,
  id,
  // An older record also carries `model`, always null; the schema drops it.
  input: z.object({ purpose, payload: z.json() }),
});

const malformedResult = z.object({
  _tag: z.literal("malformed_result"),
  issues: z.array(z.object({ path: z.string(), message: z.string() })),
});
const searchCmd = z.object({
  _tag: z.literal("search"),
  callId: id,
  id,
  args: searchArgsSchema,
});

const msgSchema: z.ZodType<Msg> = z.discriminatedUnion("_tag", [
  z.object({ _tag: z.literal("agent_start"), runId: runIdSchema, at }),
  z.object({ _tag: z.literal("agent_boot"), at }),
  z.object({ _tag: z.literal("agent_cancel"), at }),
  z.object({
    _tag: z.literal("search_ok"),
    cmd: searchCmd,
    value: evidenceSchema,
    at,
  }),
  z.object({
    _tag: z.literal("search_err"),
    cmd: searchCmd,
    error: z.union([
      z.object({ _tag: z.literal("lookup_failed"), message: z.string() }),
      z.object({ _tag: z.literal("thrown") }).catchall(z.unknown()),
      malformedResult,
    ]),
    at,
  }),
  z.object({
    _tag: z.literal("resilient_run_ok"),
    cmd: brainCmd,
    value: z.object({ key: purpose, purpose, output: turn }),
    at,
  }),
  z.object({
    _tag: z.literal("resilient_run_err"),
    cmd: brainCmd,
    error: z.union([
      z.object({
        _tag: z.enum(["port_rejected", "deadline_exceeded"]),
        cause: z.json().optional(),
      }),
      malformedResult,
    ]),
    at,
  }),
  z.object({
    _tag: z.literal("compact_ok"),
    key: compact,
    id,
    result: z.object({
      key: compact,
      purpose: compact,
      output: z.object({ summary: z.string() }),
    }),
    at,
  }),
  z.object({
    _tag: z.literal("compact_err"),
    key: compact,
    id,
    error: z.object({
      key: compact,
      purpose: compact,
      reason: z.string(),
      error: z.json(),
    }),
    at,
  }),
  z.object({ _tag: z.literal("deadline_exceeded"), id, atMs: at }),
]);

const recordSchema = z
  .object({ version: z.literal(1), msg: msgSchema })
  .strict();

function parseRecord(raw: unknown): CaseRecord {
  z.json().parse(raw);
  return recordSchema.parse(raw);
}

export function encodeRecord(record: CaseRecord): string {
  return JSON.stringify(parseRecord(record));
}

export function decodeRecord(text: string): CaseRecord {
  return parseRecord(JSON.parse(text));
}
