/** The State a log projection stands for (ADR 0049): its latest State point, then the messages after it. */
import { applyCell, type CellTable } from "../../pure/core";
import type { LoggedStore } from "../../runtime-types";
import { viewOf } from "./durable-log/format";

export function stateOf<S, M extends { _tag: string }>(
  machine: CellTable<S, M>,
  projection: {
    readonly state: S | null;
    readonly replay: readonly { readonly msg: M }[];
  },
): S {
  return projection.replay.reduce(
    (state, { msg }) => applyCell(machine, state, msg)[0],
    projection.state as S,
  );
}

/** Recover a log store the way the engine's boot does, and return the State it stands for. */
export async function wokenState<S, M extends { _tag: string }, C>(
  machine: CellTable<S, M>,
  store: LoggedStore<S, M, C>,
): Promise<S> {
  const recovered = await viewOf(store).recover();
  if (!recovered.birth) throw new Error("The log has no birth");
  return stateOf(machine, recovered);
}
