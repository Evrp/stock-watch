import type { AuditRecord } from "../audit";
import type { Item, Location, Movement } from "../catalog/documents";
import {
  MutableShopRepository,
  TenantScopedRepository,
  type Db,
  type ShopScope,
  type Tx,
} from "../data";
import type { RestockSession, StockCount, StockCountLine } from "./documents";

export class StockRepositories {
  readonly items;
  readonly locations;
  readonly movements;
  readonly restocks;
  readonly counts;
  readonly countLines;
  readonly audit;

  constructor(db: Db, scope: ShopScope, tx?: Tx) {
    this.items = new TenantScopedRepository<Item>(db, "items", scope, tx);
    this.locations = new TenantScopedRepository<Location>(
      db,
      "locations",
      scope,
      tx,
    );
    this.movements = new TenantScopedRepository<Movement>(
      db,
      "stock_movements",
      scope,
      tx,
    );
    this.restocks = new MutableShopRepository<RestockSession>(
      db,
      "restock_sessions",
      scope,
      tx,
    );
    this.counts = new TenantScopedRepository<StockCount>(
      db,
      "stock_counts",
      scope,
      tx,
    );
    this.countLines = new TenantScopedRepository<StockCountLine>(
      db,
      "stock_count_lines",
      scope,
      tx,
    );
    this.audit = new TenantScopedRepository<AuditRecord>(
      db,
      "audit_logs",
      scope,
      tx,
    );
  }
}
