const menus = {
  employee: [
    ["รับของ", "receive"],
    ["นับตู้", "count"],
    ["ของแตก", "breakage"],
    ["บิลที่รอ", "pending"],
    ["ประวัติฉัน", "history"],
    ["ช่วยเหลือ", "help"],
  ],
  shop_admin: [
    ["สรุปวันนี้", "today"],
    ["บิลรอลง", "bills"],
    ["ยอดขาย POS", "sales"],
    ["ผลต่าง", "variance"],
    ["รายงาน", "report"],
    ["ตั้งค่า", "settings"],
  ],
} as const;

export function richMenu(role: keyof typeof menus, liffUrl: string) {
  const base = liffUrl.replace(/\/$/, "");
  const columns = [0, 833, 1666, 2500] as const;
  return {
    size: { width: 2500, height: 1686 },
    selected: true,
    name: `Stockwatch ${role}`,
    chatBarText: "เปิดเมนู",
    areas: menus[role].map(([label, page], index) => ({
      bounds: {
        x: columns[index % 3]!,
        y: Math.floor(index / 3) * 843,
        width: columns[(index % 3) + 1]! - columns[index % 3]!,
        height: 843,
      },
      action: { type: "uri", label, uri: `${base}/entry/${role}/${page}` },
    })),
  };
}
