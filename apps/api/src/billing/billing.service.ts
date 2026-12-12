import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import type {
  posDailySaleCreateSchema,
  purchaseBillCreateSchema,
} from "@stockwatch/shared";
import type { z } from "zod";
import type { AuditedRequest } from "../audit";
import { shopScope } from "../auth/access";
import { newId } from "../data";
import { readEnv } from "../env";
import { businessDate } from "../stock/business-date";
import type { RestockSession } from "../stock/documents";
import { verifyPhoto } from "../stock/photos";
import { StockRepositories } from "../stock/repositories";
import { isBackdated, receivedQuantities, reconcileBill } from "./calculations";
import type {
  BillReconciliation,
  PosDailySale,
  PurchaseBill,
} from "./documents";
import { notifyBill } from "../line/bill-notification";
import { BillingRepositories } from "./repositories";

type NewPurchaseBill = z.infer<typeof purchaseBillCreateSchema>;
type NewPosDailySale = z.infer<typeof posDailySaleCreateSchema>;

export const confirmedBillStatuses = [
  "confirmed",
  "matched",
  "mismatch",
] as const;

type ConfirmedBillStatus = (typeof confirmedBillStatuses)[number];

function isConfirmedBill(
  status: PurchaseBill["status"],
): status is ConfirmedBillStatus {
  return (
    status === "confirmed" || status === "matched" || status === "mismatch"
  );
}

export async function billDetails(
  store: BillingRepositories,
  bill: PurchaseBill,
) {
  const lines = await store.billLines.find(
    { bill_id: bill._id },
    { sort: { item_id: 1 } },
  );
  const reconciliation = await store.reconciliations.find(
    { bill_id: bill._id, calc_version: bill.calc_version },
    { sort: { item_id: 1 } },
  );
  return {
    ...bill,
    lines,
    reconciliation,
    total_mismatch_satang: reconciliation.reduce(
      (value, line) => value + line.value_diff_satang,
      0,
    ),
  };
}

export async function saleDetails(
  store: BillingRepositories,
  sale: PosDailySale,
) {
  return {
    ...sale,
    lines: await store.saleLines.find(
      { sale_id: sale._id },
      { sort: { item_id: 1 } },
    ),
  };
}

export class BillingService {
  private readonly store;
  private readonly stock;
  private readonly now = new Date();

  constructor(private readonly req: AuditedRequest) {
    const { db, session } = req.audit;
    const scope = shopScope(req);
    this.store = new BillingRepositories(db, scope, session);
    this.stock = new StockRepositories(db, scope, session);
  }

  private backdated(date: string) {
    const today = businessDate(this.now, this.req.shop!.cutoff_time);
    if (date > today)
      throw new BadRequestException("Business date cannot be in the future");
    return isBackdated(date, today, readEnv().BACKDATE_DAYS);
  }

  private async checkItems(ids: string[]) {
    const items = await this.stock.items.find({
      _id: { $in: ids },
      status: "active",
      kind: { $ne: "category" },
    });
    if (items.length !== ids.length)
      throw new NotFoundException("Item not found");
  }

  private async bill(id: string) {
    const bill = await this.store.bills.findOne({ _id: id });
    if (!bill) throw new NotFoundException("Bill not found");
    return bill;
  }

  private async sale(id: string) {
    const sale = await this.store.sales.findOne({ _id: id });
    if (!sale) throw new NotFoundException("POS summary not found");
    return sale;
  }

  private async restock(id: string) {
    const restock = await this.stock.restocks.findOne({ _id: id });
    if (!restock) throw new NotFoundException("Restock not found");
    return restock;
  }

  private async nextBillNumber(billDate: string) {
    const date = billDate.replaceAll("-", "");
    const scope = shopScope(this.req);
    const counterId = `${scope.shop_id}:${date}`;
    const counter = await this.req.audit.db
      .collection<{ _id: string; value: number }>("bill_counters")
      .findOneAndUpdate(
        { _id: counterId },
        { $inc: { value: 1 } },
        {
          upsert: true,
          returnDocument: "after",
          session: this.req.audit.session,
        },
      );
    if (!counter) throw new ConflictException("Could not reserve invoice number");
    return `INVC${date}-${String(counter.value).padStart(3, "0")}`;
  }

  private async setRestockStatus(
    before: RestockSession,
    status: RestockSession["status"],
  ) {
    const after = await this.stock.restocks.set(
      { _id: before._id, status: before.status },
      { status },
    );
    if (!after) throw new ConflictException("Restock has changed");
    await this.req.audit.record({
      entity: "restock_session",
      entity_id: before._id,
      before,
      after,
    });
  }

  async createBill(input: NewPurchaseBill) {
    const {
      lines,
      restock_session_id,
      replaces_id,
      photo_url: requestedPhoto,
      ...header
    } = input;
    const backdated = this.backdated(header.bill_date);
    const bill_no = await this.nextBillNumber(header.bill_date);
    await this.checkItems(lines.map((line) => line.item_id));

    let calc_version = 1;
    if (replaces_id) {
      const previous = await this.bill(replaces_id);
      if (previous.status !== "void")
        throw new ConflictException("Void the original bill first");
      if (await this.store.bills.findOne({ replaces_id })) {
        throw new ConflictException(
          "The original bill already has a replacement",
        );
      }
      calc_version = previous.calc_version + 1;
    }
    const restock = restock_session_id
      ? await this.restock(restock_session_id)
      : undefined;
    if (restock && restock.status !== "submitted") {
      throw new ConflictException("Restock must be submitted and unreconciled");
    }
    if (
      restock &&
      (await this.store.bills.findOne({
        restock_session_id: restock._id,
        status: { $in: ["draft", ...confirmedBillStatuses] },
      }))
    ) {
      throw new ConflictException("Restock already has a bill");
    }
    if (requestedPhoto && requestedPhoto !== restock?.bill_photo_url) {
      await verifyPhoto(requestedPhoto, this.req.shop!._id, this.req.user._id);
    }
    const photo_url = requestedPhoto ?? restock?.bill_photo_url;
    const bill = await this.store.bills.insert({
      ...header,
      bill_no,
      _id: newId(),
      status: "draft",
      entered_by: this.req.user._id,
      entered_at: this.now,
      backdated,
      calc_version,
      ...(restock_session_id ? { restock_session_id } : {}),
      ...(replaces_id ? { replaces_id } : {}),
      ...(photo_url ? { photo_url } : {}),
    });
    for (const line of lines) {
      await this.store.billLines.insert({
        ...line,
        _id: newId(),
        bill_id: bill._id,
      });
    }
    await this.req.audit.record({
      entity: "purchase_bill",
      entity_id: bill._id,
      before: null,
      after: { ...bill, lines },
    });
    return billDetails(this.store, bill);
  }

  async confirmBill(id: string) {
    const before = await this.bill(id);
    if (isConfirmedBill(before.status)) return billDetails(this.store, before);
    if (before.status === "void") throw new ConflictException("Bill is void");
    const restock = before.restock_session_id
      ? await this.restock(before.restock_session_id)
      : undefined;
    if (restock && restock.status !== "submitted") {
      throw new ConflictException("Restock has already been reconciled");
    }

    const lines = await this.store.billLines.find({ bill_id: id });
    const movements = restock
      ? await this.stock.movements.find({
          restock_session_id: restock._id,
          type: { $in: ["RECEIVE", "ADJUST"] },
        })
      : [];
    const billedOrReceivedIds = [
      ...new Set([
        ...lines.map((line) => line.item_id),
        ...receivedQuantities(movements).keys(),
      ]),
    ];
    const items = await this.stock.items.find({
      _id: { $in: billedOrReceivedIds },
    });
    const costs = new Map(items.map((item) => [item._id, item.cost_satang]));
    if (costs.size !== billedOrReceivedIds.length) {
      throw new ConflictException("Missing catalog item for bill calculation");
    }
    let result;
    try {
      result = reconcileBill(lines, movements, costs);
    } catch (error) {
      if (error instanceof RangeError) {
        throw new ConflictException("Mismatch value exceeds integer precision");
      }
      throw error;
    }
    const reconciliation: BillReconciliation[] = [];
    for (const row of result.rows) {
      reconciliation.push(
        await this.store.reconciliations.insert({
          ...row,
          _id: newId(),
          bill_id: id,
          calc_version: before.calc_version,
          calculated_at: this.now,
        }),
      );
    }
    const after = await this.store.bills.set(
      { _id: id, status: "draft" },
      { status: result.status, confirmed_at: this.now },
    );
    if (!after) throw new ConflictException("Bill has changed");
    await this.req.audit.record({
      entity: "purchase_bill",
      entity_id: id,
      before,
      after: { ...after, reconciliation },
    });
    if (restock) await this.setRestockStatus(restock, result.status);
    await notifyBill(
      this.req,
      after,
      reconciliation,
      items,
      movements,
      result.total_mismatch_satang,
    );
    return {
      ...after,
      lines,
      reconciliation,
      total_mismatch_satang: result.total_mismatch_satang,
    };
  }

  async voidBill(id: string, reason: string) {
    const before = await this.bill(id);
    if (before.status === "void") return billDetails(this.store, before);
    const after = await this.store.bills.set(
      { _id: id, status: before.status },
      { status: "void", voided_at: this.now, void_reason: reason },
    );
    if (!after) throw new ConflictException("Bill has changed");
    await this.req.audit.record({
      entity: "purchase_bill",
      entity_id: id,
      before,
      after,
    });
    if (before.restock_session_id && isConfirmedBill(before.status)) {
      const restock = await this.restock(before.restock_session_id);
      await this.setRestockStatus(restock, "submitted");
    }
    return billDetails(this.store, after);
  }

  async createSale(input: NewPosDailySale) {
    const { business_date, lines } = input;
    const backdated = this.backdated(business_date);
    await this.checkItems(lines.map((line) => line.item_id));
    if (
      await this.store.sales.findOne({
        business_date,
        status: { $in: ["draft", "confirmed"] },
      })
    ) {
      throw new ConflictException(
        "Void the current POS summary before replacing it",
      );
    }

    const [previous] = await this.store.sales.find(
      { business_date, status: "void" },
      { sort: { voided_at: -1, _id: -1 }, limit: 1 },
    );
    const sale = await this.store.sales.insert({
      _id: newId(),
      business_date,
      entered_by: this.req.user._id,
      entered_at: this.now,
      backdated,
      status: "draft",
      ...(previous ? { replaces_id: previous._id } : {}),
    });
    for (const line of lines) {
      await this.store.saleLines.insert({
        ...line,
        _id: newId(),
        sale_id: sale._id,
      });
    }
    await this.req.audit.record({
      entity: "pos_daily_sale",
      entity_id: sale._id,
      before: null,
      after: { ...sale, lines },
    });
    return saleDetails(this.store, sale);
  }

  async confirmSale(id: string) {
    const before = await this.sale(id);
    if (before.status === "confirmed") return saleDetails(this.store, before);
    if (before.status === "void")
      throw new ConflictException("POS summary is void");
    return this.changeSale(before, {
      status: "confirmed",
      confirmed_at: this.now,
    });
  }

  async voidSale(id: string, reason: string) {
    const before = await this.sale(id);
    if (before.status === "void") return saleDetails(this.store, before);
    return this.changeSale(before, {
      status: "void",
      voided_at: this.now,
      void_reason: reason,
    });
  }

  private async changeSale(
    before: PosDailySale,
    fields: Pick<
      PosDailySale,
      "status" | "confirmed_at" | "voided_at" | "void_reason"
    >,
  ) {
    const after = await this.store.sales.set(
      { _id: before._id, status: before.status },
      fields,
    );
    if (!after) throw new ConflictException("POS summary has changed");
    await this.req.audit.record({
      entity: "pos_daily_sale",
      entity_id: before._id,
      before,
      after,
    });
    return saleDetails(this.store, after);
  }
}
