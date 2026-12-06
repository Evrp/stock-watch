import { randomUUID } from "node:crypto";
import { IdentityRepository } from "../auth/identity.repository";
import {
  database,
  newId,
  TenantScopedRepository,
  type Db,
  type ShopDocument,
  type ShopScope,
  type Tx,
} from "../data";
import { readEnv } from "../env";

interface Notification extends ShopDocument {
  to_user_id: string;
  recipient_role: "shop_admin" | "employee";
  payload: object;
  dedupe_key: string;
  retry_key: string;
  status: "pending" | "sent" | "failed";
  attempts: number;
  due_at: Date;
  created_at: Date;
  sent_at?: Date;
}

export async function enqueueNotification(
  db: Db,
  tx: Tx,
  scope: ShopScope,
  input: Pick<
    Notification,
    "to_user_id" | "recipient_role" | "payload" | "dedupe_key"
  >,
) {
  const repository = new TenantScopedRepository<Notification>(
    db,
    "notification_outbox",
    scope,
    tx,
  );
  const existing = await repository.findOne({ dedupe_key: input.dedupe_key });
  if (existing) return existing._id;
  const now = new Date();
  return (
    await repository.insert({
      ...input,
      _id: newId(),
      retry_key: randomUUID(),
      status: "pending",
      attempts: 0,
      due_at: now,
      created_at: now,
    })
  )._id;
}

export async function deliverNotifications(ids?: string[]) {
  const token = readEnv().LINE_MESSAGING_TOKEN;
  if (!token || ids?.length === 0) return 0;
  const db = await database();
  const collection = db.collection<Notification>("notification_outbox");
  const identity = new IdentityRepository(db);
  const now = new Date();
  const due = await collection
    .find({
      status: "pending",
      due_at: { $lte: now },
      ...(ids ? { _id: { $in: ids } } : {}),
    })
    .sort({ due_at: 1 })
    .limit(ids ? ids.length : 20)
    .toArray();

  await Promise.all(
    due.map(async (candidate) => {
      const filter = {
        _id: candidate._id,
        shop_id: candidate.shop_id,
        tenant_id: candidate.tenant_id,
        status: "pending" as const,
      };
      const row = await collection.findOneAndUpdate(
        { ...filter, due_at: { $lte: now } },
        {
          $inc: { attempts: 1 },
          $set: { due_at: new Date(now.getTime() + 60_000) },
        },
        { returnDocument: "after" },
      );
      if (!row) return;

      const shop = await identity.shop(row.shop_id);
      const member =
        shop?.tenant_id === row.tenant_id
          ? await identity.membership(row.to_user_id, shop)
          : null;
      const user =
        member?.role === row.recipient_role
          ? await identity.user(row.to_user_id)
          : null;
      const expired =
        now.getTime() - row.created_at.getTime() >= 23 * 60 * 60_000;
      const response =
        user && !expired
          ? await fetch("https://api.line.me/v2/bot/message/push", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
                "X-Line-Retry-Key": row.retry_key,
              },
              body: JSON.stringify({
                to: user.line_user_id,
                messages: [row.payload],
              }),
              signal: AbortSignal.timeout(5000),
            }).catch(() => undefined)
          : undefined;
      const accepted =
        response?.ok ||
        (response?.status === 409 &&
          response.headers.has("x-line-accepted-request-id"));
      const permanent =
        response &&
        response.status >= 400 &&
        response.status < 500 &&
        ![408, 429].includes(response.status);
      const update = accepted
        ? { status: "sent" as const, sent_at: new Date() }
        : !user || permanent || expired
          ? { status: "failed" as const }
          : {
              due_at: new Date(
                Date.now() + Math.min(2 ** row.attempts, 60) * 60_000,
              ),
            };
      await collection.updateOne(
        { ...filter, attempts: row.attempts },
        { $set: update },
      );
    }),
  );
  return due.length;
}
