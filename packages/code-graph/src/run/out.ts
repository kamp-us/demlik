import type { Reporter } from "../config.js";

// Where a run speaks and in what shape: the one sink every mode writes through. `emit` is stdout or
// the `--out` file, `report` is the one-line stderr refusal that sets exit code 2.
export type Out = {
  readonly emit: (payload: string) => void;
  readonly report: Reporter;
  readonly json: boolean;
  readonly pretty: boolean;
};
