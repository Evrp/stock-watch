import { createRequire } from "node:module";
import { expect, it } from "vitest";

const { businessDate } = createRequire(import.meta.url)(
  "../dist/stock/business-date.js",
) as typeof import("../src/stock/business-date");

it("switches business dates at the configured Bangkok cutoff", () => {
  expect(businessDate(new Date("2026-11-20T22:59:59Z"), "06:00")).toBe(
    "2026-11-20",
  );
  expect(businessDate(new Date("2026-11-20T23:00:00Z"), "06:00")).toBe(
    "2026-11-21",
  );
  expect(businessDate(new Date("2026-12-31T17:00:00Z"), "00:00")).toBe(
    "2027-01-01",
  );
});
