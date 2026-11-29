import { describe, expect, it } from "vitest";
import {
  type JournalKitFactory,
  journalConformance,
  type KitOptions,
} from "./conformance";

export function describeJournalConformance(
  label: string,
  make: JournalKitFactory,
  options: KitOptions,
): void {
  describe(`Journal conformance: ${label}`, { timeout: 180_000 }, () => {
    it("matches the model in every applicable K1–K10 case", async () => {
      const fixture = await make();
      let ranged: boolean;
      try {
        const journal = await fixture.open();
        ranged = journal.ranged === true;
        await journal.close();
      } finally {
        await fixture.dispose();
      }
      const start = options.now();
      const results = await journalConformance(make, options);
      console.info(
        JSON.stringify({
          driver: label,
          elapsedMs: options.now() - start,
          results,
        }),
      );
      expect(results.filter((result) => result.status === "failed")).toEqual(
        [],
      );
      for (const id of ["K9", "K10"])
        expect(results.find((result) => result.id === id)?.status).toBe(
          ranged ? "passed" : "skipped",
        );
    });
  });
}
