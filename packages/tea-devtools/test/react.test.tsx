// @vitest-environment happy-dom
import { type Cmd, defineMachine, type NoCtx } from "@demlik/tea";
import { run } from "@demlik/tea/promise";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { MsgLog, StateInspector, useMsgHistory } from "../src/react/index";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// A Msg that comes back from a Sub, not from a component: `arm` turns the
// built-in timer on, and the timer sends `rang`.
type Bell = { armed: boolean; rings: number };
type BellMsg = { _tag: "arm" } | { _tag: "rang" };
const bell = defineMachine({
  types: {
    model: {} as Bell,
    msg: {} as BellMsg,
    cmd: {} as Cmd<never>,
    ctx: {} as NoCtx,
  },
  init: (loaded) => [loaded ?? { armed: false, rings: 0 }, []],
  update: {
    arm: (s) => [{ ...s, armed: true }, []],
    rang: (s) => [{ armed: false, rings: s.rings + 1 }, []],
  },
  subs: [
    {
      _tag: "timer",
      deps: (s: Bell) =>
        s.armed ? { ms: 1, msg: { _tag: "rang" } as const } : null,
    },
  ],
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("records a Msg a Sub sends back, not only the ones a component sends", async () => {
  const runtime = run(bell, {});
  await runtime.ready;
  function Log() {
    const [history] = useMsgHistory(runtime, { now: () => "00:00" });
    return <MsgLog history={history} />;
  }
  act(() => root.render(<Log />));

  await act(async () => {
    await runtime.dispatch({ _tag: "arm" });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

  const rows = [...host.querySelectorAll(".tea-dt-m")].map(
    (r) => r.textContent,
  );
  expect(rows).toEqual(["rang", "arm"]);
  await runtime.stop();
});

it("shows a State's strings as text, never as markup", () => {
  act(() =>
    root.render(
      <StateInspector
        state={{ "<b>key</b>": "<img src=x onerror=alert(1)>" }}
      />,
    ),
  );
  expect(host.querySelector("img")).toBeNull();
  expect(host.querySelector("b")).toBeNull();
  expect(host.textContent).toContain("<img src=x onerror=alert(1)>");
  expect(host.textContent).toContain("<b>key</b>");
});
