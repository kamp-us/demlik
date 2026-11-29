import type { Reporter } from "../../config.js";
import type { ScopeBoundaryReport } from "../analyze.js";
import { type BoundaryLedger, readBoundaryLedger, writeBoundaryLedger } from "../ledger.js";
import { reconcile, withAccepted } from "../reconcile.js";
import { renderAccepted, renderLedgerGate } from "../render.js";

// What a ledger mode needs of the run: where it speaks and in what shape. The gate's own arguments
// carry these four beside the rest.
export type LedgerOutput = {
  readonly emit: (payload: string) => void;
  readonly report: Reporter;
  readonly json: boolean;
  readonly pretty: boolean;
};

// The ledger the gate and `--accept-crossings` read: an absent file is an empty ledger.
function currentLedger(file: string, report: Reporter): BoundaryLedger | null {
  const read = readBoundaryLedger(file);
  switch (read.kind) {
    case "read":
      return read.ledger;
    case "invalid":
      report(`invalid boundary ledger "${file}": ${read.message}`);
      return null;
    case "absent":
      return { entries: [] };
    default: {
      const exhaustive: never = read;
      return exhaustive;
    }
  }
}

export type Measured = {
  readonly args: LedgerOutput;
  readonly ledgerFile: string;
  readonly under: string;
  readonly reports: readonly ScopeBoundaryReport[];
};

export function runGate({ args, ledgerFile, under, reports }: Measured): number {
  const ledger = currentLedger(ledgerFile, args.report);
  if (ledger === null) return 2;
  const result = reconcile(ledger, reports, under);
  if (result.pruned.length > 0) writeBoundaryLedger(ledgerFile, result.kept);
  const { stdout, exitCode } = renderLedgerGate(result, args.json, args.pretty);
  args.emit(`${stdout}\n`);
  return exitCode;
}

export function runAccept({ args, ledgerFile, under, reports }: Measured, reason: string): number {
  const ledger = currentLedger(ledgerFile, args.report);
  if (ledger === null) return 2;
  const result = reconcile(ledger, reports, under);
  if (result.pruned.length > 0 || result.unrecorded.length > 0) {
    writeBoundaryLedger(ledgerFile, withAccepted(result.kept, result.unrecorded, reason));
  }
  args.emit(`${renderAccepted(result, reason, args.json, args.pretty)}\n`);
  return 0;
}
