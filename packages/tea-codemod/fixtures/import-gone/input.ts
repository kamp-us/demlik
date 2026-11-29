// The machine under test.
import { applyCell } from "@demlik/tea";
import { machine } from "./machine.js";

export const next = applyCell(machine, 1, { _tag: "go" });
