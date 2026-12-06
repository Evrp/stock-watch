import { Controller, Get, Headers } from "@nestjs/common";
import { Public } from "../auth/access";
import type { Membership, Shop } from "../auth/identity.repository";
import { BillingRepositories } from "../billing/repositories";
import {
  database,
  newId,
  TenantScopedRepository,
  transaction,
  type ShopDocument,
} from "../data";
import { deliverNotifications, enqueueNotification } from "../line/outbox";
import { protectCron } from "../line/webhook";
import { businessDate } from "../stock/business-date";
import { StockRepositories } from "../stock/repositories";

interface CronRun extends ShopDocument {
  kind: "noon_reminders";
  run_date: string;
  created_at: Date;
}

async function prepare(shop: Shop, now: Date) {
  const scope = { shop_id: shop._id, tenant_id: shop.tenant_id };
  const run_date = businessDate(now, "00:00");
  const today = businessDate(now, shop.cutoff_time);
  if (today < shop.go_live_date) return [];
  return transaction(async (db, tx) => {
    const runs = new TenantScopedRepository<CronRun>(
      db,
      "cron_runs",
      scope,
      tx,
    );
    if (await runs.findOne({ kind: "noon_reminders", run_date })) return [];
    await runs.insert({
      _id: newId(),
      kind: "noon_reminders",
      run_date,
      created_at: now,
    });
    const membership = new TenantScopedRepository<Membership>(
      db,
      "memberships",
      scope,
      tx,
    );
    const users = await membership.find();
    const stock = new StockRepositories(db, scope, tx);
    const billing = new BillingRepositories(db, scope, tx);
    const counts = await stock.counts.find({
      business_date: today,
      kind: "PRE_RESTOCK",
    });
    const counted = new Set(counts.map((count) => count.counted_by));
    const restocks = await stock.restocks.find({ status: "submitted" });
    const bills = await billing.bills.find({
      restock_session_id: { $in: restocks.map((entry) => entry._id) },
      status: { $ne: "void" },
    });
    const linked = new Set(bills.map((bill) => bill.restock_session_id));
    const pending = restocks.filter((entry) => !linked.has(entry._id)).length;
    const ids: string[] = [];
    for (const user of users) {
      const reminder =
        user.role === "employee"
          ? !counted.has(user.user_id)
            ? `กรุณานับตู้ก่อนรับของวันนี้ · ${shop.name}`
            : null
          : pending
            ? `${shop.name} มีรายการรับของรอลงบิล ${pending} รายการ`
            : null;
      if (reminder)
        ids.push(
          await enqueueNotification(db, tx, scope, {
            to_user_id: user.user_id,
            recipient_role: user.role,
            dedupe_key: `noon:${shop._id}:${user.user_id}:${run_date}`,
            payload: { type: "text", text: reminder },
          }),
        );
    }
    return ids;
  }).catch((error: unknown) => {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === 11000
    )
      return [];
    throw error;
  });
}

@Controller("cron")
export class NoonController {
  @Public()
  @Get("reminders")
  async noon(@Headers("authorization") authorization?: string) {
    protectCron(authorization);
    const now = new Date();
    const shops = await (
      await database()
    )
      .collection<Shop>("shops")
      .find({ is_active: true })
      .toArray();
    let queued = 0;
    for (const shop of shops) {
      const ids = await prepare(shop, now);
      queued += ids.length;
      await deliverNotifications(ids);
    }
    return { queued };
  }
}
