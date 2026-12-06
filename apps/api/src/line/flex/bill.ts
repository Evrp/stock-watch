const money = new Intl.NumberFormat("th-TH", {
  style: "currency",
  currency: "THB",
});
const time = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok",
  dateStyle: "short",
  timeStyle: "short",
});

export function billFlex(input: {
  bill: string;
  receiver?: { name: string; at: Date };
  items: { name: string; diff: number; received: number }[];
  mismatchSatang: number;
  url: string;
}) {
  const line = (text: string) => ({ type: "text", text, wrap: true });
  return {
    type: "flex",
    altText: `ผลตรวจบิล ${input.bill}`,
    contents: {
      type: "bubble",
      body: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        contents: [
          line(`บิล ${input.bill}`),
          input.receiver
            ? line(
                `รับโดย ${input.receiver.name} · ${time.format(input.receiver.at)}`,
              )
            : line("ยังไม่พบรายการรับของ"),
          ...input.items
            .slice(0, 15)
            .map((item) =>
              line(
                `${item.name} · ${item.diff === 0 ? "✅ ตรง" : item.received === 0 ? "❌ ยังไม่รับ" : item.diff < 0 ? `⚠️ ขาด ${-item.diff}` : `⚠️ เกิน ${item.diff}`}`,
              ),
            ),
          ...(input.items.length > 15
            ? [line(`ดูอีก ${input.items.length - 15} รายการในรายละเอียด`)]
            : []),
          line(`มูลค่าผลต่าง ${money.format(input.mismatchSatang / 100)}`),
        ],
      },
      footer: {
        type: "box",
        layout: "vertical",
        contents: [
          {
            type: "button",
            action: { type: "uri", label: "ดูรายละเอียด", uri: input.url },
          },
          {
            type: "button",
            action: {
              type: "uri",
              label: "ยืนยัน",
              uri: input.url + "?review=1",
            },
          },
        ],
      },
    },
  };
}
