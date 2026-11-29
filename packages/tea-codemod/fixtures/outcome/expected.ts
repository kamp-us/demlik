import { Outcome, Cmd } from "@demlik/tea";

export type R = Cmd.Outcome<number, { _tag: "e" }>;
export const ok = Cmd.ok(1);
export const bad = Cmd.err({ _tag: "e" as const });
export const raw = Outcome;
