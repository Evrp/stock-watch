import { createRequire } from "node:module";
import { expect, it } from "vitest";

const calc = createRequire(import.meta.url)(
  "../dist/billing/calculations.js",
) as typeof import("../src/billing/calculations");
const line = (counted_qty_base: number) => ({
  item_id: "bottle",
  counted_qty_base,
});
const receive = {
  item_id: "bottle",
  type: "RECEIVE",
  qty_base: 4,
  restock_session_id: "restock",
} as const;
const undo = { ...receive, type: "ADJUST", qty_base: -4 } as const;

it("calculates receipt and bill differences using original and compensating entries", () => {
  expect(
    calc.calculateReceiveCheck([line(7)], [line(10)], [receive]).rows[0],
  ).toMatchObject({
    expected_after: 11,
    receive_variance: -1,
  });
  expect(
    calc.calculateReceiveCheck([line(7)], undefined, [receive]).rows[0],
  ).not.toHaveProperty("receive_variance");
  expect(
    calc.reconcileBill(
      [{ item_id: "bottle", qty_base: 4 }],
      [receive, undo],
      new Map([["bottle", 1250]]),
    ),
  ).toMatchObject({
    status: "mismatch",
    total_mismatch_satang: 5000,
    rows: [{ diff: -4 }],
  });
});

it("uses explicit zero sales and suppresses variance while a bill is unconfirmed", () => {
  const input = {
    before: [line(7)],
    after: [line(11)],
    movements: [receive],
    salesDays: [
      {
        business_date: "2026-01-01",
        coverage: "whole" as const,
        lines: [{ item_id: "bottle", qty_sold_base: 0 }],
      },
    ],
    singleLocation: true,
  };
  expect(
    calc.calculatePeriodVariance({ ...input, unconfirmedItems: new Set() })
      .rows[0],
  ).toMatchObject({ expected_b: 11, variance: 0 });
  expect(
    calc.calculatePeriodVariance({
      ...input,
      unconfirmedItems: new Set(["bottle"]),
    }).rows[0],
  ).toEqual({
    item_id: "bottle",
    status: "PENDING_DATA",
    reasons: ["unconfirmed_bill"],
  });
  expect(calc.isBackdated("2026-01-01", "2026-01-04", 3)).toBe(false);
  expect(calc.isBackdated("2026-01-01", "2026-01-05", 3)).toBe(true);
});
