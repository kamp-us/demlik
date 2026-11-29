import { Sub, defineMachine } from "@demlik/tea";

declare const machine: ReturnType<typeof defineMachine>;
declare const state: unknown;
declare const msg: unknown;

export const old = machine.apply(state, msg);
export const next = machine.apply(state, msg);
export const sub1 = Sub.interval(1, () => undefined);
export const sub2 = Sub.timeout(1, () => undefined);
