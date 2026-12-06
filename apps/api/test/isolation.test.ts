import { createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { createRequire } from "node:module";
import { sessionSchema } from "@stockwatch/shared";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import mongoose, { type mongo } from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AuditRecord } from "../src/audit";
import type { Membership, Shop, User } from "../src/auth/identity.repository";
import type { Item, Location, Movement } from "../src/catalog/documents";
import type {
  RestockSession,
  StockCount,
  StockCountLine,
} from "../src/stock/documents";
import type { ShopDocument } from "../src/data";

const requireBuilt = createRequire(import.meta.url);
const { createApp } = requireBuilt(
  "../dist/app.js",
) as typeof import("../src/app");
const { mongoConnection } = requireBuilt(
  "../dist/database.js",
) as typeof import("../src/database");
const { TenantScopedRepository } = requireBuilt(
  "../dist/data.js",
) as typeof import("../src/data");
const { installIndexes } = requireBuilt(
  "../dist/indexes.js",
) as typeof import("../src/indexes");

const originalFetch = globalThis.fetch;
const itemA = "e".repeat(24);
const locationA = "f".repeat(24);
const shopA = "a".repeat(24);
const shopB = "b".repeat(24);
const tenantA = "1".repeat(24);
const tenantB = "2".repeat(24);
const adminA = "3".repeat(24);
const employeeA = "4".repeat(24);
const ownerB = "5".repeat(24);
const superUser = "0".repeat(24);
const channelId = "1234567890";
const shopPath = (id: string) => `/api/shops/${id}`;
const auditPath = (id: string) => `${shopPath(id)}/audit`;

let storage: ReturnType<typeof createServer>;
let replSet: MongoMemoryReplSet | undefined;
let db: mongo.Db;
let runtime: Awaited<ReturnType<typeof createApp>>;
let admin: ReturnType<typeof request.agent>;
let employee: ReturnType<typeof request.agent>;
let platformAdmin: ReturnType<typeof request.agent>;
let otherAdmin: ReturnType<typeof request.agent>;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, dbName: "stockwatch" },
  });
  const uri = replSet.getUri("stockwatch");
  vi.stubEnv("MONGODB_URI", uri);
  vi.stubEnv("LINE_LOGIN_CHANNEL_ID", channelId);
  vi.stubEnv("JWT_SECRET", "local-test-secret-repeat-only-for-tests");
  vi.stubEnv("APP_ORIGIN", "http://localhost:5173");
  const [connection, concurrent] = await Promise.all([
    mongoConnection(uri),
    mongoConnection(uri),
  ]);
  expect(concurrent).toBe(connection);
  db = connection.db!;
  await installIndexes(db);

  const photos = new Map<string, { type: string; size: number }>();
  storage = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    if (req.method === "PUT") {
      if (req.headers["if-none-match"] !== "*" || photos.has(path)) {
        res.writeHead(412).end();
        return;
      }
      let size = 0;
      for await (const chunk of req) size += (chunk as Buffer).length;
      photos.set(path, { type: req.headers["content-type"] ?? "", size });
      res.writeHead(200).end();
      return;
    }
    const photo = photos.get(path);
    if (!photo) res.writeHead(404).end();
    else
      res
        .writeHead(200, {
          "Content-Type": photo.type,
          "Content-Length": photo.size,
        })
        .end();
  }).listen(0, "127.0.0.1");
  await once(storage, "listening");
  const address = storage.address();
  if (!address || typeof address === "string")
    throw new Error("S3 test port unavailable");
  vi.stubEnv("AWS_REGION", "ap-southeast-1");
  vi.stubEnv("AWS_ACCESS_KEY_ID", "test-s3-access-key");
  vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test-s3-secret-key");
  vi.stubEnv("S3_BUCKET", "stockwatch-integration");
  vi.stubEnv("S3_ENDPOINT", `http://127.0.0.1:${address.port}`);

  await db.collection<Item>("items").insertOne({
    _id: itemA,
    shop_id: shopA,
    tenant_id: tenantA,
    name: "Juice",
    normalized_name: "juice",
    pack_size: 24,
    base_unit: "bottle",
    cost_satang: 900,
    min_level: 1,
    status: "active",
    is_active: true,
  });
  await db.collection<Location>("locations").insertOne({
    _id: locationA,
    shop_id: shopA,
    tenant_id: tenantA,
    name: "Fridge",
  });
  const shops = [
    { _id: shopA, tenant_id: tenantA, name: "A" },
    { _id: shopB, tenant_id: tenantB, name: "B" },
  ];
  await db.collection<Shop>("shops").insertMany(
    shops.map((shop) => ({
      ...shop,
      timezone: "Asia/Bangkok",
      cutoff_time: "06:00",
      go_live_date: "2026-01-01",
      is_active: true,
    })),
  );
  const users = [
    { id: adminA, name: "Admin A" },
    { id: employeeA, name: "Employee A" },
    { id: ownerB, name: "Admin B" },
    { id: superUser, name: "Platform Admin" },
  ];
  await db.collection<User>("users").insertMany(
    users.map(({ id, name }) => ({
      _id: id,
      display_name: name,
      line_user_id: `U${id.padStart(32, "0")}`,
      role: id === superUser ? "super_admin" : null,
    })),
  );
  await db.collection<Membership>("memberships").insertMany([
    {
      _id: "6".repeat(24),
      user_id: adminA,
      shop_id: shopA,
      tenant_id: tenantA,
      role: "shop_admin",
    },
    {
      _id: "7".repeat(24),
      user_id: employeeA,
      shop_id: shopA,
      tenant_id: tenantA,
      role: "employee",
    },
    {
      _id: "8".repeat(24),
      user_id: ownerB,
      shop_id: shopB,
      tenant_id: tenantB,
      role: "shop_admin",
    },
    {
      _id: "9".repeat(24),
      user_id: employeeA,
      shop_id: shopB,
      tenant_id: tenantA,
      role: "shop_admin",
    },
  ]);

  runtime = await createApp();
  admin = request.agent(runtime.server);
  employee = request.agent(runtime.server);
  otherAdmin = request.agent(runtime.server);
  platformAdmin = request.agent(runtime.server);

  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, params: RequestInit) => {
      const token = (params.body as URLSearchParams).get("id_token");
      const user = users.find((entry) => entry.id === token);
      if (!user) return new Response(null, { status: 400 });
      return Response.json({
        iss: "https://access.line.me",
        sub: `U${user.id.padStart(32, "0")}`,
        name: user.name,
        aud: (params.body as URLSearchParams).get("client_id"),
        exp: Math.floor(Date.now() / 1000) + 60,
      });
    }),
  );
  const login = (agent: ReturnType<typeof request.agent>, id: string) =>
    agent.post("/api/auth/line").send({ id_token: id }).expect(204);
  const [response] = await Promise.all([
    login(admin, adminA),
    login(employee, employeeA),
    login(otherAdmin, ownerB),
    login(platformAdmin, superUser),
  ]);
  expect(response.headers["set-cookie"]?.[0]).toMatch(
    /HttpOnly; SameSite=Strict/,
  );
}, 180_000);

afterAll(async () => {
  await runtime?.app.close();
  if (storage?.listening)
    await new Promise<void>((resolve) => storage.close(() => resolve()));
  await mongoose.disconnect();
  await replSet?.stop();
  globalThis.stockwatchMongo = undefined;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("shop access", () => {
  it("does not accept an unverified LINE identity or cross-origin login", async () => {
    await request(runtime.server).get("/api/auth/me").expect(401);
    await request(runtime.server)
      .post("/api/auth/line")
      .send({ line_user_id: "fake" })
      .expect(400);
    await request(runtime.server)
      .post("/api/auth/line")
      .send({ id_token: "fake" })
      .expect(401);
    await request(runtime.server)
      .post("/api/auth/line")
      .set("Origin", "https://other.example")
      .send({ id_token: adminA })
      .expect(403);
  });

  it("exposes only shops with a consistent membership", async () => {
    const res = await employee.get("/api/auth/me").expect(200);
    expect(sessionSchema.parse(res.body).shops.map((shop) => shop.id)).toEqual([
      shopA,
    ]);
    await employee.get(shopPath(shopA)).expect(200);
    await employee.get(shopPath(shopB)).expect(403);
    await admin.get(shopPath(shopB)).expect(403);
    await otherAdmin.get(shopPath(shopA)).expect(403);
  });

  it("scopes audit records and checks role on every request", async () => {
    const record = {
      _id: "c".repeat(24),
      entity: "test",
      entity_id: "d".repeat(24),
      actor_id: ownerB,
      action: "RECORD",
      before: null,
      after: {},
      created_at: new Date(),
    };
    await db
      .collection<AuditRecord>("audit_logs")
      .insertOne({ ...record, shop_id: shopB, tenant_id: tenantB });
    await admin.get(auditPath(shopA)).expect(200, []);
    await admin.get(auditPath(shopB)).expect(403);
    await employee.get(auditPath(shopA)).expect(403);
    await employee.get(auditPath(shopB)).expect(403);
    await otherAdmin
      .get(auditPath(shopB))
      .expect(200)
      .expect(({ body }) => {
        expect(body.map((entry: AuditRecord) => entry._id)).toEqual([
          record._id,
        ]);
      });
    await db
      .collection<Membership>("memberships")
      .updateOne({ user_id: adminA }, { $set: { role: "employee" } });
    await admin.get(auditPath(shopA)).expect(403);
  });

  it("applies shop scope to both input documents and repository filters", async () => {
    const scope = { shop_id: shopA, tenant_id: tenantA };
    const repository = new TenantScopedRepository<ShopDocument>(
      db,
      "scope_test",
      scope,
    );
    const input = { _id: "d".repeat(24), shop_id: shopB, tenant_id: tenantB };
    await repository.insert(input);
    const records = await repository.find({
      shop_id: shopB,
      tenant_id: tenantB,
    });
    expect(records).toEqual([{ _id: input._id, ...scope }]);
    expect(
      await db
        .collection<ShopDocument>("scope_test")
        .findOne({ _id: input._id }),
    ).toEqual(records[0]);
  });
});

describe("catalog and opening stock", () => {
  const csv = "name,pack_size,cost,min_level,opening_qty\nSoda,24,12.50,4,48";
  const itemsPath = (shopId: string) => `${shopPath(shopId)}/items`;

  it("restricts platform administration and item access to the correct scope", async () => {
    await employee.get("/api/platform/tenants").expect(403);
    await employee.get(itemsPath(shopB)).expect(403);
    await employee
      .post(`${itemsPath(shopB)}/propose`)
      .send({})
      .expect(403);
    await employee
      .patch(`${itemsPath(shopB)}/${shopA}`)
      .send({})
      .expect(403);
    await employee
      .post(`${itemsPath(shopB)}/import/preview`)
      .send({ csv })
      .expect(403);
    await employee
      .post(`${itemsPath(shopB)}/import/commit`)
      .send({})
      .expect(403);
  });

  it("imports only after preview and writes one audited opening movement", async () => {
    const tenant = await platformAdmin
      .post("/api/platform/tenants")
      .send({ name: "New owner" })
      .expect(201);
    const { _id: tenantId } = tenant.body;
    const shop = await platformAdmin
      .post("/api/platform/shops")
      .send({
        tenant_id: tenantId,
        name: "New shop",
        go_live_date: "2026-01-01",
        cutoff_time: "06:00",
      })
      .expect(201);
    const { _id: shopId } = shop.body;
    const path = itemsPath(shopId);
    await platformAdmin
      .post(`${path}/import/commit`)
      .send({ csv, preview_key: "fake" })
      .expect(409);
    const result = await platformAdmin
      .post(`${path}/import/preview`)
      .send({ csv })
      .expect(201);
    const { rows, errors, preview_key } = result.body;
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      {
        name: "Soda",
        pack_size: 24,
        cost_satang: 1250,
        min_level: 4,
        opening_qty: 48,
      },
    ]);
    expect(
      await db
        .collection<Movement>("stock_movements")
        .countDocuments({ shop_id: shopId }),
    ).toBe(0);
    await platformAdmin
      .post(`${itemsPath(shopB)}/import/commit`)
      .send({ csv, preview_key })
      .expect(409);
    await platformAdmin
      .post(`${path}/import/commit`)
      .send({ csv, preview_key })
      .expect(201, { imported: 1 });
    await platformAdmin
      .post(`${path}/import/commit`)
      .send({ csv, preview_key })
      .expect(409);
    const insertedItems = await platformAdmin.get(path).expect(200);
    const [item] = insertedItems.body;
    expect(
      await db
        .collection<Movement>("stock_movements")
        .findOne({ shop_id: shopId }),
    ).toMatchObject({
      tenant_id: tenantId,
      item_id: item._id,
      type: "OPENING",
      qty_base: 48,
      business_date: "2026-01-01",
    });
    const records = await platformAdmin.get(auditPath(shopId)).expect(200);
    expect(records.body.map((entry: AuditRecord) => entry.entity)).toContain(
      "stock_movement",
    );
    await platformAdmin
      .patch(`/api/platform/shops/${shopId}`)
      .send({
        name: "New shop",
        go_live_date: "2026-01-02",
        cutoff_time: "06:00",
        is_active: true,
      })
      .expect(409);
  });

  it("replays the original proposal response and logs a single mutation", async () => {
    const { name, pack_size, client_request_id } = {
      name: "Tonic",
      pack_size: 24,
      client_request_id: randomUUID(),
    };
    const path = `${itemsPath(shopA)}/propose`;
    const [first, replay] = await Promise.all([
      employee
        .post(path)
        .send({ name, pack_size, client_request_id })
        .expect(201),
      employee
        .post(path)
        .send({ name, pack_size, client_request_id })
        .expect(201),
    ]);
    expect(first.body).toEqual(replay.body);
    expect(first.body).toMatchObject({ name, status: "pending" });
    const records = await platformAdmin.get(auditPath(shopA)).expect(200);
    expect(
      records.body.filter((entry: AuditRecord) => entry.action === "PROPOSE"),
    ).toHaveLength(1);
    await employee
      .patch(`${itemsPath(shopA)}/${first.body._id}`)
      .send({ status: "active" })
      .expect(403);
    await platformAdmin
      .patch(`${itemsPath(shopA)}/${first.body._id}`)
      .send({ status: "active", cost_satang: 2500 })
      .expect(200);
    const employeeItems = await employee.get(itemsPath(shopA)).expect(200);
    expect(employeeItems.body[0]).not.toHaveProperty("cost_satang");
    const afterApproval = await employee
      .post(path)
      .send({ name, pack_size, client_request_id })
      .expect(201);
    expect(afterApproval.body).toEqual(first.body);
  });
});

describe("stock ledger", () => {
  const command = () => ({ client_request_id: randomUUID() });
  const lines = [{ item_id: itemA, counted_qty_base: 2 }];
  const endpoints = [
    "locations",
    "restocks",
    "restocks/" + shopA,
    "history",
    `photos/${employeeA}/${itemA}`,
  ];

  it("rejects cross-tenant reads and commands", async () => {
    for (const endpoint of endpoints)
      await employee.get(`${shopPath(shopB)}/${endpoint}`).expect(403);
    for (const endpoint of [
      "restocks",
      `restocks/${shopA}/photos`,
      `restocks/${shopA}/receives`,
      `restocks/${shopA}/submit`,
      "counts",
      "movements/breakage",
      `movements/${shopA}/undo`,
      `movements/${shopA}/adjust`,
      "photos/sign",
    ])
      await employee
        .post(`${shopPath(shopB)}/${endpoint}`)
        .send(command())
        .expect(403);
    await employee
      .post(`${shopPath(shopA)}/counts`)
      .set("X-Stockwatch-Actor", ownerB)
      .send({
        ...command(),
        location_id: locationA,
        lines,
        kind: "SHIFT_CLOSE",
      })
      .expect(403);
  });

  it("runs a blind restock and preserves the single received movement on replay", async () => {
    const base = `${shopPath(shopA)}/restocks`;
    const start = await employee
      .post(base)
      .send({ ...command(), location_id: locationA, lines })
      .expect(201);
    const sessionId: string = start.body.session_id;
    const path = `${base}/${sessionId}`;
    await employee
      .post(`${path}/receives`)
      .send({ ...command(), item_id: itemA, qty_base: 24 })
      .expect(409);
    const uploaded: string[] = [];

    for (const file of [
      new Blob(["bill"], { type: "image/png" }),
      new Blob(["goods"], { type: "image/png" }),
    ]) {
      const sign = await employee
        .post(`${shopPath(shopA)}/photos/sign`)
        .send({
          content_type: file.type,
          size: file.size,
        })
        .expect(201);
      const { upload_url, photo_url, headers } = sign.body;
      expect(
        new URL(upload_url).searchParams.get("X-Amz-SignedHeaders"),
      ).toContain("if-none-match");
      const upload = await originalFetch(upload_url, {
        method: "PUT",
        headers,
        body: file,
      });
      expect(upload.status).toBe(200);
      const overwrite = await originalFetch(upload_url, {
        method: "PUT",
        headers,
        body: file,
      });
      expect(overwrite.status).toBe(412);
      uploaded.push(photo_url);
    }

    await employee
      .post(`${path}/photos`)
      .send({
        ...command(),
        bill_photo_url: uploaded[0],
        goods_photo_url: uploaded[1],
      })
      .expect(201);
    const data = { ...command(), item_id: itemA, qty_base: 24 };
    const movement = await employee
      .post(`${path}/receives`)
      .send(data)
      .expect(201);
    const replay = await employee
      .post(`${path}/receives`)
      .send(data)
      .expect(201);
    expect(replay.body).toEqual(movement.body);
    await employee
      .post(`${path}/submit`)
      .send({ ...command(), skipped_post_count: true, skip_reason: "" })
      .expect(400);
    await employee
      .post(`${path}/submit`)
      .send({
        ...command(),
        skipped_post_count: false,
        lines: [{ item_id: itemA, counted_qty_base: 26 }],
      })
      .expect(201);
    const detail = await employee.get(path).expect(200);
    expect(detail.body).toMatchObject({
      status: "submitted",
      pre_lines: lines,
      received: [{ item_id: itemA, qty_base: 24 }],
    });
    expect(JSON.stringify(detail.body)).not.toMatch(
      /expected|variance|cost_satang/,
    );
    const receives = await db
      .collection<Movement>("stock_movements")
      .find({ restock_session_id: sessionId })
      .toArray();
    expect(receives).toHaveLength(1);
    await employee
      .post(`${path}/receives`)
      .send({ ...command(), item_id: itemA, qty_base: 12 })
      .expect(409);
  });

  it("undos a breakage through one compensating movement and keeps the original", async () => {
    const path = `${shopPath(shopA)}/movements`;
    const data = {
      ...command(),
      location_id: locationA,
      item_id: itemA,
      qty_base: 2,
    };
    await employee.post(`${path}/breakage`).send(data).expect(201);
    const movements = db.collection<Movement>("stock_movements");
    const lost = await movements.findOne({
      client_request_id: data.client_request_id,
    });
    expect(lost?.qty_base).toBe(2);
    const undo = { ...command(), note: "Incorrect item" };
    await employee.post(`${path}/${lost?._id}/undo`).send(undo).expect(201);
    await employee
      .post(`${path}/${lost?._id}/undo`)
      .send({ ...command(), note: "Duplicate adjustment" })
      .expect(409);
    expect(await movements.findOne({ _id: lost?._id })).toEqual(lost);
    expect(await movements.findOne({ reverses_id: lost?._id })).toMatchObject({
      type: "ADJUST",
      qty_base: 2,
      note: undo.note,
    });
    await employee
      .patch(`${path}/${lost?._id}`)
      .send({ qty_base: 10 })
      .expect(404);
    await employee.delete(`${path}/${lost?._id}`).expect(404);
    const history = await employee
      .get(`${shopPath(shopA)}/history`)
      .expect(200);
    expect(
      history.body.every((entry: AuditRecord) => entry.actor_id === employeeA),
    ).toBe(true);
  });
});

describe("purchases and POS", () => {
  const shopBPath = shopPath(shopB);
  const itemB = "ef".repeat(12);
  const locationB = "fe".repeat(12);
  const restockB = "aa".repeat(12);
  const firstCount = "ab".repeat(12);
  const lastCount = "ac".repeat(12);

  beforeAll(async () => {
    const scope = { shop_id: shopB, tenant_id: tenantB };
    await db.collection<Item>("items").insertOne({
      ...scope,
      _id: itemB,
      name: "Water",
      normalized_name: "water",
      base_unit: "bottle",
      pack_size: 24,
      min_level: 4,
      cost_satang: 2500,
      is_active: true,
      status: "active",
    });
    await db
      .collection<Location>("locations")
      .insertOne({ ...scope, _id: locationB, name: "Fridge B" });
    const pre = new Date("2026-01-01T00:00:00Z");
    const post = new Date("2026-01-01T01:00:00Z");
    const day = "2026-01-01";
    const preId = "ba".repeat(12);
    const postId = "bb".repeat(12);
    await db.collection<RestockSession>("restock_sessions").insertOne({
      ...scope,
      _id: restockB,
      location_id: locationB,
      started_by: ownerB,
      started_at: pre,
      submitted_at: post,
      status: "submitted",
      business_date: day,
      pre_count_id: preId,
      post_count_id: postId,
      received_count: 1,
    });
    await db.collection<Movement>("stock_movements").insertOne({
      ...scope,
      _id: "bd".repeat(12),
      item_id: itemB,
      location_id: locationB,
      qty_base: 4,
      type: "RECEIVE",
      business_date: day,
      restock_session_id: restockB,
      created_at: new Date("2026-01-01T00:30:00Z"),
      created_by: ownerB,
      client_request_id: randomUUID(),
      photo_urls: [],
      note: "",
    });

    const counts = [
      {
        _id: preId,
        kind: "PRE_RESTOCK",
        counted_at: pre,
        business_date: day,
        restock_session_id: restockB,
      },
      {
        _id: postId,
        kind: "POST_RESTOCK",
        counted_at: post,
        business_date: day,
        restock_session_id: restockB,
      },
      {
        _id: firstCount,
        kind: "SHIFT_OPEN",
        counted_at: new Date("2026-01-03T00:00:00Z"),
        business_date: "2026-01-03",
      },
      {
        _id: lastCount,
        kind: "SHIFT_CLOSE",
        counted_at: new Date("2026-01-03T16:00:00Z"),
        business_date: "2026-01-03",
      },
    ] as const;
    await db.collection<StockCount>("stock_counts").insertMany(
      counts.map((count) => ({
        ...scope,
        ...count,
        location_id: locationB,
        counted_by: ownerB,
      })),
    );
    await db.collection<StockCountLine>("stock_count_lines").insertMany(
      [
        { count_id: preId, counted_qty_base: 3 },
        { count_id: postId, counted_qty_base: 6 },
        { count_id: firstCount, counted_qty_base: 10 },
        { count_id: lastCount, counted_qty_base: 10 },
      ].map((line) => ({
        ...scope,
        ...line,
        _id: randomUUID(),
        item_id: itemB,
      })),
    );
  });

  it("blocks employees from bill, sales and variance endpoints in both shops", async () => {
    for (const shop of [shopA, shopB]) {
      for (const endpoint of [
        "bills",
        `bills/${restockB}`,
        "sales",
        `sales/${restockB}`,
        "variance/counts",
        "variance/period",
        `variance/receive/${restockB}`,
      ]) {
        await employee.get(`${shopPath(shop)}/${endpoint}`).expect(403);
      }
      for (const endpoint of [
        "bills",
        `bills/${restockB}/confirm`,
        `bills/${restockB}/void`,
        "sales",
        `sales/${restockB}/confirm`,
        `sales/${restockB}/void`,
      ]) {
        await employee
          .post(`${shopPath(shop)}/${endpoint}`)
          .send({})
          .expect(403);
      }
    }
  });

  it("flags an old bill and preserves both reconciliation versions after replacement", async () => {
    const endpoint = `${shopBPath}/bills`;
    const input = {
      bill_no: "INV-014",
      supplier: "Local vendor",
      bill_date: "2026-01-01",
      restock_session_id: restockB,
      lines: [{ item_id: itemB, qty_base: 5 }],
    };
    const created = await otherAdmin.post(endpoint).send(input).expect(201);
    expect(created.body).toMatchObject({ status: "draft", backdated: true });
    const first = created.body._id;
    const confirmed = await otherAdmin
      .post(`${endpoint}/${first}/confirm`)
      .send({})
      .expect(200);
    expect(confirmed.body).toMatchObject({
      status: "mismatch",
      calc_version: 1,
      total_mismatch_satang: 2500,
      reconciliation: [
        {
          item_id: itemB,
          billed_qty: 5,
          received_qty: 4,
          diff: -1,
          calc_version: 1,
        },
      ],
    });
    expect(
      await db
        .collection<RestockSession>("restock_sessions")
        .findOne({ _id: restockB }),
    ).toMatchObject({ status: "mismatch" });
    await otherAdmin
      .post(`${endpoint}/${first}/void`)
      .send({ reason: "Correct invoice quantities" })
      .expect(200);

    const replacement = await otherAdmin
      .post(endpoint)
      .send({
        ...input,
        replaces_id: first,
        lines: [{ item_id: itemB, qty_base: 4 }],
      })
      .expect(201);
    const final = await otherAdmin
      .post(`${endpoint}/${replacement.body._id}/confirm`)
      .send({})
      .expect(200);
    expect(final.body).toMatchObject({
      status: "matched",
      calc_version: 2,
      total_mismatch_satang: 0,
    });
    const old = await otherAdmin.get(`${endpoint}/${first}`).expect(200);
    expect(old.body).toMatchObject({
      status: "void",
      reconciliation: [{ diff: -1, calc_version: 1 }],
    });
  });

  it("shows pending data until POS is confirmed and preserves a confirmed zero", async () => {
    const variancePath = `${shopBPath}/variance/period`;
    const query = {
      location_id: locationB,
      from_count_id: firstCount,
      to_count_id: lastCount,
    };
    const pending = await otherAdmin.get(variancePath).query(query).expect(200);
    expect(pending.body).toMatchObject({
      status: "PENDING_DATA",
      rows: [{ item_id: itemB, status: "PENDING_DATA" }],
    });
    expect(pending.body.rows[0]).not.toHaveProperty("variance");
    const salesPath = `${shopBPath}/sales`;
    const input = {
      business_date: "2026-01-03",
      lines: [{ item_id: itemB, qty_sold_base: 0 }],
    };
    const sale = await otherAdmin.post(salesPath).send(input).expect(201);
    await otherAdmin.post(salesPath).send(input).expect(409);
    await otherAdmin
      .post(`${salesPath}/${sale.body._id}/confirm`)
      .send({})
      .expect(200);
    const ready = await otherAdmin.get(variancePath).query(query).expect(200);
    expect(ready.body).toMatchObject({
      status: "READY",
      rows: [{ item_id: itemB, sold_qty: 0, expected_b: 10, variance: 0 }],
    });
    await otherAdmin
      .post(`${salesPath}/${sale.body._id}/void`)
      .send({ reason: "Re-enter daily close" })
      .expect(200);
    await otherAdmin.post(salesPath).send(input).expect(201);
    const afterVoid = await otherAdmin
      .get(variancePath)
      .query(query)
      .expect(200);
    expect(afterVoid.body).toMatchObject({ status: "PENDING_DATA" });
  });

  it("compares the blind restock count without exposing expected values to employees", async () => {
    const response = await otherAdmin
      .get(`${shopBPath}/variance/receive/${restockB}`)
      .expect(200);
    expect(response.body).toMatchObject({
      status: "READY",
      rows: [
        {
          item_id: itemB,
          pre_count: 3,
          received_qty: 4,
          expected_after: 7,
          post_count: 6,
          receive_variance: -1,
        },
      ],
    });
  });
});

describe("LINE integration", () => {
  it("deduplicates signed webhook events and selects the member role menu", async () => {
    const env = { ...process.env };
    const previousFetch = globalThis.fetch;
    const token = "example-token";
    const secret = "example-webhook-secret";
    const adminMenu = "richmenu-" + "a".repeat(32);
    const userId = `U${ownerB.padStart(32, "0")}`;
    const call = vi.fn(async () => new Response(null, { status: 200 }));
    try {
      process.env.LINE_MESSAGING_TOKEN = token;
      process.env.LINE_MESSAGING_SECRET = secret;
      process.env.LINE_ADMIN_RICH_MENU_ID = adminMenu;
      process.env.LINE_EMPLOYEE_RICH_MENU_ID = "richmenu-" + "b".repeat(32);
      globalThis.fetch = call;
      const raw = JSON.stringify({
        events: [
          {
            webhookEventId: "A".repeat(26),
            type: "follow",
            source: { userId },
          },
        ],
      });
      const auth = createHmac("sha256", secret).update(raw).digest("base64");
      const webhook = (value: string) =>
        request(runtime.server)
          .post("/api/line/webhook")
          .set("Content-Type", "application/json")
          .set("X-Line-Signature", value)
          .send(raw);
      await webhook("bad-signature").expect(403);
      await webhook(auth).expect(200);
      await webhook(auth).expect(200);
      expect(call).toHaveBeenCalledTimes(1);
      expect(call).toHaveBeenCalledWith(
        `https://api.line.me/v2/bot/user/${userId}/richmenu/${adminMenu}`,
        expect.objectContaining({
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
    } finally {
      globalThis.fetch = previousFetch;
      for (const key of [
        "LINE_MESSAGING_TOKEN",
        "LINE_MESSAGING_SECRET",
        "LINE_ADMIN_RICH_MENU_ID",
        "LINE_EMPLOYEE_RICH_MENU_ID",
      ]) {
        if (env[key] === undefined) delete process.env[key];
        else process.env[key] = env[key];
      }
    }
  });

  it("queues failed inline bill pushes and retries with the same key", async () => {
    const env = { ...process.env };
    const previousFetch = globalThis.fetch;
    const call = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValue(new Response(null, { status: 200 }));
    try {
      process.env.LINE_MESSAGING_TOKEN = "example-token";
      process.env.CRON_SECRET = "example-cron-secret";
      globalThis.fetch = call;
      const root = shopPath(shopB) + "/bills";
      const bill = await otherAdmin
        .post(root)
        .send({
          bill_no: "Outbox test",
          supplier: "Test Supplier",
          bill_date: "2026-01-05",
          lines: [{ item_id: "ef".repeat(12), qty_base: 1 }],
        })
        .expect(201);
      const path = `${root}/${bill.body._id}/confirm`;
      await otherAdmin.post(path).send({}).expect(200);
      expect(call).toHaveBeenCalledTimes(1);
      const outbox = db.collection("notification_outbox");
      const row = await outbox.findOne({
        dedupe_key: `bill:${bill.body._id}:1:${ownerB}`,
      });
      expect(row).toMatchObject({
        tenant_id: tenantB,
        shop_id: shopB,
        status: "pending",
        attempts: 1,
      });
      await request(runtime.server).get("/api/cron/outbox").expect(403);
      await outbox.updateOne(
        { _id: row!._id },
        { $set: { due_at: new Date(0) } },
      );
      await request(runtime.server)
        .get("/api/cron/outbox")
        .set("Authorization", "Bearer example-cron-secret")
        .expect(200);
      await otherAdmin.post(path).send({}).expect(200);
      const targeted = call.mock.calls.filter(
        ([, options]) =>
          options?.headers["X-Line-Retry-Key"] === row?.retry_key,
      );
      expect(targeted).toHaveLength(2);
      expect(await outbox.findOne({ _id: row!._id })).toMatchObject({
        status: "sent",
        attempts: 2,
      });
    } finally {
      globalThis.fetch = previousFetch;
      for (const key of ["LINE_MESSAGING_TOKEN", "CRON_SECRET"]) {
        if (env[key] === undefined) delete process.env[key];
        else process.env[key] = env[key];
      }
    }
  });
});
