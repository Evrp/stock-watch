import { ConflictException, NotFoundException } from "@nestjs/common";
import type { periodVarianceQuerySchema } from "@stockwatch/shared";
import type { z } from "zod";
import { type AuthenticatedRequest, shopScope } from "../auth/access";
import { transaction } from "../data";
import { StockRepositories } from "../stock/repositories";
import { confirmedBillStatuses } from "./billing.service";
import {
  calculatePeriodVariance,
  calculateReceiveCheck,
  periodSalesDays,
} from "./calculations";
import { BillingRepositories } from "./repositories";

export function receiveVariance(req: AuthenticatedRequest, sessionId: string) {
  return transaction(async (db, tx) => {
    const stock = new StockRepositories(db, shopScope(req), tx);
    const restock = await stock.restocks.findOne({ _id: sessionId });
    if (!restock) throw new NotFoundException();
    const before = restock.pre_count_id
      ? await stock.countLines.find({ count_id: restock.pre_count_id })
      : [];
    const after = restock.post_count_id
      ? await stock.countLines.find({ count_id: restock.post_count_id })
      : undefined;
    const movements = await stock.movements.find({
      restock_session_id: sessionId,
    });
    return {
      session_id: sessionId,
      ...calculateReceiveCheck(before, after, movements),
    };
  });
}

export function periodVariance(
  req: AuthenticatedRequest,
  query: z.infer<typeof periodVarianceQuerySchema>,
) {
  return transaction(async (db, tx) => {
    const scope = shopScope(req);
    const stock = new StockRepositories(db, scope, tx);
    const billing = new BillingRepositories(db, scope, tx);
    const { location_id, from_count_id, to_count_id } = query;
    const first = await stock.counts.findOne({
      _id: from_count_id,
      location_id,
    });
    const last = await stock.counts.findOne({ _id: to_count_id, location_id });
    if (!first || !last) throw new NotFoundException();

    const [next] = await stock.counts.find(
      {
        location_id,
        $or: [
          { counted_at: { $gt: first.counted_at } },
          { counted_at: first.counted_at, _id: { $gt: first._id } },
        ],
      },
      { sort: { counted_at: 1, _id: 1 }, limit: 1 },
    );
    if (next?._id !== last._id)
      throw new ConflictException("Select consecutive counts");

    const before = await stock.countLines.find({ count_id: first._id });
    const after = await stock.countLines.find({ count_id: last._id });
    const movements = await stock.movements.find({
      location_id,
      created_at: { $gt: first.counted_at, $lte: last.counted_at },
    });
    const receipts = movements.filter((row) => row.type === "RECEIVE");
    const sessionIds = receipts.flatMap((row) =>
      row.restock_session_id ? [row.restock_session_id] : [],
    );
    const confirmed = await billing.bills.find({
      restock_session_id: { $in: sessionIds },
      status: { $in: [...confirmedBillStatuses] },
    });
    const confirmedSessionIds = new Set(
      confirmed.map((bill) => bill.restock_session_id),
    );
    const unconfirmedItems = new Set(
      receipts
        .filter((row) => !confirmedSessionIds.has(row.restock_session_id))
        .map((row) => row.item_id),
    );

    const days = periodSalesDays(first, last);
    const sales = days?.length
      ? await billing.sales.find({
          business_date: { $in: days.map((day) => day.business_date) },
          status: "confirmed",
        })
      : [];
    const saleLines = await billing.saleLines.find({
      sale_id: { $in: sales.map((sale) => sale._id) },
    });
    const salesByDay = new Map(
      sales.map((sale) => [
        sale.business_date,
        saleLines.filter((line) => line.sale_id === sale._id),
      ]),
    );
    const locations = await stock.locations.find({}, { limit: 2 });
    const result = calculatePeriodVariance({
      before,
      after,
      movements,
      unconfirmedItems,
      salesDays:
        days?.map((day) => ({
          ...day,
          lines: salesByDay.get(day.business_date),
        })) ?? null,
      singleLocation: locations.length === 1,
    });
    return { location_id, from_count_id, to_count_id, ...result };
  });
}
