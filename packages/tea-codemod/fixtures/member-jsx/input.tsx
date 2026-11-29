import { MsgLog, StateInspector } from "@demlik/tea/devtools";

export const view = (
  <div>
    <MsgLog entries={[]} />
    <StateInspector state={{}}></StateInspector>
  </div>
);
