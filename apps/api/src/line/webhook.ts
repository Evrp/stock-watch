import { createHmac, timingSafeEqual } from "node:crypto";
import {
  ForbiddenException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { z } from "zod";
import { IdentityRepository, type User } from "../auth/identity.repository";
import { database } from "../data";
import { readEnv } from "../env";
import { validate } from "../validation";

const webhookSchema = z.object({
  events: z
    .array(
      z.object({
        webhookEventId: z.string().regex(/^[A-Z0-9]{26}$/),
        type: z.string(),
        source: z
          .object({
            userId: z
              .string()
              .regex(/^U[0-9a-f]{32}$/i)
              .optional(),
          })
          .optional(),
      }),
    )
    .max(100),
});

export function validSignature(raw: Buffer, signature: string, secret: string) {
  const expected = createHmac("sha256", secret).update(raw).digest("base64");
  const supplied = Buffer.from(signature);
  return (
    supplied.length === expected.length &&
    timingSafeEqual(supplied, Buffer.from(expected))
  );
}

export function protectCron(authorization: string | undefined) {
  const secret = readEnv().CRON_SECRET;
  if (!secret) throw new ServiceUnavailableException();
  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(authorization ?? "");
  if (
    supplied.length !== expected.length ||
    !timingSafeEqual(supplied, expected)
  )
    throw new ForbiddenException();
}

export async function handleWebhook(
  raw: Buffer | undefined,
  signature: string | undefined,
  body: unknown,
) {
  const secret = readEnv().LINE_MESSAGING_SECRET;
  if (!secret) throw new ServiceUnavailableException();
  if (!raw || !signature || !validSignature(raw, signature, secret))
    throw new ForbiddenException();
  const { events } = validate(webhookSchema, body);
  if (!events.length) return;
  const db = await database();
  const records = db.collection<{
    _id: string;
    processed_at?: Date;
    lease_until: Date;
  }>("line_webhook_events");
  for (const event of events) {
    const now = new Date();
    const lease = new Date(now.getTime() + 60_000);
    const id = event.webhookEventId;
    const inserted = await records.updateOne(
      { _id: id },
      { $setOnInsert: { lease_until: new Date(0) } },
      { upsert: true },
    );
    if (
      !inserted.upsertedCount &&
      (await records.findOne({ _id: id, processed_at: { $exists: true } }))
    )
      continue;
    const claim = await records.updateOne(
      { _id: id, processed_at: { $exists: false }, lease_until: { $lte: now } },
      { $set: { lease_until: lease } },
    );
    if (!claim.modifiedCount) throw new ServiceUnavailableException();
    try {
      if (
        event.source?.userId &&
        ["follow", "message", "postback"].includes(event.type)
      ) {
        await linkMenuForUser(event.source.userId);
      }
      await records.updateOne(
        { _id: id, lease_until: lease },
        { $set: { processed_at: new Date() } },
      );
    } catch (error) {
      await records.updateOne(
        { _id: id, lease_until: lease },
        { $set: { lease_until: new Date(0) } },
      );
      throw error;
    }
  }
}

export async function linkMenuForUser(lineUserId: string) {
  const env = readEnv();
  if (
    !env.LINE_MESSAGING_TOKEN ||
    !env.LINE_EMPLOYEE_RICH_MENU_ID ||
    !env.LINE_ADMIN_RICH_MENU_ID
  )
    return;
  const db = await database();
  const user = await db
    .collection<User>("users")
    .findOne({ line_user_id: lineUserId });
  if (!user) return;
  const session = await new IdentityRepository(db).sessionFor(user);
  const menu =
    user.role === "super_admin"
      ? undefined
      : session.shops.some((shop) => shop.role === "shop_admin")
        ? env.LINE_ADMIN_RICH_MENU_ID
        : session.shops.length
          ? env.LINE_EMPLOYEE_RICH_MENU_ID
          : undefined;
  const base = `https://api.line.me/v2/bot/user/${encodeURIComponent(lineUserId)}/richmenu`;
  const response = await fetch(menu ? `${base}/${menu}` : base, {
    method: menu ? "POST" : "DELETE",
    headers: { Authorization: `Bearer ${env.LINE_MESSAGING_TOKEN}` },
    signal: AbortSignal.timeout(4000),
  }).catch(() => undefined);
  if (!response?.ok && !(!menu && response?.status === 404))
    throw new ServiceUnavailableException();
}
