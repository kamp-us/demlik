// Subscribe to the clock.
import { Cmd, fromInterval, fromTimeout } from "@demlik/tea";
import { arbMsg as msgs, propertyInvariant } from "@demlik/tea/pbt";

export const ticks = { fromTimeout, interval: fromInterval };

export function start(ms: number, done: () => void) {
  const stop = fromTimeout(ms, done);
  return stop;
}

export const arb = msgs({});
export const law = propertyInvariant;
export const cmd = Cmd.none;

// A `catch` with no binding: the scope walker has to read the code inside it.
export function quiet(ms: number) {
  try {
    return fromTimeout(ms, () => undefined);
  } catch {
    return fromInterval(ms, () => undefined);
  }
}
