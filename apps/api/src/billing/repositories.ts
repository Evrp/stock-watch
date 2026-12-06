import {
  MutableShopRepository,
  TenantScopedRepository,
  type Db,
  type ShopScope,
  type Tx,
} from "../data";
import type {
  BillReconciliation,
  PosDailySale,
  PosDailySaleLine,
  PurchaseBill,
  PurchaseBillLine,
} from "./documents";

export class BillingRepositories {
  readonly bills;
  readonly billLines;
  readonly reconciliations;
  readonly sales;
  readonly saleLines;

  constructor(db: Db, scope: ShopScope, tx?: Tx) {
    this.bills = new MutableShopRepository<PurchaseBill>(
      db,
      "purchase_bills",
      scope,
      tx,
    );
    this.billLines = new TenantScopedRepository<PurchaseBillLine>(
      db,
      "purchase_bill_lines",
      scope,
      tx,
    );
    this.reconciliations = new TenantScopedRepository<BillReconciliation>(
      db,
      "bill_reconciliations",
      scope,
      tx,
    );
    this.sales = new MutableShopRepository<PosDailySale>(
      db,
      "pos_daily_sales",
      scope,
      tx,
    );
    this.saleLines = new TenantScopedRepository<PosDailySaleLine>(
      db,
      "pos_daily_sale_lines",
      scope,
      tx,
    );
  }
}
