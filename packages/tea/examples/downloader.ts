import { defineMachine } from "@demlik/tea";

export type State =
  | { readonly _tag: "idle" }
  | {
      readonly _tag: "downloading";
      readonly received: number;
      readonly total: number;
    }
  | { readonly _tag: "done"; readonly total: number };

export type Msg =
  | { readonly _tag: "start"; readonly total: number }
  | { readonly _tag: "chunk"; readonly size: number };

/** A download that counts the bytes it has received until it has them all. */
export const downloader = defineMachine({
  types: { model: {} as State, msg: {} as Msg },
  init: (loaded) => [loaded ?? { _tag: "idle" }, []],
  update: {
    idle: {
      start: (_s, m) => [
        { _tag: "downloading", received: 0, total: m.total },
        [],
      ],
    },
    downloading: {
      chunk: (s, m) => {
        const received = s.received + m.size;
        return received >= s.total
          ? [{ _tag: "done", total: s.total }, []]
          : [{ ...s, received }, []];
      },
    },
    done: {},
  },
});
