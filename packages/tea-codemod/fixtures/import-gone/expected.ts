// The machine under test.
import { machine } from "./machine.js";

export const next = machine.apply(1, { _tag: "go" });
