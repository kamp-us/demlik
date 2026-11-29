import { Store } from "@demlik/tea";

export class Mine extends Store.RefusedError {}

export function isConflict(error: unknown): error is Store.ConflictError {
  return error instanceof Store.ConflictError;
}

export function pick(error: unknown) {
  try {
    return 1;
  } catch (StoreConflictError) {
    return 2;
  }
}
