import type { mongo } from "mongoose";
import type { Db } from "./data";

const indexes: Record<string, mongo.IndexDescription[]> = {
  tenants: [],
  shops: [{ key: { tenant_id: 1, name: 1 } }],
  users: [{ key: { line_user_id: 1 }, unique: true }],
  memberships: [
    { key: { user_id: 1, shop_id: 1 }, unique: true },
    { key: { shop_id: 1, role: 1 } },
  ],
  platform_audit_logs: [{ key: { created_at: -1 } }],
  locations: [{ key: { shop_id: 1, name: 1 }, unique: true }],
  items: [
    { key: { shop_id: 1, normalized_name: 1 }, unique: true },
    {
      key: { shop_id: 1, proposed_by: 1, client_request_id: 1 },
      unique: true,
      partialFilterExpression: { client_request_id: { $exists: true } },
    },
  ],
  stock_movements: [
    { key: { shop_id: 1, business_date: 1 } },
    { key: { client_request_id: 1 }, unique: true },
    { key: { shop_id: 1, restock_session_id: 1 } },
    { key: { shop_id: 1, location_id: 1, created_at: 1 } },
    {
      key: { shop_id: 1, reverses_id: 1 },
      unique: true,
      partialFilterExpression: { reverses_id: { $exists: true } },
    },
  ],
  restock_sessions: [
    { key: { shop_id: 1, business_date: 1 } },
    {
      key: { shop_id: 1, started_by: 1, location_id: 1 },
      unique: true,
      partialFilterExpression: { status: "open" },
    },
  ],
  stock_counts: [
    { key: { shop_id: 1, business_date: 1, location_id: 1 } },
    { key: { shop_id: 1, location_id: 1, counted_at: 1, _id: 1 } },
  ],
  stock_count_lines: [
    { key: { shop_id: 1, count_id: 1, item_id: 1 }, unique: true },
  ],
  purchase_bills: [
    { key: { shop_id: 1, bill_date: -1 } },
    {
      key: { shop_id: 1, restock_session_id: 1 },
      unique: true,
      partialFilterExpression: {
        restock_session_id: { $exists: true },
        status: { $in: ["draft", "confirmed", "matched", "mismatch"] },
      },
    },
    {
      key: { shop_id: 1, replaces_id: 1 },
      unique: true,
      partialFilterExpression: { replaces_id: { $exists: true } },
    },
  ],
  purchase_bill_lines: [
    { key: { shop_id: 1, bill_id: 1, item_id: 1 }, unique: true },
  ],
  bill_counters: [],
  bill_reconciliations: [
    {
      key: { shop_id: 1, bill_id: 1, calc_version: 1, item_id: 1 },
      unique: true,
    },
  ],
  pos_daily_sales: [
    {
      key: { shop_id: 1, business_date: 1 },
      unique: true,
      partialFilterExpression: {
        status: { $in: ["draft", "confirmed"] },
      },
    },
  ],
  pos_daily_sale_lines: [
    { key: { shop_id: 1, sale_id: 1, item_id: 1 }, unique: true },
  ],
  notification_outbox: [
    { key: { dedupe_key: 1 }, unique: true },
    { key: { status: 1, due_at: 1 } },
  ],
  line_webhook_events: [],
  cron_runs: [{ key: { shop_id: 1, kind: 1, run_date: 1 }, unique: true }],
  rate_limit_buckets: [{ key: { expires_at: 1 }, expireAfterSeconds: 0 }],
  employee_requests: [],
  audit_logs: [{ key: { shop_id: 1, tenant_id: 1, created_at: -1, _id: -1 } }],
};

export async function installIndexes(db: Db) {
  for (const [name, collectionIndexes] of Object.entries(indexes)) {
    await db.createCollection(name).catch((error: unknown) => {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === 48
      )
        return;
      throw error;
    });
    if (collectionIndexes.length)
      await db.collection(name).createIndexes(collectionIndexes);
  }
}
