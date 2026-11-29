/// <reference types="@cloudflare/workers-types" />
/**
 * A Durable Object's SQLite storage for the tests of the drivers that write to
 * one: `ctx.storage.sql.exec` and `ctx.storage.transactionSync`, over a real
 * SQLite (`node:sqlite`, in memory). The SQL is parsed and run by SQLite, so a
 * statement the engine refuses is refused here too; the key-value fake beside
 * this one (`do-storage.ts`) cannot say that.
 *
 * What it takes from the platform (each line was observed on workerd
 * 1.20260730.1 through miniflare, not read from the docs alone):
 * - a bound value is a string, a number, `null`, an `ArrayBuffer` or a view of
 *   one; a BigInt is refused. A BLOB comes back as an `ArrayBuffer`;
 * - `BEGIN` and `SAVEPOINT` are refused: a transaction is `transactionSync`;
 * - `transactionSync` rolls back and rethrows when its callback throws;
 * - a row over `rowLimitBytes` (2,200,000 on that workerd; the limits page
 *   says 8 MB) is refused with `string or blob too big: SQLITE_TOOBIG`;
 * - `cursor.rowsWritten` is one per row a statement changed, and a table with
 *   an index besides its primary key writes two (the driver's table is
 *   `WITHOUT ROWID` so it writes one). `rowsRead` here is the rows a SELECT
 *   returned; the platform also counts rows it scanned, which this cannot see.
 *
 * What it does not take: durability, the output gate, the input gate. A fake
 * proves the shape of the statements, not Cloudflare's behaviour under load.
 * `exec` runs ONE statement; the platform also accepts several.
 */
import { DatabaseSync, type StatementSync } from "node:sqlite";

export type FakeSqlStorage = {
  /** The two members of `DurableObjectStorage` a SQL-backed driver may use. */
  readonly storage: Pick<DurableObjectStorage, "sql" | "transactionSync">;
  readonly db: DatabaseSync;
  /** What the statements did since this activation started (or since `reset`). */
  readonly tally: {
    /** Rows changed by INSERT, UPDATE, DELETE: what the platform bills as rows written. */
    rowsWritten: number;
    rowsRead: number;
    /** DML statements, one per row for a one-row INSERT. */
    writeStatements: number;
    /** `CREATE` and `DROP`, which the platform bills once and this does not count as rows. */
    schemaStatements: number;
    transactions: number;
    /** Tables created with an index besides their primary key (each write costs a second row on the platform). */
    secondaryIndexes: () => number;
  };
  /** Zero the tally. */
  reset(): void;
  /**
   * Fail the next write statement whose 0-based index inside its transaction is `point`,
   * or the commit when the transaction has `point` write statements. `undefined` disarms.
   */
  interruptAt(point: number | undefined): void;
  /** A new activation over the same database: the same rows, a zero tally, nothing armed. */
  reopen(): FakeSqlStorage;
  /** Close the database. */
  dispose(): void;
};

export type FakeSqlOptions = {
  /** The largest bound string or blob, in bytes, summed over one statement. Default 2,200,000. */
  readonly rowLimitBytes?: number;
  /** The database to open over; default a new in-memory one. */
  readonly db?: DatabaseSync;
};

/** workerd 1.20260730.1: a 2,200,000-byte row is the first it refuses (key included). */
const DEFAULT_ROW_LIMIT = 2_200_000;
const WRITE = /^\s*(insert|update|delete|replace)\b/i;
const SCHEMA = /^\s*(create|drop|alter)\b/i;
const READ = /^\s*(select|with|pragma)\b/i;
const TRANSACTION = /^\s*(begin|commit|rollback|savepoint|release|end)\b/i;

type Bound = string | number | null | Uint8Array;

const exactBuffer = (view: Uint8Array): ArrayBuffer =>
  view.buffer.slice(
    view.byteOffset,
    view.byteOffset + view.byteLength,
  ) as ArrayBuffer;

export function fakeDoSqlStorage(options: FakeSqlOptions = {}): FakeSqlStorage {
  const db = options.db ?? new DatabaseSync(":memory:");
  const limit = options.rowLimitBytes ?? DEFAULT_ROW_LIMIT;
  const tally = {
    rowsWritten: 0,
    rowsRead: 0,
    writeStatements: 0,
    schemaStatements: 0,
    transactions: 0,
    secondaryIndexes: () => {
      let count = 0;
      for (const table of db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()) {
        const name = String(table.name);
        const withoutRowid = db
          .prepare("SELECT wr FROM pragma_table_list WHERE name = ?")
          .get(name)?.wr;
        for (const index of db
          .prepare(`SELECT origin FROM pragma_index_list('${name}')`)
          .all()) {
          // A rowid table's primary key is an index of its own; a WITHOUT ROWID table's is the table.
          if (withoutRowid === 1 ? index.origin !== "pk" : true) count += 1;
        }
      }
      return count;
    },
  };
  let armed: number | undefined;
  let depth = 0;
  let writesInTransaction = 0;

  const bind = (value: unknown): Bound => {
    if (
      value === null ||
      value === undefined ||
      typeof value === "string" ||
      typeof value === "number"
    )
      return value ?? null;
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
      const bytes =
        value instanceof ArrayBuffer
          ? new Uint8Array(value)
          : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      // Node 22's node:sqlite binds a zero-length view over an ArrayBuffer as NULL; workerd stores
      // the empty BLOB. A fresh empty array binds as the empty BLOB it is.
      return bytes.byteLength === 0 ? new Uint8Array(0) : bytes;
    }
    throw new TypeError(`Cannot bind a ${typeof value} value`);
  };
  const bytesOf = (value: Bound): number =>
    typeof value === "string"
      ? Buffer.byteLength(value, "utf8")
      : value instanceof Uint8Array
        ? value.byteLength
        : 0;
  const out = (value: unknown): unknown =>
    value instanceof Uint8Array ? exactBuffer(value) : value;

  const statements = new Map<string, StatementSync>();
  const prepared = (query: string): StatementSync => {
    let statement = statements.get(query);
    if (statement === undefined) {
      statement = db.prepare(query);
      statements.set(query, statement);
    }
    return statement;
  };
  const exec = (query: string, ...bindings: unknown[]) => {
    if (TRANSACTION.test(query))
      throw new Error(
        "To execute a transaction, please use the state.storage.transaction() or state.storage.transactionSync() APIs instead of the SQL BEGIN TRANSACTION or SAVEPOINT statements.",
      );
    const values = bindings.map(bind);
    if (values.reduce<number>((sum, v) => sum + bytesOf(v), 0) > limit)
      throw new Error("string or blob too big: SQLITE_TOOBIG");
    const statement = prepared(query);
    let rows: Record<string, unknown>[] = [];
    let rowsWritten = 0;
    if (WRITE.test(query)) {
      if (armed !== undefined && armed === writesInTransaction)
        throw new Error(`interrupted at write ${armed}`);
      writesInTransaction += 1;
      rowsWritten = Number(statement.run(...values).changes);
      tally.writeStatements += 1;
    } else if (READ.test(query)) {
      rows = statement
        .all(...values)
        .map((row) =>
          Object.fromEntries(Object.entries(row).map(([k, v]) => [k, out(v)])),
        );
    } else {
      if (SCHEMA.test(query)) tally.schemaStatements += 1;
      statement.run(...values);
    }
    tally.rowsWritten += rowsWritten;
    tally.rowsRead += rows.length;
    let next = 0;
    const cursor = {
      columnNames: Object.keys(rows[0] ?? {}),
      rowsRead: rows.length,
      rowsWritten,
      next() {
        const value = rows[next];
        if (value === undefined) return { done: true as const };
        next += 1;
        return { done: false as const, value };
      },
      toArray() {
        const rest = rows.slice(next);
        next = rows.length;
        return rest;
      },
      one() {
        const rest = cursor.toArray();
        const [only] = rest;
        if (rest.length !== 1 || only === undefined)
          throw new Error(`Expected exactly one row, got ${rest.length}`);
        return only;
      },
      raw() {
        return cursor
          .toArray()
          .map((row) => Object.values(row))
          [Symbol.iterator]();
      },
      [Symbol.iterator]() {
        return cursor.toArray()[Symbol.iterator]();
      },
    };
    return cursor;
  };

  const transactionSync = <T>(closure: () => T): T => {
    if (depth > 0) return closure();
    tally.transactions += 1;
    writesInTransaction = 0;
    db.exec("BEGIN");
    depth += 1;
    try {
      const result = closure();
      if (
        typeof result === "object" &&
        result !== null &&
        "then" in result &&
        typeof result.then === "function"
      )
        throw new TypeError(
          "transactionSync's callback must complete synchronously (the platform does not refuse it; this fake does, because the transaction would commit at the first await)",
        );
      if (armed !== undefined && armed === writesInTransaction)
        throw new Error(`interrupted at commit after ${armed} writes`);
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    } finally {
      depth -= 1;
    }
  };

  const storage = {
    sql: {
      exec,
      get databaseSize() {
        return Number(db.prepare("PRAGMA page_count").get()?.page_count) * 4096;
      },
    },
    transactionSync,
  } as unknown as FakeSqlStorage["storage"];

  return {
    storage,
    db,
    tally,
    reset() {
      tally.rowsWritten = 0;
      tally.rowsRead = 0;
      tally.writeStatements = 0;
      tally.schemaStatements = 0;
      tally.transactions = 0;
    },
    interruptAt(point) {
      armed = point;
    },
    reopen: () => fakeDoSqlStorage({ ...options, db }),
    dispose() {
      db.close();
    },
  };
}
