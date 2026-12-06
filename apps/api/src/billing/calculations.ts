import type { CountKind, CountLine, MovementType } from "@stockwatch/shared";

const dayMs = 86_400_000;

export interface ItemQuantity {
  item_id: string;
  qty_base: number;
}

export interface LedgerQuantity extends ItemQuantity {
  type: MovementType;
  restock_session_id?: string;
}

export interface SaleQuantity {
  item_id: string;
  qty_sold_base: number;
}

export function isBackdated(
  date: string,
  today: string,
  thresholdDays: number,
) {
  return Date.parse(today) - Date.parse(date) > thresholdDays * dayMs;
}

function quantities<T extends { item_id: string }>(
  lines: readonly T[],
  amount: (line: T) => number,
) {
  const totals = new Map<string, number>();
  for (const line of lines) {
    totals.set(line.item_id, (totals.get(line.item_id) ?? 0) + amount(line));
  }
  return totals;
}

export function receivedQuantities(movements: readonly LedgerQuantity[]) {
  const receipts = movements.filter(
    (entry) =>
      entry.type === "RECEIVE" ||
      (entry.type === "ADJUST" && entry.restock_session_id !== undefined),
  );
  return quantities(receipts, (entry) => entry.qty_base);
}

type PendingReason =
  | "missing_count"
  | "missing_post_count"
  | "missing_pos"
  | "pos_unallocated"
  | "unconfirmed_bill";

type PendingRow = {
  item_id: string;
  status: "PENDING_DATA";
  reasons: PendingReason[];
};

function report<T extends { status: "PENDING_DATA" | "READY" }>(
  rows: T[],
): { status: "PENDING_DATA" | "READY"; rows: T[] } {
  return {
    status:
      rows.length && rows.every((row) => row.status === "READY")
        ? "READY"
        : "PENDING_DATA",
    rows,
  };
}

export function calculateReceiveCheck(
  before: readonly CountLine[],
  after: readonly CountLine[] | undefined,
  movements: readonly LedgerQuantity[],
) {
  const pre = quantities(before, (line) => line.counted_qty_base);
  const post = quantities(after ?? [], (line) => line.counted_qty_base);
  const receipts = receivedQuantities(movements);
  const ids = new Set([...pre.keys(), ...post.keys(), ...receipts.keys()]);
  const rows = [...ids].sort().map((item_id) => {
    const pre_count = pre.get(item_id);
    const post_count = post.get(item_id);
    const received_qty = receipts.get(item_id) ?? 0;
    if (pre_count === undefined || post_count === undefined) {
      return {
        item_id,
        status: "PENDING_DATA",
        reasons: [after ? "missing_count" : "missing_post_count"],
      } satisfies PendingRow;
    }
    const expected_after = pre_count + received_qty;
    return {
      item_id,
      status: "READY" as const,
      pre_count,
      received_qty,
      post_count,
      expected_after,
      receive_variance: post_count - expected_after,
    };
  });
  return report(rows);
}

export function reconcileBill(
  bill: readonly ItemQuantity[],
  movements: readonly LedgerQuantity[],
  costs: ReadonlyMap<string, number>,
) {
  const billed = quantities(bill, (line) => line.qty_base);
  const received = receivedQuantities(movements);
  const ids = new Set([...billed.keys(), ...received.keys()]);
  const rows = [...ids].sort().map((item_id) => {
    const billed_qty = billed.get(item_id) ?? 0;
    const received_qty = received.get(item_id) ?? 0;
    const diff = received_qty - billed_qty;
    const cost_satang = costs.get(item_id);
    if (cost_satang === undefined)
      throw new Error("Missing cost for bill item");
    const value_diff_satang = Math.abs(diff) * cost_satang;
    if (!Number.isSafeInteger(value_diff_satang)) {
      throw new RangeError("Mismatch value exceeds integer precision");
    }
    return {
      item_id,
      billed_qty,
      received_qty,
      diff,
      cost_satang,
      value_diff_satang,
    };
  });
  const total_mismatch_satang = rows.reduce(
    (total, row) => total + row.value_diff_satang,
    0,
  );
  if (!Number.isSafeInteger(total_mismatch_satang)) {
    throw new RangeError("Mismatch value exceeds integer precision");
  }
  return {
    status: rows.every((row) => row.diff === 0)
      ? ("matched" as const)
      : ("mismatch" as const),
    rows,
    total_mismatch_satang,
  };
}

interface CountBoundary {
  business_date: string;
  kind: CountKind;
}

interface SalesDay {
  business_date: string;
  coverage: "whole" | "partial";
}

export function periodSalesDays(
  from: CountBoundary,
  to: CountBoundary,
): SalesDay[] | null {
  const start = Date.parse(from.business_date);
  const end = Date.parse(to.business_date);
  if (start > end) return null;
  const days: SalesDay[] = [];
  for (let date = start; date <= end; date += dayMs) {
    if (start < end) {
      if (date === start && from.kind === "SHIFT_CLOSE") continue;
      if (date === end && to.kind === "SHIFT_OPEN") continue;
    }
    const startsBeforeSales = date > start || from.kind === "SHIFT_OPEN";
    const endsAfterSales = date < end || to.kind === "SHIFT_CLOSE";
    days.push({
      business_date: new Date(date).toISOString().slice(0, 10),
      coverage: startsBeforeSales && endsAfterSales ? "whole" : "partial",
    });
  }
  return days;
}

export function calculatePeriodVariance(input: {
  before: readonly CountLine[];
  after: readonly CountLine[];
  movements: readonly LedgerQuantity[];
  salesDays: readonly (SalesDay & { lines?: readonly SaleQuantity[] })[] | null;
  unconfirmedItems: ReadonlySet<string>;
  singleLocation: boolean;
}) {
  const starts = quantities(input.before, (line) => line.counted_qty_base);
  const ends = quantities(input.after, (line) => line.counted_qty_base);
  const movements = input.movements.filter((row) => row.type !== "OPENING");
  const received = quantities(
    movements.filter((line) => line.type === "RECEIVE"),
    (line) => line.qty_base,
  );
  const broken = quantities(
    movements.filter((line) => line.type === "BREAKAGE"),
    (line) => line.qty_base,
  );
  const adjustments = quantities(
    movements.filter((line) => line.type === "ADJUST"),
    (line) => line.qty_base,
  );
  const salesDays = input.salesDays?.map((day) => ({
    coverage: day.coverage,
    sales: day.lines && quantities(day.lines, (line) => line.qty_sold_base),
  }));
  const ids = new Set([
    ...starts.keys(),
    ...ends.keys(),
    ...movements.map((line) => line.item_id),
  ]);
  if (input.singleLocation) {
    for (const day of salesDays ?? []) {
      for (const [id, sold] of day.sales ?? []) {
        if (sold > 0) ids.add(id);
      }
    }
  }

  const rows = [...ids].sort().map((item_id) => {
    const reasons = new Set<PendingReason>();
    const count_a = starts.get(item_id);
    const count_b = ends.get(item_id);
    const itemHasCounts = count_a !== undefined && count_b !== undefined;
    if (!itemHasCounts) reasons.add("missing_count");
    if (input.unconfirmedItems.has(item_id)) reasons.add("unconfirmed_bill");
    if (!salesDays) reasons.add("pos_unallocated");
    let sold_qty = 0;
    for (const day of salesDays ?? []) {
      const sold = day.sales?.get(item_id);
      if (sold === undefined) reasons.add("missing_pos");
      else if (
        sold > 0 &&
        (!input.singleLocation || day.coverage === "partial")
      ) {
        reasons.add("pos_unallocated");
      } else {
        sold_qty += sold;
      }
    }
    if (reasons.size || !itemHasCounts) {
      return {
        item_id,
        status: "PENDING_DATA",
        reasons: [...reasons],
      } satisfies PendingRow;
    }
    const received_qty = received.get(item_id) ?? 0;
    const breakage_qty = broken.get(item_id) ?? 0;
    const adjustment_qty = adjustments.get(item_id) ?? 0;
    const expected_b =
      count_a + received_qty - sold_qty - breakage_qty + adjustment_qty;
    return {
      item_id,
      status: "READY" as const,
      count_a,
      count_b,
      received_qty,
      sold_qty,
      breakage_qty,
      adjustment_qty,
      expected_b,
      variance: count_b - expected_b,
    };
  });
  return report(rows);
}
