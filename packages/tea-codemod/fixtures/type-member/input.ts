import type { Dispose, Subscribe } from "@demlik/tea";
import { type DeletableStore, Cmd } from "@demlik/tea";

export type Stop = Dispose;
export type Sub2<T> = Subscribe<T>;
export type Del = DeletableStore;
export const c = Cmd.none;
export const q: typeof Cmd.none = Cmd.none;
