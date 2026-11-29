// Subscribe to the clock.
import { Cmd, Sub } from "@demlik/tea";
import { property } from "@demlik/tea/pbt";

export const ticks = { fromTimeout: Sub.timeout, interval: Sub.interval };

export function start(ms: number, done: () => void) {
  const stop = Sub.timeout(ms, done);
  return stop;
}

export const arb = property.arb.msg({});
export const law = property.invariant;
export const cmd = Cmd.none;

// A `catch` with no binding: the scope walker has to read the code inside it.
export function quiet(ms: number) {
  try {
    return Sub.timeout(ms, () => undefined);
  } catch {
    return Sub.interval(ms, () => undefined);
  }
}
