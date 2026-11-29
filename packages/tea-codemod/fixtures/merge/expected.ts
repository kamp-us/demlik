/** The license header. */
import { Store, Sub } from "@demlik/tea";

export const s = Store.memory();
export const t = Sub.timeout(1, () => undefined);
export const u = Store.refuse;
export const v = Store.ConflictError;
export type W = Store;
