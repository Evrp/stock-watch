import { shopScope, type AuthenticatedRequest } from "../auth/access";
import { IdentityRepository } from "../auth/identity.repository";
import { confirmedBillStatuses } from "../billing/billing.service";
import {
  calculatePeriodVariance,
  periodSalesDays,
} from "../billing/calculations";
import { BillingRepositories } from "../billing/repositories";
import { PlatformRepository } from "../catalog/platform.repository";
import type { Movement } from "../catalog/documents";
import { database, transaction, type Filter } from "../data";
import { businessDate } from "../stock/business-date";
import { StockRepositories } from "../stock/repositories";

function offset(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function groupBy<T>(values: T[], keyFor: (value: T) => string) {
  const groups = new Map<string, T[]>();
  for (const value of values) {
    const key = keyFor(value);
    const group = groups.get(key);
    if (group) group.push(value);
    else groups.set(key, [value]);
  }
  return groups;
}

export async function todayDashboard(req: AuthenticatedRequest) {
  const date = businessDate(new Date(), req.shop!.cutoff_time);
  const scope = shopScope(req);
  return transaction(async (db, tx) => {
    const stock = new StockRepositories(db, scope, tx);
    const billing = new BillingRepositories(db, scope, tx);
    const counts = await stock.counts.find({ business_date: date });
    const restocks = await stock.restocks.find({ business_date: date });
    const bills = await billing.bills.find({
      bill_date: date,
      status: { $ne: "void" },
    });
    const sales = await billing.sales.findOne({
      business_date: date,
      status: { $ne: "void" },
    });
    const received = await stock.restocks.find(
      { status: "submitted", received_count: { $gt: 0 } },
      {
        sort: { business_date: 1, started_at: 1 },
      },
    );
    const linked = await billing.bills.find({
      restock_session_id: { $in: received.map((row) => row._id) },
      status: { $ne: "void" },
    });
    const linkedIds = new Set(linked.map((bill) => bill.restock_session_id));
    const unlinked = received.filter((row) => !linkedIds.has(row._id));
    const start = [offset(date, -29), req.shop!.go_live_date].sort().at(-1)!;
    const confirmed = await billing.sales.find({
      business_date: { $gte: start, $lte: date },
      status: "confirmed",
    });
    const confirmedDates = new Set(confirmed.map((sale) => sale.business_date));
    const missingPos = [];
    for (let day = start; day < date; day = offset(day, 1)) {
      if (!confirmedDates.has(day)) missingPos.push(day);
    }
    return {
      business_date: date,
      counts: counts.length,
      restocks: restocks.length,
      draft_bills: bills.filter((bill) => bill.status === "draft").length,
      mismatched_bills: bills.filter((bill) => bill.status === "mismatch")
        .length,
      pos_status: sales?.status ?? "missing",
      missing_pos_dates: missingPos,
      unlinked_count: unlinked.length,
      unlinked_restocks: unlinked
        .slice(0, 100)
        .map(({ _id, business_date, received_count }) => ({
          _id,
          business_date,
          received_count,
        })),
    };
  });
}

export async function stockRisk(req: AuthenticatedRequest, days: number) {
  const today = businessDate(new Date(), req.shop!.cutoff_time);
  const start = offset(today, 1 - days);
  const scope = shopScope(req);
  return transaction(async (db, tx) => {
    const stock = new StockRepositories(db, scope, tx);
    const billing = new BillingRepositories(db, scope, tx);
    const locations = await stock.locations.find();
    const records = await stock.counts.find(
      { business_date: { $gte: start, $lte: today } },
      {
        sort: { counted_at: 1, _id: 1 },
      },
    );
    const countsByLocation = groupBy(records, (row) => row.location_id);
    const pairs = [];
    for (const { _id: location_id } of locations) {
      const recent = countsByLocation.get(location_id);
      if (!recent) continue;
      const [prior] = await stock.counts.find(
        { location_id, business_date: { $lt: start } },
        {
          sort: { counted_at: -1, _id: -1 },
          limit: 1,
        },
      );
      const counts = prior ? [prior, ...recent] : recent;
      for (let index = 1; index < counts.length; index++) {
        pairs.push({ first: counts[index - 1]!, last: counts[index]! });
      }
    }
    if (!pairs.length)
      return { days, rows: [], measured_intervals: 0, pending_intervals: 0 };

    const firstAt = pairs.reduce(
      (earliest, pair) =>
        pair.first.counted_at < earliest ? pair.first.counted_at : earliest,
      pairs[0]!.first.counted_at,
    );
    const lastAt = pairs.reduce(
      (latest, pair) =>
        pair.last.counted_at > latest ? pair.last.counted_at : latest,
      pairs[0]!.last.counted_at,
    );
    const firstDay = pairs.map((pair) => pair.first.business_date).sort()[0]!;
    const lines = await stock.countLines.find({
      count_id: {
        $in: [
          ...new Set(pairs.flatMap(({ first, last }) => [first._id, last._id])),
        ],
      },
    });
    const movements = await stock.movements.find({
      created_at: { $gt: firstAt, $lte: lastAt },
    });
    const receipts = movements.flatMap((entry) =>
      entry.restock_session_id ? [entry.restock_session_id] : [],
    );
    const confirmed = await billing.bills.find({
      restock_session_id: { $in: [...new Set(receipts)] },
      status: { $in: [...confirmedBillStatuses] },
    });
    const confirmedIds = new Set(
      confirmed.map((row) => row.restock_session_id),
    );
    const sales = await billing.sales.find({
      business_date: { $gte: firstDay, $lte: today },
      status: "confirmed",
    });
    const saleLines = await billing.saleLines.find({
      sale_id: { $in: sales.map((sale) => sale._id) },
    });
    const linesOfSale = groupBy(saleLines, (row) => row.sale_id);
    const salesByDay = new Map(
      sales.map((sale) => [
        sale.business_date,
        linesOfSale.get(sale._id) ?? [],
      ]),
    );
    const linesOfCount = groupBy(lines, (row) => row.count_id);
    const ledgerByLocation = groupBy(movements, (row) => row.location_id);
    const items = await stock.items.find();
    const byItem = new Map(items.map((item) => [item._id, item]));
    const risks = new Map<
      string,
      {
        item_id: string;
        name: string;
        value_satang: number;
        variance_qty: number;
      }
    >();
    let measured_intervals = 0;
    let pending_intervals = 0;

    for (const { first, last } of pairs) {
      const ledger = (ledgerByLocation.get(first.location_id) ?? []).filter(
        (movement) =>
          movement.created_at > first.counted_at &&
          movement.created_at <= last.counted_at,
      );
      const unconfirmedItems = new Set(
        ledger
          .filter(
            (movement) =>
              movement.type === "RECEIVE" &&
              !confirmedIds.has(movement.restock_session_id),
          )
          .map((movement) => movement.item_id),
      );
      const report = calculatePeriodVariance({
        before: linesOfCount.get(first._id) ?? [],
        after: linesOfCount.get(last._id) ?? [],
        movements: ledger,
        salesDays:
          periodSalesDays(first, last)?.map((day) => ({
            ...day,
            lines: salesByDay.get(day.business_date),
          })) ?? null,
        unconfirmedItems,
        singleLocation: locations.length === 1,
      });
      if (report.rows.some((row) => row.status === "READY"))
        measured_intervals++;
      if (report.status === "PENDING_DATA") pending_intervals++;
      for (const row of report.rows) {
        const item = byItem.get(row.item_id);
        if (!item || row.status !== "READY" || row.variance === 0) continue;
        const risk = risks.get(item._id) ?? {
          item_id: item._id,
          name: item.name,
          value_satang: 0,
          variance_qty: 0,
        };
        risk.variance_qty += Math.abs(row.variance);
        risk.value_satang += Math.abs(row.variance) * item.cost_satang;
        risks.set(item._id, risk);
      }
    }

    const rows = [...risks.values()]
      .sort((a, b) => b.value_satang - a.value_satang)
      .slice(0, 10);
    return { days, rows, measured_intervals, pending_intervals };
  });
}

export async function itemTimeline(
  req: AuthenticatedRequest,
  filter: Filter<Movement>,
) {
  const db = await database();
  const stock = new StockRepositories(db, shopScope(req));
  const identity = new IdentityRepository(db);
  const rows = await stock.movements.find(filter, {
    sort: { created_at: -1, _id: -1 },
    limit: 100,
  });
  const actorIds = [...new Set(rows.map((row) => row.created_by))];
  const users = await Promise.all(actorIds.map((id) => identity.user(id)));
  const actors = new Map(
    users.flatMap((user) =>
      user ? [[user._id, user.display_name] as const] : [],
    ),
  );
  return rows.map(
    ({
      _id,
      item_id,
      type,
      business_date,
      created_at,
      created_by,
      qty_base,
      note,
    }) => ({
      _id,
      item_id,
      type,
      business_date,
      created_at,
      created_by,
      actor: actors.get(created_by) ?? null,
      qty_base,
      note,
    }),
  );
}

export async function platformOverview() {
  const platform = new PlatformRepository(await database());
  const [tenants, shops, users] = await Promise.all([
    platform.listTenants(),
    platform.listShops(),
    platform.listUsers(),
  ]);
  const tenantNames = new Map(
    tenants.map((tenant) => [tenant._id, tenant.name]),
  );
  return {
    totals: {
      tenants: tenants.length,
      shops: shops.length,
      active_shops: shops.filter((shop) => shop.is_active).length,
      users: users.length,
    },
    shops: shops.map(({ _id, name, tenant_id, is_active, go_live_date }) => ({
      _id,
      name,
      tenant: tenantNames.get(tenant_id) ?? null,
      is_active,
      go_live_date,
    })),
  };
}
