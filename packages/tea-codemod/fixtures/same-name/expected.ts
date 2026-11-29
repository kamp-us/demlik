// A `debounce` moves from ./flow to ./timing; a root name that stays is left alone.
import { debounce as fast } from "@demlik/tea/timing";
import { Store } from "@demlik/tea";

export const a = fast((n: number) => n, 10);
export const b = fast((n: number) => n, 10);

export type S = Store;
