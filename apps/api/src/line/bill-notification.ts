import type { AuditedRequest } from "../audit";
import { shopScope } from "../auth/access";
import {
  IdentityRepository,
  type Membership,
} from "../auth/identity.repository";
import type { BillReconciliation, PurchaseBill } from "../billing/documents";
import type { Item, Movement } from "../catalog/documents";
import { TenantScopedRepository } from "../data";
import { readEnv } from "../env";
import { billFlex } from "./flex/bill";
import { deliverNotifications, enqueueNotification } from "./outbox";

export async function notifyBill(
  req: AuditedRequest,
  bill: PurchaseBill,
  rows: BillReconciliation[],
  items: Item[],
  movements: Movement[],
  mismatchSatang: number,
) {
  const env = readEnv();
  if (!env.LINE_LIFF_URL && !env.APP_ORIGIN) return;
  const scope = shopScope(req);
  const { db, session } = req.audit;
  const members = await new TenantScopedRepository<Membership>(
    db,
    "memberships",
    scope,
    session,
  ).find({ role: "shop_admin" });
  const first = movements
    .filter((row) => row.type === "RECEIVE")
    .sort((a, b) => a.created_at.getTime() - b.created_at.getTime())[0];
  const receivedBy =
    first && (await new IdentityRepository(db, session).user(first.created_by));
  const itemNames = new Map(items.map((item) => [item._id, item.name]));
  const base = (env.LINE_LIFF_URL ?? env.APP_ORIGIN)!.replace(/\/$/, "");
  const payload = billFlex({
    bill: bill.bill_no,
    receiver: first
      ? { name: receivedBy?.display_name ?? "ไม่ทราบชื่อ", at: first.created_at }
      : undefined,
    items: rows.map((row) => ({
      name: itemNames.get(row.item_id) ?? row.item_id,
      diff: row.diff,
      received: row.received_qty,
    })),
    mismatchSatang,
    url: `${base}/shops/${scope.shop_id}/bills/${bill._id}`,
  });
  const ids: string[] = [];
  for (const member of members) {
    ids.push(
      await enqueueNotification(db, session, scope, {
        to_user_id: member.user_id,
        recipient_role: "shop_admin",
        payload,
        dedupe_key: `bill:${bill._id}:${bill.calc_version}:${member.user_id}`,
      }),
    );
  }
  req.audit.afterCommit(() => deliverNotifications(ids));
}
