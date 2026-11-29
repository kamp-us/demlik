import { applyCell } from "@demlik/tea";
import { testMachine } from "@demlik/tea/testing";

declare const machine: { update: object };
declare const other: { update: object };
declare const deps: { machine: { update: object } };
declare const state: unknown;
declare const msg: unknown;
declare const ctx: unknown;
declare function load(): Promise<{ update: object }>;

export const plain = machine.apply(state, msg);
export const member = deps.machine.apply(state, msg);
export const cast = (other as never).apply(state, msg);
export const generic = machine.apply(1, { _tag: "a" });
export const nested = machine.fold(machine.apply(state, msg)[0], [msg]);
export async function awaited() {
  return (await load()).apply(state, msg);
}
export const chosen = (ctx ? machine : other).apply(state, msg);
export const accepts = machine.accepts({ _tag: "idle" });
export const shape = [machine.describe(), machine.describe().form];
export const trace = machine.trace([msg], { ctx, loaded: null });
export const traceFrom = machine.trace([msg, msg], { ctx: { id: 1 }, loaded: load() });
export const stepped = testMachine(machine, ctx).step(state, msg);
export const replayed = machine.replay({ msgs: [], ctx });
export const bare = applyCell({ update: {} }, state, msg);
export const asValue = [1].map(applyCell);
