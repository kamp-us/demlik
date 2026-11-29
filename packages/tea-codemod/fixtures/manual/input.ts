import { tryInterpret } from "@demlik/tea";

export const run = tryInterpret({ _tag: "a" });
export const again = tryInterpret({ _tag: "b" });
