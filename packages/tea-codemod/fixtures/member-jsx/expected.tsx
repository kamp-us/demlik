import { devtools } from "@demlik/tea/devtools";

export const view = (
  <div>
    <devtools.MsgLog entries={[]} />
    <devtools.StateInspector state={{}}></devtools.StateInspector>
  </div>
);
