// Node clamps delays outside its signed 32-bit range to 1 ms.
const maxTimeoutMs = 2 ** 31 - 1;

/** Wait for an absolute wall-clock deadline, including after an early wake. */
export function setTimeoutAt(atMs: number, fire: () => void): () => void {
  const wake = () => {
    const remaining = atMs - Date.now();
    // A timeout can wake before the wall clock reaches the target.
    if (remaining > 0) {
      handle = setTimeout(wake, Math.min(remaining, maxTimeoutMs));
    } else {
      fire();
    }
  };
  let handle = setTimeout(
    wake,
    Math.min(Math.max(0, atMs - Date.now()), maxTimeoutMs),
  );
  return () => clearTimeout(handle);
}
