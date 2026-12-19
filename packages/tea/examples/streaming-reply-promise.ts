import type { Store } from "@kampus/tea";
import { run } from "@kampus/tea/promise";
import {
  isStreaming,
  type ReplyState,
  reply,
  skipSaving,
} from "./streaming-reply";

/** Stream one reply on the Promise engine. Only lasting states are saved. */
export async function streamReply(
  store: Store<ReplyState>,
  tokens: readonly string[],
) {
  const runtime = await run(reply, {
    store: skipSaving(store, isStreaming),
  }).ready;
  try {
    await runtime.dispatch({ _tag: "start" });
    for (const text of tokens) await runtime.dispatch({ _tag: "token", text });
    await runtime.dispatch({ _tag: "finish" });
    return runtime.getState();
  } finally {
    await runtime.stop();
  }
}
