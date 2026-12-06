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
  return {
    size: { width: 2500, height: 1686 },
    selected: true,
    name: `Stockwatch ${role}`,
    chatBarText: "เปิดเมนู Stockwatch",
    areas: menus[role].map(([label, page], index) => ({
      bounds: {
        x: (index % 2) * 1250,
        y: Math.floor(index / 2) * 562,
        width: 1250,
        height: 562,
      },
      action: { type: "uri", label, uri: `${base}/entry/${role}/${page}` },
    })),
  };
}
