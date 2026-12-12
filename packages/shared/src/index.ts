import { z } from "zod";

export const roleSchema = z.enum(["super_admin", "shop_admin", "employee"]);
export type Role = z.infer<typeof roleSchema>;

export const objectIdSchema = z.string().regex(/^[\da-f]{24}$/);
export const businessDateSchema = z.iso.date();
export const quantitySchema = z.number().int().nonnegative();
export const satangSchema = z.number().int().nonnegative();

export const healthSchema = z.object({ status: z.literal("ok") });
export type Health = z.infer<typeof healthSchema>;

export const membershipRoleSchema = roleSchema.exclude(["super_admin"]);
export type MembershipRole = z.infer<typeof membershipRoleSchema>;

export const lineLoginSchema = z.strictObject({
  id_token: z.string().min(1).max(8192),
});
export const devLoginSchema = z.strictObject({
  username: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[a-zA-Z0-9_-]+$/),
});

export const sessionShopSchema = z.object({
  id: objectIdSchema,
  tenant_id: objectIdSchema,
  name: z.string(),
  role: membershipRoleSchema,
});
export type SessionShop = z.infer<typeof sessionShopSchema>;

export const sessionSchema = z.object({
  user: z.object({
    id: objectIdSchema,
    display_name: z.string(),
    role: z.literal("super_admin").nullable(),
  }),
  shops: z.array(sessionShopSchema),
});
export type Session = z.infer<typeof sessionSchema>;

export const shortNameSchema = z.string().trim().min(1).max(120);
export const cutoffTimeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const packSizeSchema = z.number().int().min(1).max(1000);
export const clientRequestIdSchema = z.uuid();
export const tenantCreateSchema = z.strictObject({ name: shortNameSchema });
export const tenantUpdateSchema = tenantCreateSchema.extend({
  is_active: z.boolean(),
});
export const shopCreateSchema = z.strictObject({
  tenant_id: objectIdSchema,
  name: shortNameSchema,
  go_live_date: businessDateSchema,
  cutoff_time: cutoffTimeSchema,
});
export const shopUpdateSchema = shopCreateSchema
  .omit({ tenant_id: true })
  .extend({ is_active: z.boolean() });
export const membershipUpdateSchema = z.strictObject({
  role: membershipRoleSchema.nullable(),
});
export const csvPreviewSchema = z.strictObject({
  csv: z.string().min(1).max(150_000),
});
export const csvCommitSchema = csvPreviewSchema.extend({
  preview_key: z.string().min(1).max(300),
});
export const itemProposalSchema = z.strictObject({
  name: shortNameSchema,
  pack_size: packSizeSchema,
  client_request_id: clientRequestIdSchema,
});
export const itemUpdateSchema = z
  .strictObject({
    name: shortNameSchema,
    pack_size: packSizeSchema,
    cost_satang: satangSchema.max(100_000_000),
    min_level: quantitySchema.max(1_000_000),
    is_active: z.boolean(),
    status: z.literal("active"),
  })
  .partial()
  .refine((fields) => Object.keys(fields).length > 0);
export const catalogEntryCreateSchema = z.strictObject({
  name: shortNameSchema,
  kind: z.enum(["category", "product"]),
  parent_id: objectIdSchema.nullable(),
  pack_size: packSizeSchema.optional(),
  min_level: quantitySchema.max(1_000_000).optional(),
});
export const catalogEntryUpdateSchema = catalogEntryCreateSchema
  .partial()
  .refine((fields) => Object.keys(fields).length > 0);
export const movementTypeSchema = z.enum([
  "OPENING",
  "RECEIVE",
  "BREAKAGE",
  "ADJUST",
]);
export type MovementType = z.infer<typeof movementTypeSchema>;

const movementQuantitySchema = quantitySchema.min(1).max(1_000_000);
const countLineSchema = z.strictObject({
  item_id: objectIdSchema,
  counted_qty_base: quantitySchema.max(1_000_000),
});
export const countLinesSchema = z
  .array(countLineSchema)
  .min(1)
  .max(500)
  .refine(
    (lines) => new Set(lines.map((line) => line.item_id)).size === lines.length,
  );
export const countKindSchema = z.enum([
  "PRE_RESTOCK",
  "POST_RESTOCK",
  "SHIFT_OPEN",
  "SHIFT_CLOSE",
]);
export type CountKind = z.infer<typeof countKindSchema>;
export const restockStatusSchema = z.enum([
  "open",
  "submitted",
  "matched",
  "mismatch",
]);
export type RestockStatus = z.infer<typeof restockStatusSchema>;
const notesSchema = z.string().trim().max(500);
const reasonSchema = notesSchema.min(1);
const photoUrlSchema = z
  .string()
  .regex(/^\/api\/shops\/[\da-f]{24}\/photos\/[\da-f]{24}\/[\da-f]{24}$/);
const employeeCommand = z.strictObject({
  client_request_id: clientRequestIdSchema,
});

export const startRestockSchema = employeeCommand.extend({
  location_id: objectIdSchema,
  lines: countLinesSchema.optional(),
});
export const restockPhotosSchema = employeeCommand
  .extend({
    bill_photo_url: photoUrlSchema,
    goods_photo_url: photoUrlSchema,
  })
  .refine((input) => input.bill_photo_url !== input.goods_photo_url);
export const receiveSchema = employeeCommand.extend({
  item_id: objectIdSchema,
  qty_base: movementQuantitySchema,
  note: notesSchema.optional(),
});
export const submitRestockSchema = z.discriminatedUnion("skipped_post_count", [
  employeeCommand.extend({
    skipped_post_count: z.literal(false),
    lines: countLinesSchema,
  }),
  employeeCommand.extend({
    skipped_post_count: z.literal(true),
    skip_reason: reasonSchema,
  }),
]);
export const shiftCountSchema = employeeCommand.extend({
  location_id: objectIdSchema,
  lines: countLinesSchema,
  kind: countKindSchema.extract(["SHIFT_OPEN", "SHIFT_CLOSE"]),
});
export const breakageSchema = receiveSchema.extend({
  location_id: objectIdSchema,
  photo_url: photoUrlSchema.optional(),
});
export const openingStockSchema = z.strictObject({
  location_id: objectIdSchema,
  lines: countLinesSchema,
});
export const undoSchema = employeeCommand.extend({ note: reasonSchema });
export const photoTypeSchema = z.enum([
  "image/jpeg",
  "image/png",
  "image/webp",
]);
export const photoSizeLimit = 5 * 1024 * 1024;
export const photoSignSchema = z.strictObject({
  content_type: photoTypeSchema,
  size: z.number().int().min(1).max(photoSizeLimit),
});

export type CountLine = z.infer<typeof countLineSchema>;
export type StartRestock = z.infer<typeof startRestockSchema>;
export type RestockPhotos = z.infer<typeof restockPhotosSchema>;
export type Receive = z.infer<typeof receiveSchema>;
export type SubmitRestock = z.infer<typeof submitRestockSchema>;
export type ShiftCount = z.infer<typeof shiftCountSchema>;
export type Breakage = z.infer<typeof breakageSchema>;
export type Undo = z.infer<typeof undoSchema>;

export const purchaseBillCreateSchema = z.strictObject({
  bill_date: businessDateSchema,
  restock_session_id: objectIdSchema.optional(),
  replaces_id: objectIdSchema.optional(),
  photo_url: photoUrlSchema.optional(),
  lines: z
    .array(
      z.strictObject({
        item_id: objectIdSchema,
        qty_base: movementQuantitySchema,
      }),
    )
    .min(1)
    .max(500)
    .refine(
      (lines) =>
        new Set(lines.map((line) => line.item_id)).size === lines.length,
    ),
});
export const posDailySaleCreateSchema = z.strictObject({
  business_date: businessDateSchema,
  lines: z
    .array(
      z.strictObject({
        item_id: objectIdSchema,
        qty_sold_base: quantitySchema.max(1_000_000),
      }),
    )
    .min(1)
    .max(500)
    .refine(
      (lines) =>
        new Set(lines.map((line) => line.item_id)).size === lines.length,
    ),
});
export const voidRecordSchema = z.strictObject({ reason: reasonSchema });
export const periodVarianceQuerySchema = z.strictObject({
  location_id: objectIdSchema,
  from_count_id: objectIdSchema,
  to_count_id: objectIdSchema,
});
