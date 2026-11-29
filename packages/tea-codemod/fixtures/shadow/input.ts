import { RetryState, recordFailure } from "@demlik/tea/retry-backoff";

// A parameter called `retry` shadows the value `retry` the new import would bring, but not the
// type namespace: `retry.State` is fine in the annotation, and the call stays for a hand edit.
export const trying = (retry: RetryState, why: string) =>
  recordFailure(retry, why, 1);

export type Held = RetryState;
