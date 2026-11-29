import { Outcome } from "@demlik/tea";

export type R = Outcome<number, { _tag: "e" }>;
export const ok = Outcome.ok(1);
export const bad = Outcome.err({ _tag: "e" as const });
export const raw = Outcome;
