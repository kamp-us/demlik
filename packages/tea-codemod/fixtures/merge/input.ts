/** The license header. */
import { fromTimeout } from "@demlik/tea";
import { Store } from "@demlik/tea";
import { memoryStore } from "@demlik/tea/mem";
import { StoreConflictError, refuse } from "@demlik/tea";

export const s = memoryStore();
export const t = fromTimeout(1, () => undefined);
export const u = refuse;
export const v = StoreConflictError;
export type W = Store;
