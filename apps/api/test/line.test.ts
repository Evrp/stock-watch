import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { billFlex } =
  require("../dist/line/flex/bill.js") as typeof import("../src/line/flex/bill");
const { validSignature } =
  require("../dist/line/webhook.js") as typeof import("../src/line/webhook");

describe("LINE message format", () => {
  it("displays each reconciliation state, the receiver, and both deep links", () => {
    const url = "https://liff.line.me/123-abc/shops/shop/bills/bill";
    const output = billFlex({
      bill: "INV-12",
      receiver: { name: "ธนา", at: new Date("2026-11-01T03:00:00Z") },
      items: [
        { name: "โซดา", diff: 0, received: 2 },
        { name: "น้ำ", diff: -1, received: 1 },
        { name: "ชา", diff: 2, received: 4 },
        { name: "กาแฟ", diff: -1, received: 0 },
      ],
      mismatchSatang: 1350,
      url,
    });
    expect(output.contents.body.contents.map((line) => line.text)).toEqual([
      "บิล INV-12",
      expect.stringMatching(/ธนา.*10:00/),
      "โซดา · ✅ ตรง",
      "น้ำ · ⚠️ ขาด 1",
      "ชา · ⚠️ เกิน 2",
      "กาแฟ · ❌ ยังไม่รับ",
      expect.stringContaining("13.50"),
    ]);
    expect(output.contents.footer.contents.map((item) => item.action)).toEqual([
      { type: "uri", label: "ดูรายละเอียด", uri: url },
      { type: "uri", label: "ยืนยัน", uri: url + "?review=1" },
    ]);
  });

  it("authenticates the exact webhook request bytes", () => {
    const raw = Buffer.from('{"events": []}');
    const secret = "test-channel-secret";
    const signature = createHmac("sha256", secret).update(raw).digest("base64");
    expect(validSignature(raw, signature, secret)).toBe(true);
    expect(
      validSignature(Buffer.from('{"events":[]}'), signature, secret),
    ).toBe(false);
    expect(validSignature(raw, "wrong", secret)).toBe(false);
  });
});
