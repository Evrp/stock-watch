import { database, type Document } from "../data";

interface Bucket extends Document {
  requests: number;
  expires_at: Date;
}

export async function countRequest(key: string, now: number) {
  const window = Math.floor(now / 60_000);
  const buckets = (await database()).collection<Bucket>("rate_limit_buckets");
  const row = await buckets.findOneAndUpdate(
    { _id: `${key}:${window}` },
    {
      $inc: { requests: 1 },
      $setOnInsert: { expires_at: new Date((window + 2) * 60_000) },
    },
    { upsert: true, returnDocument: "after" },
  );
  return row?.requests ?? 0;
}
