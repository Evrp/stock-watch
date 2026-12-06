import mongoose from "mongoose";
import { z } from "zod";
import type { PlatformAudit, User } from "./auth/identity.repository";
import { PlatformRepository } from "./catalog/platform.repository";
import { newId, transaction } from "./data";

async function main() {
  const lineUserId = z
    .string()
    .regex(/^U[\da-f]{32}$/i)
    .parse(process.env.SEED_LINE_USER_ID);
  await transaction(async (db, session) => {
    const users = db.collection<User>("users");
    const user = await users.findOne({ line_user_id: lineUserId }, { session });
    if (!user)
      throw new Error(
        "Sign in with the seed LINE user before running this command",
      );
    if (user.role !== "super_admin") {
      await users.updateOne(
        { _id: user._id },
        { $set: { role: "super_admin" } },
        { session },
      );
      await db.collection<PlatformAudit>("platform_audit_logs").insertOne(
        {
          _id: newId(),
          actor_id: user._id,
          action: "BOOTSTRAP_ROLE",
          entity: "user",
          entity_id: user._id,
          before: { role: user.role },
          after: { role: "super_admin" },
          created_at: new Date(),
        },
        { session },
      );
    }
    const repo = new PlatformRepository(db, session);
    const tenantName = "Stockwatch demo";
    const existingTenant = await db
      .collection("tenants")
      .findOne({ name: tenantName }, { session });
    if (existingTenant) return;
    const tenant = await repo.createTenant(user, tenantName);
    await repo.createShop(user, {
      tenant_id: tenant._id,
      name: "ร้านตัวอย่าง",
      cutoff_time: "06:00",
      go_live_date: "2026-01-01",
    });
  });
  console.info("Stockwatch demo tenant and shop are ready");
}

main()
  .catch((error: unknown) => {
    console.error(
      error instanceof z.ZodError
        ? "Set SEED_LINE_USER_ID to a verified LINE user ID"
        : "Seed failed. Check that the database is provisioned and the LINE user has signed in.",
    );
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
