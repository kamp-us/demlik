import { applyCell, foldMsgs, acceptsOf, describeMachine, formOf, replay } from "@demlik/tea";
import { foldEvents } from "@demlik/tea/pbt";
import { step } from "@demlik/tea/testing";

declare const machine: { update: object };
declare const other: { update: object };
declare const deps: { machine: { update: object } };
declare const state: unknown;
declare const msg: unknown;
declare const ctx: unknown;
declare function load(): Promise<{ update: object }>;

export const plain = applyCell(machine, state, msg);
export const member = applyCell(deps.machine, state, msg);
export const cast = applyCell(other as never, state, msg);
export const generic = applyCell<number, { _tag: "a" }, never>(machine, 1, { _tag: "a" });
export const nested = foldMsgs(machine, applyCell(machine, state, msg)[0], [msg]);
export async function awaited() {
  return applyCell(await load(), state, msg);
}
export const chosen = applyCell(ctx ? machine : other, state, msg);
export const accepts = acceptsOf(machine, "idle");
export const shape = [describeMachine(machine), formOf(machine)];
export const trace = foldEvents(machine, ctx, null, [msg]);
export const traceFrom = foldEvents(machine, { id: 1 }, load(), [msg, msg]);
export const stepped = step(machine, state, msg, ctx);
export const replayed = replay(machine, { msgs: [], ctx });
export const bare = applyCell({ update: {} }, state, msg);
export const asValue = [1].map(applyCell);
