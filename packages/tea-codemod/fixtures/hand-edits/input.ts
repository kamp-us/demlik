import * as pbt from "@demlik/tea/pbt";
import { Machine as EffectMachine, run } from "@demlik/tea/effect";
import { fromTimeout, applyCell, replay } from "@demlik/tea";
import { Subscribe } from "@demlik/tea";

export { replay } from "@demlik/tea";
export * from "@demlik/tea/flow";
export { fromTimeout };

declare const state: unknown;

export const bare = applyCell({ update: {} }, state, { _tag: "a" });
export const lazy = () => import("@demlik/tea/flow");
export function shadow(fromTimeout: number) {
  return fromTimeout;
}
export const use = fromTimeout;
export type X = Subscribe<number>;
