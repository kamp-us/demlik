import { type ReactNode, useEffect, useRef } from "react";

const br = (text: string): ReactNode => (
  <span className="tea-dt-br">{text}</span>
);

/** `value` as coloured JSON. React escapes every string, so no value can inject markup. */
function Json({
  value,
  indent,
}: {
  value: unknown;
  indent: number;
}): ReactNode {
  if (value === null) return <span className="tea-dt-b">null</span>;
  if (typeof value === "number")
    return <span className="tea-dt-n">{value}</span>;
  if (typeof value === "boolean")
    return <span className="tea-dt-b">{String(value)}</span>;
  if (typeof value === "string")
    return <span className="tea-dt-s">"{value}"</span>;
  if (Array.isArray(value)) {
    if (value.length === 0) return br("[]");
    return (
      <>
        {br("[")}
        {value.map((v, i) => (
          <span key={i}>
            {i > 0 && br(", ")}
            <Json value={v} indent={indent + 1} />
          </span>
        ))}
        {br("]")}
      </>
    );
  }
  if (typeof value === "object") {
    const keys = Object.keys(value as object);
    if (keys.length === 0) return br("{}");
    const pad = "\u00a0\u00a0";
    return (
      <>
        {br("{")}
        {keys.map((k, i) => (
          <span key={k}>
            <br />
            {pad.repeat(indent + 1)}
            <span className="tea-dt-k">{k}</span>
            {br(":")}{" "}
            <Json
              value={(value as Record<string, unknown>)[k]}
              indent={indent + 1}
            />
            {i < keys.length - 1 && br(",")}
          </span>
        ))}
        <br />
        {pad.repeat(indent)}
        {br("}")}
      </>
    );
  }
  return String(value);
}

/**
 * Props for `StateInspector`: the `state` to show, an optional `flashKey`, and
 * an optional `className`.
 */
export interface StateInspectorProps {
  /**
   * The machine state to display. Render-derived shape — pass whatever you
   * want surfaced to the inspector (often a hand-picked subset of the model).
   */
  state: unknown;
  /**
   * When this number changes, the inspector flashes. Pass `model.msgCount` or
   * any other monotonic counter you already have. Omit to disable flashing.
   */
  flashKey?: number;
  /**
   * Optional className appended to the container. Use to override layout.
   */
  className?: string;
}

/**
 * React component that renders a state value as formatted JSON, and flashes
 * when `flashKey` changes.
 */
export function StateInspector({
  state,
  flashKey,
  className,
}: StateInspectorProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (flashKey === undefined || !boxRef.current) return;
    boxRef.current.classList.remove("tea-dt-flash");
    void boxRef.current.offsetWidth;
    boxRef.current.classList.add("tea-dt-flash");
  }, [flashKey]);

  return (
    <div
      ref={boxRef}
      className={`tea-dt-state${className ? ` ${className}` : ""}`}
    >
      <div className="tea-dt-json">
        <Json value={state} indent={0} />
      </div>
    </div>
  );
}
