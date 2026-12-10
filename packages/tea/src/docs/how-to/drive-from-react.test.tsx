// @vitest-environment happy-dom
/**
 * The React how-to's compile-and-run gate (#542).
 *
 * `docs/how-to/drive-from-react.md` shows pieces of a component. Each is
 * a `#region` of this file, verbatim (`../page-mirrors.ts` holds the row), so
 * the page shows code the test program compiles. It renders here too, on a
 * real `react-dom/client` root: the machines are the tutorial's downloader and
 * `examples/resilient-fetch.ts`, and each test drives one piece through the
 * hook it names.
 */

// biome-ignore-all assist/source/organizeImports: the `#region` markers below
// pin import blocks the page reproduces verbatim; sorting the harness's imports
// into them would move a marker and break the row this file backs.

import { act, useMemo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineMachine, type Sub, SubFailedError } from "@demlik/tea";
import { memoryStore } from "@demlik/tea/mem";
import { downloader, type State } from "../../../examples/downloader";
import {
  resilientFetch,
  resilientFetchInterpret,
} from "../../../examples/resilient-fetch";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// #region component
import { run } from "@demlik/tea/promise";
import { useMachine } from "@demlik/tea/react";

function Downloader() {
  const [state, send] = useMachine(downloader, { run, ctx: undefined });

  return (
    <div>
      <p>
        {state._tag === "downloading"
          ? `downloading: ${state.received}/${state.total}`
          : state._tag}
      </p>
      <button type="button" onClick={() => send({ _tag: "start", total: 3 })}>
        Start
      </button>
      <button type="button" onClick={() => send({ _tag: "chunk", size: 1 })}>
        Receive chunk
      </button>
    </div>
  );
}
// #endregion component

function Fetcher() {
  // #region handlers
  const ctx = useMemo(
    () => ({
      http: async (url: string) => {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.text();
      },
    }),
    [],
  );
  const [state, send] = useMachine(resilientFetch, {
    run,
    ctx,
    interpret: resilientFetchInterpret,
  });
  // #endregion handlers

  return (
    <button
      type="button"
      onClick={() => send({ _tag: "fetch", url: "/a", at: 0 })}
    >
      {state.phase}: {state.body}
    </button>
  );
}

/** The machine step 2's `subscribe` block watches a job with. */
type JobPoll = Sub<"job_poll", { readonly jobId: string }>;
interface JobState {
  readonly jobId: string | null;
  readonly polls: number;
}
type JobMsg =
  | { readonly _tag: "watch"; readonly jobId: string }
  | { readonly _tag: "poll_due"; readonly jobId: string };

const jobWatcher = defineMachine({
  types: { model: {} as JobState, msg: {} as JobMsg, sub: {} as JobPoll },
  init: () => [{ jobId: null, polls: 0 }, []],
  update: {
    watch: (s, m) => [{ ...s, jobId: m.jobId }, []],
    poll_due: (s) => [{ ...s, polls: s.polls + 1 }, []],
  },
  subs: [
    {
      _tag: "job_poll",
      deps: (s) => (s.jobId === null ? null : { jobId: s.jobId }),
    },
  ],
});

function JobWatcher() {
  const ctx = undefined;
  // #region subscribe
  const [state, send] = useMachine(jobWatcher, {
    run,
    ctx,
    subscribe: {
      job_poll: (sub, _ctx, dispatch) => {
        const timer = setInterval(
          () => dispatch({ _tag: "poll_due", jobId: sub.deps.jobId }),
          2_000,
        );
        return () => clearInterval(timer);
      },
    },
  });
  // #endregion subscribe

  return (
    <button type="button" onClick={() => send({ _tag: "watch", jobId: "j1" })}>
      {state.polls}
    </button>
  );
}

const store = memoryStore<State>({
  _tag: "downloading",
  received: 2,
  total: 3,
});

function SavedDownloader() {
  // #region store
  const [state, send] = useMachine(downloader, {
    run,
    ctx: undefined,
    store,
  });
  // #endregion store

  return (
    <button type="button" onClick={() => send({ _tag: "chunk", size: 1 })}>
      {state._tag}
    </button>
  );
}

// #region use-runtime
import type { OnError } from "@demlik/tea";
import { useRuntime } from "@demlik/tea/react";

const onError: OnError = (error, context) =>
  console.error("run error", context.phase, error);
const runtime = await run(downloader, {
  ctx: undefined,
  terminal: (s) => s._tag === "done",
  onError,
}).ready;

function Progress() {
  const [state, send] = useRuntime(runtime, { onError });

  return (
    <div>
      <p>
        {state._tag === "downloading"
          ? `${state.received}/${state.total}`
          : state._tag}
      </p>
      <button type="button" onClick={() => send({ _tag: "chunk", size: 1 })}>
        Receive chunk
      </button>
    </div>
  );
}

// Elsewhere, the owner of the handle waits for the run and stops it.
function finish<S>(owned: { done(): Promise<S>; stop(): Promise<void> }) {
  return owned
    .done()
    .catch((error: unknown) => {
      console.error("run failed", error);
      return undefined;
    })
    .finally(() => owned.stop());
}

const finished = finish(runtime);
// #endregion use-runtime

// #region select
import type { ViewHandle } from "@demlik/tea/react";

type TileId = "inbox" | "notes" | "timer";
type TileMsg = { readonly _tag: "increment" };
type DeskModel = {
  readonly views: Readonly<Record<TileId, { readonly n: number }>>;
};
type DeskMsg = {
  readonly _tag: "tile";
  readonly id: TileId;
  readonly msg: TileMsg;
};
type DeskRun = ViewHandle<DeskModel, DeskMsg>;

function Tile({ run, id }: { run: DeskRun; id: TileId }) {
  const [view, send] = useRuntime(run, (m) => m.views[id]);
  const sendToTile = (msg: TileMsg) => send({ _tag: "tile", id, msg });

  return (
    <button type="button" onClick={() => sendToTile({ _tag: "increment" })}>
      {id}: {view.n}
    </button>
  );
}

function Desk({ run }: { run: DeskRun }) {
  return (
    <div>
      {(["inbox", "notes", "timer"] as const).map((id) => (
        <Tile key={id} run={run} id={id} />
      ))}
    </div>
  );
}
// #endregion select

const desk = defineMachine({
  types: { model: {} as DeskModel, msg: {} as DeskMsg },
  init: () => [
    { views: { inbox: { n: 0 }, notes: { n: 0 }, timer: { n: 0 } } },
    [],
  ],
  update: {
    tile: (s, m) => [
      { views: { ...s.views, [m.id]: { n: s.views[m.id].n + 1 } } },
      [],
    ],
  },
});

/** A machine that can reach each way a run ends, for `finish` to meet. */
type Watch = Sub<"watch", { readonly on: true }>;
interface EndingState {
  readonly reached: boolean;
  readonly watching: boolean;
}
type EndingMsg =
  | { readonly _tag: "reach" }
  | { readonly _tag: "watch" }
  | { readonly _tag: "explode" };

const reducerThrew = new Error("reducer threw");
const subFailed = new Error("sub failed");

const ending = defineMachine({
  types: { model: {} as EndingState, msg: {} as EndingMsg, sub: {} as Watch },
  init: () => [{ reached: false, watching: false }, []],
  update: {
    reach: (s) => [{ ...s, reached: true }, []],
    watch: (s) => [{ ...s, watching: true }, []],
    explode: () => {
      throw reducerThrew;
    },
  },
  subs: [
    {
      _tag: "watch",
      deps: (s) => (s.watching ? { on: true as const } : null),
    },
  ],
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const render = (node: React.ReactNode) =>
  act(async () => {
    root.render(node);
  });

const click = (label?: string) =>
  act(async () => {
    const buttons = [...container.querySelectorAll("button")];
    const button =
      label === undefined
        ? buttons[0]
        : buttons.find((b) => b.textContent === label);
    button?.click();
  });

describe("docs/how-to/drive-from-react.md — it renders", () => {
  it("step 1: each dispatch folds a Msg and re-renders", async () => {
    await render(<Downloader />);
    expect(container.querySelector("p")?.textContent).toBe("idle");

    await click("Start");
    await click("Receive chunk");
    expect(container.querySelector("p")?.textContent).toBe("downloading: 1/3");
  });

  it("step 2: the hook runs the machine's Cmds through `interpret`, reading `ctx`", async () => {
    vi.stubGlobal(
      "fetch",
      async (url: string) => new Response(`body of ${url}`),
    );
    await render(<Fetcher />);

    await click();
    await vi.waitFor(() =>
      expect(container.textContent).toBe("succeeded: body of /a"),
    );
  });

  it("step 2: the hook starts the machine's own Sub through `subscribe`", async () => {
    vi.useFakeTimers();
    await render(<JobWatcher />);

    await click();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(container.textContent).toBe("2");
  });

  it("step 3: a `store` boots the component from the saved Model", async () => {
    await render(<SavedDownloader />);
    await vi.waitFor(() => expect(container.textContent).toBe("downloading"));

    await click();
    expect(container.textContent).toBe("done");
    expect(store.migrate(await store.load())).toMatchObject({ _tag: "done" });
  });

  it("`useRuntime` renders a handle the component does not own", async () => {
    await render(<Progress />);
    expect(container.querySelector("p")?.textContent).toBe("idle");

    await act(async () => {
      await runtime.dispatch({ _tag: "start", total: 2 });
    });
    expect(container.querySelector("p")?.textContent).toBe("0/2");
    await click("Receive chunk");
    expect(container.querySelector("p")?.textContent).toBe("1/2");
    await click("Receive chunk");
    expect(container.querySelector("p")?.textContent).toBe("done");
    expect((await finished)?._tag).toBe("done");
  });

  it("each tile reads its part and binds messages to its id", async () => {
    const deskRun = await run(desk, { ctx: undefined }).ready;
    try {
      await render(<Desk run={deskRun} />);
      await click("notes: 0");
      await deskRun.idle();
      await click("notes: 1");
      await deskRun.idle();
      await click("inbox: 0");
      await deskRun.idle();
      expect(
        [...container.querySelectorAll("button")].map((b) => b.textContent),
      ).toEqual(["inbox: 1", "notes: 2", "timer: 0"]);
    } finally {
      await deskRun.stop();
    }
  });
});

describe("docs/how-to/drive-from-react.md — `finish` and `send` in a host with an `onError`", () => {
  const unhandled: unknown[] = [];
  const hearUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };

  beforeEach(() => {
    unhandled.length = 0;
    process.on("unhandledRejection", hearUnhandled);
  });

  afterEach(() => {
    process.off("unhandledRejection", hearUnhandled);
    vi.restoreAllMocks();
  });

  /**
   * Does what the page tells a host to do: starts `finish`, sends through the
   * hook, and awaits neither, until Node has had its chance to call a
   * rejection unhandled.
   *
   * `stop` counts `finish`'s call alone. A Sub failure and a reducer throw also
   * make the engine stop the handle itself, and that call does not go through
   * here.
   */
  async function endRun(msg: EndingMsg) {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const onError = vi.fn<OnError>();
    const owned = await run(ending, {
      ctx: undefined,
      terminal: (s) => s.reached,
      onError,
      subscribe: {
        watch: () => {
          throw subFailed;
        },
      },
    }).ready;
    const stop = vi.fn(() => owned.stop());

    const unawaited = finish({ done: () => owned.done(), stop });
    function Ending() {
      const [state, send] = useRuntime(owned, { onError });
      return (
        <button
          type="button"
          onClick={() => {
            expect(send(msg)).toBeUndefined();
          }}
        >
          {String(state.reached)}
        </button>
      );
    }
    await render(<Ending />);
    await click();
    await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce());
    await new Promise((settled) => setTimeout(settled, 0));

    expect(unhandled).toEqual([]);
    return { answer: await unawaited, logged, onError };
  }

  it("a terminal State: `stop()` ran and `finished` holds the State", async () => {
    const { answer, logged, onError } = await endRun({ _tag: "reach" });

    expect(answer?.reached).toBe(true);
    expect(logged).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(container.textContent).toBe("true");
  });

  it("a Sub failure: `stop()` ran, `done()` reports `SubFailedError`, and the sink hears the Sub's throw once", async () => {
    const { answer, logged, onError } = await endRun({ _tag: "watch" });

    expect(answer).toBeUndefined();
    const [, error] =
      logged.mock.calls.find(([label]) => label === "run failed") ?? [];
    expect(error).toBeInstanceOf(SubFailedError);
    expect((error as SubFailedError).cause).toBe(subFailed);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledExactlyOnceWith(subFailed, {
      phase: "sub",
    });
  });

  it("a reducer throw: `stop()` ran, `done()` reports the failure, and the sink hears it once", async () => {
    const { answer, logged, onError } = await endRun({ _tag: "explode" });

    expect(answer).toBeUndefined();
    expect(logged).toHaveBeenCalledWith("run failed", reducerThrew);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledExactlyOnceWith(reducerThrew, {
      phase: "reduce",
    });
  });
});
