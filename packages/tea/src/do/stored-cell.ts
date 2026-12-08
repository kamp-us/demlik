/// <reference types="@cloudflare/workers-types" />
/**
 * Reads one stored cell of the log `doEventSourcedStore` wrote, for
 * `convertDoLog`. Not part of the public `./do` barrel.
 *
 * A value under {@link STORED_VALUE_BYTES} was written as itself at its key. A
 * larger one was written as a versioned manifest at its key
 * (`@@es/cell:1:{"parts":N,"bytes":B}`) and N parts under the parts prefix.
 *
 * A read reassembles a manifest from its parts before anything parses it. A
 * part that is missing, or parts whose bytes do not add up to the manifest's,
 * read as {@link MissingParts} instead of a value, never as a shorter text. So
 * does a value that starts `@@es/cell:` and is not a version 1 manifest: a
 * layout this build does not know, or a damaged manifest, is refused, never
 * read as an ordinary value (an ordinary cell is JSON text and starts `{`).
 */

/** Every value the old store wrote is strictly under this many bytes of UTF-8. */
export const STORED_VALUE_BYTES = 1_000_000;
/** Default key prefix of the parts; the cell's key follows it. */
export const DEFAULT_PART_PREFIX = "@@es/part/";
/** Every manifest's prefix, whatever its version: no ordinary cell starts with it. */
const MANIFEST_FAMILY = "@@es/cell:";
/** The manifest this build writes and reads, versioned so a later layout can be told apart. */
const MANIFEST_PREFIX = `${MANIFEST_FAMILY}1:`;
/** Zero-pad part indexes so a part's key sorts by index. */
const PART_INDEX_WIDTH = 6;
/** Keys per `get` / `delete` call; the storage API takes at most 128. */
const GET_BATCH = 128;

const utf8 = new TextEncoder();

/**
 * A cell stored in parts whose parts do not reassemble. `serializedBytes` is
 * the size of the parts read before the first missing one, or of all of them
 * when their total does not match the manifest, or 0 for a manifest this build
 * cannot read.
 */
export class MissingParts {
  constructor(
    readonly key: string,
    readonly serializedBytes: number,
  ) {}
}

/** What a stored cell's manifest says: how many parts, and their total bytes. */
interface Manifest {
  readonly parts: number;
  readonly bytes: number;
}

function partKey(partPrefix: string, key: string, index: number): string {
  return `${partPrefix}${key}/${String(index).padStart(PART_INDEX_WIDTH, "0")}`;
}

/**
 * What a stored value is: an ordinary value (`null`), a manifest this build
 * reads, or a value that starts like a manifest and is not one it reads
 * (`"unreadable"`). PURE.
 */
function manifestOf(value: unknown): Manifest | "unreadable" | null {
  if (typeof value !== "string" || !value.startsWith(MANIFEST_FAMILY))
    return null;
  if (!value.startsWith(MANIFEST_PREFIX)) return "unreadable";
  let raw: unknown;
  try {
    raw = JSON.parse(value.slice(MANIFEST_PREFIX.length));
  } catch {
    return "unreadable";
  }
  if (raw === null || typeof raw !== "object") return "unreadable";
  const { parts, bytes } = raw as { parts?: unknown; bytes?: unknown };
  return typeof parts === "number" &&
    Number.isSafeInteger(parts) &&
    parts > 1 &&
    typeof bytes === "number" &&
    Number.isSafeInteger(bytes) &&
    bytes >= 0
    ? { parts, bytes }
    : "unreadable";
}

/**
 * `cells` as stored values: an ordinary value as it is, a manifest as the text
 * its parts join to, or {@link MissingParts} when they do not. Keeps the order
 * of `cells`.
 */
export async function readStoredCells(
  storage: DurableObjectStorage,
  partPrefix: string,
  cells: ReadonlyMap<string, unknown>,
  noCache: boolean,
): Promise<Map<string, unknown>> {
  const manifests = new Map<string, Manifest | "unreadable">();
  const wanted: string[] = [];
  for (const [key, value] of cells) {
    const manifest = manifestOf(value);
    if (manifest === null) continue;
    manifests.set(key, manifest);
    if (manifest === "unreadable") continue;
    for (let index = 0; index < manifest.parts; index += 1)
      wanted.push(partKey(partPrefix, key, index));
  }
  if (manifests.size === 0) return new Map(cells);
  const parts = new Map<string, unknown>();
  for (let at = 0; at < wanted.length; at += GET_BATCH) {
    const page = await storage.get<unknown>(
      wanted.slice(at, at + GET_BATCH),
      noCache ? { noCache } : {},
    );
    for (const [key, value] of page) parts.set(key, value);
  }
  const read = new Map<string, unknown>();
  for (const [key, value] of cells) {
    const manifest = manifests.get(key);
    if (manifest === undefined) read.set(key, value);
    else if (manifest === "unreadable") read.set(key, new MissingParts(key, 0));
    else read.set(key, joined(partPrefix, key, manifest, parts));
  }
  return read;
}

function joined(
  partPrefix: string,
  key: string,
  manifest: Manifest,
  parts: ReadonlyMap<string, unknown>,
): string | MissingParts {
  const texts: string[] = [];
  let bytes = 0;
  for (let index = 0; index < manifest.parts; index += 1) {
    const text = parts.get(partKey(partPrefix, key, index));
    if (typeof text !== "string") return new MissingParts(key, bytes);
    bytes += utf8.encode(text).byteLength;
    texts.push(text);
  }
  return bytes === manifest.bytes
    ? texts.join("")
    : new MissingParts(key, bytes);
}

/** One stored value read at `key`, reassembled as {@link readStoredCells} does. */
export async function readStoredCell(
  storage: DurableObjectStorage,
  partPrefix: string,
  key: string,
  value: unknown,
  noCache: boolean,
): Promise<unknown> {
  if (manifestOf(value) === null) return value;
  return (
    await readStoredCells(storage, partPrefix, new Map([[key, value]]), noCache)
  ).get(key);
}
