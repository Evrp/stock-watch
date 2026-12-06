import { randomUUID } from "node:crypto";
import {
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import {
  csvCommitSchema,
  csvPreviewSchema,
  itemProposalSchema,
  itemUpdateSchema,
  objectIdSchema,
} from "@stockwatch/shared";
import { AuditMutation, type AuditedRequest } from "../audit";
import { Roles, shopScope, type AuthenticatedRequest } from "../auth/access";
import {
  database,
  MutableShopRepository,
  newId,
  TenantScopedRepository,
} from "../data";
import { readEnv } from "../env";
import { validate } from "../validation";
import type { Item, Location, Movement } from "./documents";
import {
  createPreviewKey,
  normalizeName,
  readItemCsv,
  validPreviewKey,
} from "./items-csv";

const newItemDefaults = { base_unit: "bottle", is_active: true } as const;

@Controller("shops/:shopId/items")
export class ItemsController {
  @Get()
  async items(@Req() req: AuthenticatedRequest) {
    const repository = new TenantScopedRepository<Item>(
      await database(),
      "items",
      shopScope(req),
    );
    const options = { sort: { name: 1 as const } };
    if (req.shopRole !== "employee") return repository.find({}, options);

    const items = await repository.find(
      {
        is_active: true,
        $or: [
          { status: "active" },
          { status: "pending", proposed_by: req.user._id },
        ],
      },
      options,
    );
    return items.map(
      ({ _id, name, base_unit, pack_size, min_level, is_active, status }) => ({
        _id,
        name,
        base_unit,
        pack_size,
        min_level,
        is_active,
        status,
      }),
    );
  }

  @Roles("employee")
  @AuditMutation("PROPOSE", true)
  @Post("propose")
  async propose(@Req() req: AuditedRequest, @Body() body: unknown) {
    const input = validate(itemProposalSchema, body);
    const repository = new TenantScopedRepository<Item>(
      req.audit.db,
      "items",
      shopScope(req),
      req.audit.session,
    );
    const normalized_name = normalizeName(input.name);
    if (await repository.findOne({ normalized_name }))
      throw new ConflictException("Item already exists");
    const item = await repository.insert({
      ...input,
      ...newItemDefaults,
      _id: newId(),
      normalized_name,
      min_level: 0,
      cost_satang: 0,
      status: "pending",
      proposed_by: req.user._id,
    });
    await req.audit.record({
      entity: "item",
      entity_id: item._id,
      before: null,
      after: item,
    });
    return {
      _id: item._id,
      name: item.name,
      status: item.status,
      ref: item._id.slice(-8).toUpperCase(),
      created_at: new Date(),
    };
  }

  @Roles("shop_admin", "super_admin")
  @AuditMutation("UPDATE")
  @Patch(":itemId")
  async update(
    @Req() req: AuditedRequest,
    @Param("itemId") id: string,
    @Body() body: unknown,
  ) {
    const itemId = validate(objectIdSchema, id);
    const patch = validate(itemUpdateSchema, body);
    const repository = new MutableShopRepository<Item>(
      req.audit.db,
      "items",
      shopScope(req),
      req.audit.session,
    );
    const before = await repository.findOne({ _id: itemId });
    if (!before) throw new NotFoundException();
    const normalized_name = patch.name
      ? normalizeName(patch.name)
      : before.normalized_name;
    if (
      normalized_name !== before.normalized_name &&
      (await repository.findOne({ normalized_name }))
    ) {
      throw new ConflictException("Item already exists");
    }
    const after = await repository.set(
      { _id: itemId },
      { ...patch, normalized_name },
    );
    await req.audit.record({
      entity: "item",
      entity_id: itemId,
      before,
      after,
    });
    return after;
  }

  @Roles("super_admin")
  @Post("import/preview")
  async preview(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const { csv } = validate(csvPreviewSchema, body);
    const { rows, errors } = readItemCsv(csv);
    const repository = new TenantScopedRepository<Item>(
      await database(),
      "items",
      shopScope(req),
    );
    const existing = await repository.find({
      normalized_name: { $in: rows.map((row) => normalizeName(row.name)) },
    });
    errors.push(...existing.map((item) => `มีสินค้า ${item.name} อยู่แล้ว`));
    const preview_key = errors.length
      ? null
      : createPreviewKey(
          csv,
          req.shop!._id,
          req.user._id,
          readEnv().JWT_SECRET,
        );
    return { rows, errors, preview_key };
  }

  @Roles("super_admin")
  @AuditMutation("IMPORT")
  @Post("import/commit")
  async commit(@Req() req: AuditedRequest, @Body() body: unknown) {
    const { csv, preview_key } = validate(csvCommitSchema, body);
    const scope = shopScope(req);
    if (
      !validPreviewKey(
        preview_key,
        csv,
        scope.shop_id,
        req.user._id,
        readEnv().JWT_SECRET,
      )
    ) {
      throw new ConflictException("Generate a new preview");
    }
    const { rows, errors } = readItemCsv(csv);
    if (errors.length) throw new ConflictException("Invalid CSV preview");
    const { db, session } = req.audit;
    const items = new TenantScopedRepository<Item>(db, "items", scope, session);
    const locations = new TenantScopedRepository<Location>(
      db,
      "locations",
      scope,
      session,
    );
    const movements = new TenantScopedRepository<Movement>(
      db,
      "stock_movements",
      scope,
      session,
    );
    const location = await locations.findOne({});
    if (!location)
      throw new ConflictException("Shop needs a default stock location");

    for (const { opening_qty, ...input } of rows) {
      const normalized_name = normalizeName(input.name);
      if (await items.findOne({ normalized_name }))
        throw new ConflictException("Item already exists");
      const item = await items.insert({
        ...input,
        ...newItemDefaults,
        _id: newId(),
        normalized_name,
        status: "active",
      });
      await req.audit.record({
        entity: "item",
        entity_id: item._id,
        before: null,
        after: item,
      });

      if (opening_qty > 0) {
        const movement = await movements.insert({
          _id: newId(),
          item_id: item._id,
          location_id: location._id,
          type: "OPENING",
          qty_base: opening_qty,
          business_date: req.shop!.go_live_date,
          photo_urls: [],
          note: "CSV opening stock",
          client_request_id: randomUUID(),
          created_by: req.user._id,
          created_at: new Date(),
        });
        await req.audit.record({
          entity: "stock_movement",
          entity_id: movement._id,
          before: null,
          after: movement,
        });
      }
    }
    return { imported: rows.length };
  }
}
