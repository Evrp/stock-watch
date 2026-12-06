import { randomBytes } from "node:crypto";
import type { mongo } from "mongoose";
import { mongoConnection } from "./database";
import { readEnv } from "./env";

export interface Document {
  _id: string;
}

export interface ShopScope {
  shop_id: string;
  tenant_id: string;
}

export type ShopDocument = Document & ShopScope;
export type Db = mongo.Db;
export type Tx = mongo.ClientSession;
export type Filter<T> = mongo.Filter<T>;

export function newId() {
  return randomBytes(12).toString("hex");
}

export async function database(): Promise<Db> {
  const connection = await mongoConnection(readEnv().MONGODB_URI);
  if (!connection.db) throw new Error("MongoDB is disconnected");
  return connection.db;
}

export async function transaction<T>(
  work: (db: Db, session: Tx) => Promise<T>,
): Promise<T> {
  const connection = await mongoConnection(readEnv().MONGODB_URI);
  const db = connection.db;
  if (!db) throw new Error("MongoDB is disconnected");
  const session = await connection.startSession();
  try {
    return await session.withTransaction(() => work(db, session));
  } finally {
    await session.endSession();
  }
}

export class TenantScopedRepository<T extends ShopDocument> {
  readonly #collection: mongo.Collection<T>;
  readonly #scope: ShopScope;
  readonly #session?: Tx;

  constructor(db: Db, collection: string, scope: ShopScope, session?: Tx) {
    this.#collection = db.collection<T>(collection);
    this.#scope = { shop_id: scope.shop_id, tenant_id: scope.tenant_id };
    this.#session = session;
  }

  protected scoped(filter: Filter<T> = {}): Filter<T> {
    return { ...filter, ...this.#scope };
  }

  async find(
    filter: Filter<T> = {},
    options: Pick<mongo.FindOptions, "sort" | "limit"> = {},
  ) {
    return this.#collection
      .find(this.scoped(filter), { ...options, session: this.#session })
      .toArray();
  }

  findOne(filter: Filter<T>) {
    return this.#collection.findOne(this.scoped(filter), {
      session: this.#session,
    });
  }

  async insert(input: Omit<T, keyof ShopScope>) {
    const document = { ...input, ...this.#scope } as T;
    await this.#collection.insertOne(
      document as mongo.OptionalUnlessRequiredId<T>,
      {
        session: this.#session,
      },
    );
    return document;
  }
}

type MutableShopCollection =
  "items" | "restock_sessions" | "purchase_bills" | "pos_daily_sales";

export class MutableShopRepository<
  T extends ShopDocument,
> extends TenantScopedRepository<T> {
  private readonly collection: mongo.Collection<T>;

  constructor(
    db: Db,
    name: MutableShopCollection,
    scope: ShopScope,
    private readonly session?: Tx,
  ) {
    super(db, name, scope, session);
    this.collection = db.collection<T>(name);
  }

  set(filter: Filter<T>, fields: Partial<Omit<T, keyof ShopDocument>>) {
    return this.collection.findOneAndUpdate(
      this.scoped(filter),
      { $set: fields as Partial<T> },
      { returnDocument: "after", session: this.session },
    );
  }
}
