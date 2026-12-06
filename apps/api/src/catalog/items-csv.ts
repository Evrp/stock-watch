import { createHmac, timingSafeEqual } from "node:crypto";
import { parse } from "csv-parse/sync";
import {
  packSizeSchema,
  quantitySchema,
  satangSchema,
  shortNameSchema,
} from "@stockwatch/shared";
import { z } from "zod";

const headers = ["name", "pack_size", "cost", "min_level", "opening_qty"];

const csvRowSchema = z.tuple([
  shortNameSchema,
  z.string().regex(/^\d+$/).transform(Number).pipe(packSizeSchema),
  z
    .string()
    .regex(/^\d{1,7}(?:\.\d{1,2})?$/)
    .transform((value) => {
      const [baht = "0", satang = ""] = value.split(".");
      return Number(baht) * 100 + Number(satang.padEnd(2, "0"));
    })
    .pipe(satangSchema.max(100_000_000)),
  z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(quantitySchema.max(1_000_000)),
  z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(quantitySchema.max(1_000_000)),
]);

export function normalizeName(name: string) {
  return name.normalize("NFC").toLocaleLowerCase("th");
}

export function readItemCsv(csv: string) {
  let records: unknown[][];
  try {
    records = parse(csv, {
      bom: true,
      trim: true,
      skip_empty_lines: true,
      max_record_size: 2048,
    });
  } catch {
    return {
      rows: [],
      errors: ["อ่านไฟล์ CSV ไม่ได้ กรุณาตรวจตัวคั่นและเครื่องหมายคำพูด"],
    };
  }
  const [header, ...body] = records;
  if (
    !header ||
    header.length !== headers.length ||
    !headers.every((name, index) => header[index] === name)
  ) {
    return {
      rows: [],
      errors: ["หัวตารางต้องเป็น name, pack_size, cost, min_level, opening_qty"],
    };
  }
  if (!body.length || body.length > 500)
    return { rows: [], errors: ["ไฟล์ต้องมีข้อมูล 1 ถึง 500 แถว"] };

  const errors: string[] = [];
  const names = new Set<string>();
  const rows = body.flatMap((row, index) => {
    const parsed = csvRowSchema.safeParse(row);
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      errors.push(
        `แถว ${index + 2} ข้อมูล ${typeof field === "number" ? headers[field] : ""} ไม่ถูกต้อง`,
      );
      return [];
    }
    const [name, pack_size, cost_satang, min_level, opening_qty] = parsed.data;
    const key = normalizeName(name);
    if (names.has(key)) errors.push(`แถว ${index + 2} ชื่อสินค้าซ้ำ`);
    names.add(key);
    return [{ name, pack_size, cost_satang, min_level, opening_qty }];
  });
  return { rows, errors };
}

function previewSignature(
  csv: string,
  shopId: string,
  userId: string,
  expiry: number,
  secret: string,
) {
  return createHmac("sha256", secret)
    .update(JSON.stringify([shopId, userId, expiry, csv]))
    .digest();
}

export function createPreviewKey(
  csv: string,
  shopId: string,
  userId: string,
  secret: string,
) {
  const expiry = Date.now() + 15 * 60 * 1000;
  return `${expiry}.${previewSignature(csv, shopId, userId, expiry, secret).toString("hex")}`;
}

export function validPreviewKey(
  key: string,
  csv: string,
  shopId: string,
  userId: string,
  secret: string,
) {
  const match = /^(\d{13})\.([\da-f]{64})$/.exec(key);
  if (!match?.[1] || !match[2]) return false;
  const expiry = Number(match[1]);
  return (
    expiry > Date.now() &&
    timingSafeEqual(
      Buffer.from(match[2], "hex"),
      previewSignature(csv, shopId, userId, expiry, secret),
    )
  );
}
