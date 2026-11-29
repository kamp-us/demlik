import {
  type Dispose,
  Cmd,
  fromTimeout,
  defineMachine,
} from "@demlik/tea";

export const cmd = Cmd.none;
export const machine = defineMachine;
export const stop = (done: () => void): Dispose => fromTimeout(1, done);
