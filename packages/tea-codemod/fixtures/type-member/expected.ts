import type { Sub, Store } from "@demlik/tea";
import { Cmd } from "@demlik/tea";

export type Stop = Sub.Dispose;
export type Sub2<T> = Sub.Subscribe<T>;
export type Del = Store.Deletable;
export const c = Cmd.none;
export const q: typeof Cmd.none = Cmd.none;
