import { fromTimeout, StoreConflictError, Sub } from "@demlik/tea";

type Store = { id: string };

export const taken = StoreConflictError;
export const outside = Sub.timeout(1, () => undefined);
export function inside(Sub: number) {
  return fromTimeout(Sub, () => undefined);
}
export type Mine = Store;
