import { ConflictException, NotFoundException } from "@nestjs/common";
import type { AuditRecord } from "../audit";
import type { MembershipRole } from "@stockwatch/shared";
import type {
  Membership,
  PlatformAudit,
  Shop,
  User,
} from "../auth/identity.repository";
import { newId, TenantScopedRepository, type Db, type Tx } from "../data";
import type { Location, Movement, Tenant } from "./documents";

export class PlatformRepository {
  constructor(
    private readonly db: Db,
    private readonly session?: Tx,
  ) {}

  listTenants() {
    return this.db
      .collection<Tenant>("tenants")
      .find({})
      .sort({ name: 1 })
      .toArray();
  }

  listShops() {
    return this.db
      .collection<Shop>("shops")
      .find({})
      .sort({ name: 1 })
      .toArray();
  }

  listUsers() {
    return this.db
      .collection<User>("users")
      .find({})
      .sort({ display_name: 1 })
      .toArray();
  }

  listMemberships(shop: Shop) {
    const memberships = new TenantScopedRepository<Membership>(
      this.db,
      "memberships",
      {
        shop_id: shop._id,
        tenant_id: shop.tenant_id,
      },
    );
    return memberships.find();
  }

  private async audit(
    actor: User,
    action: string,
    entity: string,
    id: string,
    before: unknown,
    after: unknown,
  ) {
    await this.db.collection<PlatformAudit>("platform_audit_logs").insertOne(
      {
        _id: newId(),
        actor_id: actor._id,
        action,
        entity,
        entity_id: id,
        before,
        after,
        created_at: new Date(),
      },
      { session: this.session },
    );
  }

  private async shopAudit(
    actor: User,
    shop: Shop,
    action: string,
    entity: string,
    id: string,
    before: unknown,
    after: unknown,
  ) {
    const log = new TenantScopedRepository<AuditRecord>(
      this.db,
      "audit_logs",
      {
        shop_id: shop._id,
        tenant_id: shop.tenant_id,
      },
      this.session,
    );
    await log.insert({
      _id: newId(),
      actor_id: actor._id,
      action,
      entity,
      entity_id: id,
      before,
      after,
      created_at: new Date(),
    });
  }

  async createTenant(actor: User, name: string) {
    const tenant: Tenant = { _id: newId(), name, is_active: true, version: 0 };
    await this.db
      .collection<Tenant>("tenants")
      .insertOne(tenant, { session: this.session });
    await this.audit(actor, "CREATE", "tenant", tenant._id, null, tenant);
    return tenant;
  }

  async updateTenant(
    actor: User,
    id: string,
    patch: Pick<Tenant, "name" | "is_active">,
  ) {
    const tenants = this.db.collection<Tenant>("tenants");
    const before = await tenants.findOne(
      { _id: id },
      { session: this.session },
    );
    if (!before) throw new NotFoundException();
    if (
      !patch.is_active &&
      (await this.db.collection<Shop>("shops").findOne(
        {
          tenant_id: id,
          is_active: true,
        },
        { session: this.session },
      ))
    )
      throw new ConflictException("Deactivate the tenant's shops first");
    const after = { ...before, ...patch, version: before.version + 1 };
    await tenants.replaceOne({ _id: id }, after, { session: this.session });
    await this.audit(actor, "UPDATE", "tenant", id, before, after);
    return after;
  }

  // Shop lifecycle changes and tenant deactivation must contend on the same record.
  private async lockTenant(id: string) {
    const result = await this.db
      .collection<Tenant>("tenants")
      .updateOne(
        { _id: id, is_active: true },
        { $inc: { version: 1 } },
        { session: this.session },
      );
    if (!result.matchedCount)
      throw new NotFoundException("Active tenant required");
  }

  async createShop(
    actor: User,
    input: Pick<Shop, "tenant_id" | "name" | "go_live_date" | "cutoff_time">,
  ) {
    await this.lockTenant(input.tenant_id);
    const shop: Shop = {
      ...input,
      _id: newId(),
      timezone: "Asia/Bangkok",
      is_active: true,
    };
    await this.db
      .collection<Shop>("shops")
      .insertOne(shop, { session: this.session });
    const scope = { shop_id: shop._id, tenant_id: shop.tenant_id };
    const locations = new TenantScopedRepository<Location>(
      this.db,
      "locations",
      scope,
      this.session,
    );
    const location = await locations.insert({ _id: newId(), name: "ตู้หลัก" });
    await this.shopAudit(actor, shop, "CREATE", "shop", shop._id, null, shop);
    await this.shopAudit(
      actor,
      shop,
      "CREATE",
      "location",
      location._id,
      null,
      location,
    );
    return shop;
  }

  async updateShop(
    actor: User,
    id: string,
    patch: Pick<Shop, "name" | "go_live_date" | "cutoff_time" | "is_active">,
  ) {
    const shops = this.db.collection<Shop>("shops");
    const before = await shops.findOne({ _id: id }, { session: this.session });
    if (!before) throw new NotFoundException();
    if (patch.is_active && !before.is_active)
      await this.lockTenant(before.tenant_id);
    if (patch.go_live_date !== before.go_live_date) {
      const scope = { shop_id: id, tenant_id: before.tenant_id };
      const movements = new TenantScopedRepository<Movement>(
        this.db,
        "stock_movements",
        scope,
        this.session,
      );
      if (await movements.findOne({}))
        throw new ConflictException(
          "Go-live date is locked after the first movement",
        );
    }
    const after = { ...before, ...patch };
    await shops.replaceOne({ _id: id }, after, { session: this.session });
    await this.shopAudit(actor, after, "UPDATE", "shop", id, before, after);
    return after;
  }

  async assignMembership(
    actor: User,
    shop: Shop,
    userId: string,
    role: MembershipRole | null,
  ) {
    const user = await this.db
      .collection<User>("users")
      .findOne({ _id: userId }, { session: this.session });
    if (!user) throw new NotFoundException();
    if (user.role === "super_admin")
      throw new ConflictException(
        "Platform administrators do not need shop memberships",
      );

    const collection = this.db.collection<Membership>("memberships");
    const key = {
      shop_id: shop._id,
      tenant_id: shop.tenant_id,
      user_id: userId,
    };
    const before = await collection.findOne(key, { session: this.session });
    if ((before?.role ?? null) === role) return before;
    const after = role ? { ...key, _id: before?._id ?? newId(), role } : null;
    if (after)
      await collection.replaceOne(key, after, {
        session: this.session,
        upsert: true,
      });
    else await collection.deleteOne(key, { session: this.session });
    await this.shopAudit(
      actor,
      shop,
      role ? "ASSIGN" : "REVOKE",
      "membership",
      before?._id ?? after!._id,
      before,
      after,
    );
    return after;
  }
}
