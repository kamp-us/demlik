import {
  Cmd,
  defineMachine,
  Sub,
} from "@demlik/tea";

export const cmd = Cmd.none;
export const machine = defineMachine;
export const stop = (done: () => void): Sub.Dispose => Sub.timeout(1, done);
