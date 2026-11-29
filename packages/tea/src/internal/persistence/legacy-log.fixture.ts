/**
 * The machine whose log `durable-log/fixtures/written-by-0.39/` holds, byte for byte as `@demlik/tea` 0.39.0 wrote it:
 * checkpoints inside the log's own frames, one checkpoint on the sibling stream, two owed deliveries.
 * `legacy-log.test.ts` reads it with today's code. The directory is read-only: a test copies it first.
 */
import { z } from "zod";
import { Cmd, defineMachine, deliveryIdOf, owed } from "../../index";

const ping = Cmd.define("ping", {
  input: z.object({}),
  ok: z.string(),
  err: [],
});
const hold = Cmd.define("hold", {
  input: z.object({ key: z.string() }),
  ok: z.string(),
  err: [],
});
const pingCmd = z.object({ _tag: z.literal(ping.cmdType) });
const holdCmd = z.object({ _tag: z.literal(hold.cmdType), key: z.string() });
const malformed = z.object({ _tag: z.literal("malformed_result") });
export const legacyOptions = {
  state: z.object({ count: z.number(), done: z.number() }),
  message: z.discriminatedUnion("_tag", [
    z.object({ _tag: z.literal("tick") }),
    z.object({
      _tag: z.literal(ping.okType),
      cmd: pingCmd,
      value: z.string(),
      at: z.number(),
    }),
    z.object({
      _tag: z.literal(ping.errType),
      cmd: pingCmd,
      error: malformed,
      at: z.number(),
    }),
    z.object({
      _tag: z.literal(hold.okType),
      cmd: holdCmd,
      value: z.string(),
      at: z.number(),
    }),
    z.object({
      _tag: z.literal(hold.errType),
      cmd: holdCmd,
      error: malformed,
      at: z.number(),
    }),
  ]),
  command: z.union([pingCmd, holdCmd]),
  snapshotEvery: 20,
};
export type LegacyState = z.infer<typeof legacyOptions.state>;
export type LegacyMsg = z.infer<typeof legacyOptions.message>;
export type LegacyCmd = z.infer<typeof legacyOptions.command>;

/** `tick` owes a `ping` answered at once; every 25th tick also owes a `hold` that stays owed. */
export const legacyMachine = () =>
  defineMachine({
    types: {
      model: {} as LegacyState,
      msg: {} as { readonly _tag: "tick" },
    },
    cmds: [ping, hold],
    init: (loaded) => [loaded ?? { count: 0, done: 0 }, []],
    update: {
      tick: (s) => {
        const count = s.count + 1;
        return [
          { ...s, count },
          count % 25 === 0
            ? [ping({}), hold({ key: `h${count}` })]
            : [ping({})],
        ];
      },
      ping_ok: (s) => [{ ...s, done: s.done + 1 }, []],
      ping_err: (s) => [s, []],
      hold_ok: (s) => [{ ...s, done: s.done + 1 }, []],
      hold_err: (s) => [s, []],
    },
  });

/** The handlers: `ping` answers at once, `hold` is owed until an answer arrives. */
export const legacyHandlers = (handed: number[] = []) => ({
  ping: async (_cmd: unknown, { ok }: { ok: (value: string) => unknown }) =>
    ok("ok"),
  hold: async (_cmd: unknown, ctx: unknown) => {
    handed.push(deliveryIdOf(ctx as never) as number);
    return owed();
  },
});
