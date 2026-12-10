/**
 * @packageDocumentation
 * @demlik/tea/testing/pbt — property-based testing for `@demlik/tea` machines,
 * on `fast-check`, its only optional peer dependency.
 *
 * This entry exports `foldEvents` and the experimental laws (`lawTerminates`,
 * `lawInvariant`, `lawTrace`), along with generators and runners:
 *
 *   - `arbMsg` / `arbMsgSequence` — build `fc.Arbitrary<M>` and `Arbitrary<M[]>`
 *     from a strict, mapped-type Msg-variant table.
 *   - `arbGuidedSequence` — draw Msg lists whose answers each fit a Cmd really
 *     sent, by folding blind picks through the machine.
 *   - `propertyTerminates` / `propertyInvariant` / `propertyTrace` — wrap
 *     `fc.check(fc.property(...))` with a TEA-shaped fold over Msg sequences,
 *     judged by those laws, returning a `PropertyRun` and throwing a
 *     `PropertyFailure` that carries one.
 *   - `stubCtxThrowingProxy<Ctx>()` — type-shaped Ctx value whose every access
 *     throws (PBT runs the reducer; Ctx must never be touched).
 *   - `journalConformance` — check a host-written journal driver against K1–K10
 *     through a fixture that owns interruption and storage controls. Experimental.
 *
 * Machine checks exercise the pure reducer surface; `interpret` and subscription
 * handlers are never invoked. Journal checks exercise the fixture's driver I/O.
 */

import * as JournalKit from "../../internal/journal/conformance";

/** Check a journal driver against K1–K10 and return passed, failed or skipped cases.
 * @experimental
 */
export const journalConformance = JournalKit.journalConformance;
/** A fixture's fresh driver handles and physical interruption controls.
 * @experimental
 */
export type JournalKitFixture = JournalKit.JournalKitFixture;
/** Create isolated storage and controls for one conformance history.
 * @experimental
 */
export type JournalKitFactory = JournalKit.JournalKitFactory;
/** The outcome of one named journal conformance case, with diagnostic detail.
 * @experimental
 */
export type KitResult = JournalKit.KitResult;
/** The K1–K10 journal contract case identifiers.
 * @experimental
 */
export type KitCase = JournalKit.KitCase;
/** Scale, clock, generation and replay options for journal conformance.
 * @experimental
 */
export type KitOptions = JournalKit.KitOptions;

export { type LawBreak, lawInvariant, lawTerminates, lawTrace } from "../laws";
export { type Fold, foldEvents, type Step } from "../replay-fold";
export {
  type AnswerCell,
  arbConstantMsg,
  arbGuidedSequence,
  arbMsg,
  arbMsgSequence,
  arbRecordMsg,
  type GuidedCells,
  type MsgArbitraryTable,
  stubCtxThrowingProxy,
} from "./arbitraries";
export {
  type MsgCount,
  PropertyFailure,
  type PropertyOpts,
  type PropertyRun,
  propertyInvariant,
  propertyTerminates,
  propertyTrace,
} from "./runners";
export { msgTypeKeys } from "./util/msg-keys";
