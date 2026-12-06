import type { MembershipRole, Session, SessionShop } from "@stockwatch/shared";
import {
  database,
  newId,
  transaction,
  type Db,
  type Document,
  type Tx,
} from "../data";

export interface User extends Document {
  line_user_id: string;
  display_name: string;
  role: "super_admin" | null;
}

export interface Shop extends Document {
  tenant_id: string;
  name: string;
  timezone: "Asia/Bangkok";
  cutoff_time: string;
  go_live_date: string;
  is_active: boolean;
  write_version?: number;
}

export interface Membership extends Document {
  user_id: string;
  shop_id: string;
  tenant_id: string;
  role: MembershipRole;
}

export interface PlatformAudit extends Document {
  actor_id: string;
  action: string;
  entity: string;
  entity_id: string;
  before: unknown;
  after: unknown;
  created_at: Date;
}

export class IdentityRepository {
  constructor(
    private readonly db: Db,
    private readonly session?: Tx,
  ) {}

  user(id: string) {
    return this.db
      .collection<User>("users")
      .findOne({ _id: id }, { session: this.session });
  }

  shop(id: string) {
    return this.db
      .collection<Shop>("shops")
      .findOne({ _id: id, is_active: true }, { session: this.session });
  }

  lockActiveShop(shop: Shop) {
    return this.db
      .collection<Shop>("shops")
      .findOneAndUpdate(
        { _id: shop._id, tenant_id: shop.tenant_id, is_active: true },
        { $inc: { write_version: 1 } },
        { session: this.session, returnDocument: "after" },
      );
  }

  membership(userId: string, shop: Shop) {
    return this.db.collection<Membership>("memberships").findOne(
      {
        user_id: userId,
        shop_id: shop._id,
        tenant_id: shop.tenant_id,
      },
      { session: this.session },
    );
  }

  async sessionFor(user: User): Promise<Session> {
    const memberships = await this.db
      .collection<Membership>("memberships")
      .find({ user_id: user._id }, { session: this.session })
      .toArray();
    const shops = await this.db
      .collection<Shop>("shops")
      .find(
        {
          _id: { $in: memberships.map((membership) => membership.shop_id) },
          is_active: true,
        },
        { session: this.session, sort: { name: 1 } },
      )
      .toArray();

    const authorizedShops = shops.flatMap((shop): SessionShop[] => {
      const membership = memberships.find(
        (entry) =>
          entry.shop_id === shop._id && entry.tenant_id === shop.tenant_id,
      );
      return membership
        ? [
            {
              id: shop._id,
              tenant_id: shop.tenant_id,
              name: shop.name,
              role: membership.role,
            },
          ]
        : [];
    });
    return {
      user: { id: user._id, display_name: user.display_name, role: user.role },
      shops: authorizedShops,
    };
  }
}

export async function identityRepository() {
  return new IdentityRepository(await database());
}

export async function registerLineLogin(lineId: string, name: string) {
  return transaction(async (db, session) => {
    const users = db.collection<User>("users");
    const existing = await users.findOne({ line_user_id: lineId }, { session });
    if (existing?.display_name === name) return existing;
    const after: User = existing
      ? { ...existing, display_name: name }
      : { _id: newId(), line_user_id: lineId, display_name: name, role: null };

    if (existing) {
      await users.updateOne(
        { _id: after._id },
        { $set: { display_name: name } },
        { session },
      );
    } else {
      await users.insertOne(after, { session });
    }
    await db.collection<PlatformAudit>("platform_audit_logs").insertOne(
      {
        _id: newId(),
        actor_id: after._id,
        action: existing ? "PROFILE_SYNC" : "REGISTER",
        entity: "user",
        entity_id: after._id,
        before: existing ? { display_name: existing.display_name } : null,
        after: { display_name: name },
        created_at: new Date(),
      },
      { session },
    );
    return after;
  }).catch(async (error: unknown) => {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 11000
    ) {
      const db = await database();
      const user = await db
        .collection<User>("users")
        .findOne({ line_user_id: lineId });
      if (user) return user;
    }
    throw error;
  });
}
