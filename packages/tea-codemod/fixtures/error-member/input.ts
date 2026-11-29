import { StoreConflictError, StoreRefusedError } from "@demlik/tea";

export class Mine extends StoreRefusedError {}

export function isConflict(error: unknown): error is StoreConflictError {
  return error instanceof StoreConflictError;
}

export function pick(error: unknown) {
  try {
    return 1;
  } catch (StoreConflictError) {
    return 2;
  }
}
