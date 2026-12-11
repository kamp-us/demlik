// ---------------------------------------------------------------------------
// `fc.Arbitrary<...>` builders for Msg variants, Msg sequences, and Ctx stubs —
// published on the `@demlik/tea/testing/pbt` subpath, which re-exports this barrel.
// ---------------------------------------------------------------------------

export { stubCtxThrowingProxy } from "./ctx";
export {
  arbConstantMsg,
  arbMsg,
  arbRecordMsg,
  type MsgArbitraryTable,
} from "./msg";
export {
  type AnswerCell,
  arbGuidedSequence,
  arbMsgSequence,
  type GuidedCells,
} from "./sequence";
