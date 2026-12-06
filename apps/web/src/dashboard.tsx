import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "./api";
import { useAuth } from "./auth";
import { Panel, RequestState } from "./ui";

interface Today {
  business_date: string;
  counts: number;
  restocks: number;
  draft_bills: number;
  mismatched_bills: number;
  pos_status: "draft" | "confirmed" | "missing";
  missing_pos_dates: string[];
  unlinked_count: number;
  unlinked_restocks: {
    _id: string;
    business_date: string;
    received_count: number;
  }[];
}

interface Risk {
  measured_intervals: number;
  pending_intervals: number;
  rows: {
    item_id: string;
    name: string;
    value_satang: number;
    variance_qty: number;
  }[];
}

interface Entry {
  _id: string;
  actor: string | null;
  created_by: string;
  created_at: string;
  business_date: string;
  qty_base: number;
  type: keyof typeof types;
  note: string;
}

interface Overview {
  totals: {
    tenants: number;
    shops: number;
    active_shops: number;
    users: number;
  };
  shops: {
    _id: string;
    name: string;
    tenant: string | null;
    is_active: boolean;
    go_live_date: string;
  }[];
}

const types = {
  OPENING: "ยอดเปิด",
  RECEIVE: "รับของ",
  BREAKAGE: "ของแตก",
  ADJUST: "ปรับยอด",
};
const posStatus = {
  draft: "ฉบับร่าง",
  confirmed: "ยืนยันแล้ว",
  missing: "ยังไม่ลงยอด",
};
const currency = new Intl.NumberFormat("th-TH", {
  style: "currency",
  currency: "THB",
});
const time = new Intl.DateTimeFormat("th-TH", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Bangkok",
});

function Stats({ entries }: { entries: [string, string | number][] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {entries.map(([label, value]) => (
        <div key={label} className="rounded-xl bg-white/5 p-3">
          <dt className="text-sm text-stone-300">{label}</dt>
          <dd className="mt-1 text-xl font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function TodayPage() {
  const shop = useAuth().activeShop;
  const query = useQuery({
    queryKey: ["shop", shop?.id, "dashboard", "today"],
    queryFn: ({ signal }) =>
      api<Today>(`/shops/${shop!.id}/dashboard/today`, { signal }),
    enabled: shop?.role === "shop_admin",
  });
  if (!shop || shop.role !== "shop_admin") return null;
  const today = query.data;
  const base = `/shops/${shop.id}`;
  return (
    <div className="grid gap-4">
      <Panel className="grid gap-3">
        <h2 className="text-xl font-semibold">สรุปวันนี้</h2>
        <RequestState query={query} />
        {today && (
          <>
            <p className="text-stone-300">วันธุรกิจ {today.business_date}</p>
            <Stats
              entries={[
                ["ครั้งที่นับ", today.counts],
                ["รายการรับของ", today.restocks],
                ["บิลฉบับร่าง", today.draft_bills],
                ["บิลยอดไม่ตรง", today.mismatched_bills],
                ["ยอดขาย POS", posStatus[today.pos_status]],
              ]}
            />
          </>
        )}
      </Panel>
      {today && (
        <>
          <Panel className="grid gap-3">
            <h2 className="text-xl font-semibold">
              รับของแล้ว รอเชื่อมบิล ({today.unlinked_count})
            </h2>
            {today.unlinked_restocks.length ? (
              <ul className="divide-y divide-white/10">
                {today.unlinked_restocks.map((row) => (
                  <li
                    key={row._id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <span>
                      {row.business_date} · {row.received_count} รายการ
                    </span>
                    <Link
                      className="stock-link"
                      to={`${base}/bills?restock=${row._id}`}
                    >
                      ลงบิล
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-stone-300">ไม่มีรายการค้าง</p>
            )}
          </Panel>
          <Panel className="grid gap-3">
            <h2 className="text-xl font-semibold">วันธุรกิจที่ยังไม่ยืนยัน POS</h2>
            {today.missing_pos_dates.length ? (
              <>
                <ul className="flex flex-wrap gap-2">
                  {today.missing_pos_dates.map((day) => (
                    <li key={day} className="rounded-md bg-white/5 px-2 py-1">
                      {day}
                    </li>
                  ))}
                </ul>
                <Link className="stock-link" to={`${base}/sales`}>
                  ไปที่ยอดขาย POS
                </Link>
              </>
            ) : (
              <p className="text-stone-300">ไม่มีรายการค้างใน 30 วันล่าสุด</p>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}

export function DashboardPage() {
  const shop = useAuth().activeShop;
  const [days, setDays] = useState<"7" | "30">("7");
  const [item, setItem] = useState("");
  const [actor, setActor] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [type, setType] = useState("");
  const allowed = shop?.role === "shop_admin";
  const base = `/shops/${shop?.id}` as const;
  const risk = useQuery({
    queryKey: ["shop", shop?.id, "dashboard", "risk", days],
    queryFn: ({ signal }) =>
      api<Risk>(`${base}/dashboard/risk?days=${days}`, { signal }),
    enabled: allowed,
  });
  const items = useQuery({
    queryKey: ["shop", shop?.id, "dashboard", "items"],
    queryFn: ({ signal }) =>
      api<{ _id: string; name: string }[]>(`${base}/items`, { signal }),
    enabled: allowed,
  });
  const dateValid = !from || !to || from <= to;
  const params = new URLSearchParams({ item_id: item });
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (type) params.set("type", type);
  const query = params.toString();
  const entries = useQuery({
    queryKey: ["shop", shop?.id, "dashboard", "timeline", query],
    queryFn: ({ signal }) =>
      api<Entry[]>(`${base}/dashboard/timeline?${query}`, { signal }),
    enabled: allowed && Boolean(item) && dateValid,
  });
  const filtered = useQuery({
    queryKey: ["shop", shop?.id, "dashboard", "timeline", query, actor],
    queryFn: ({ signal }) =>
      api<Entry[]>(`${base}/dashboard/timeline?${query}&actor_id=${actor}`, {
        signal,
      }),
    enabled: allowed && Boolean(item) && Boolean(actor) && dateValid,
  });
  const actors = new Map(
    entries.data?.map((entry) => [entry.created_by, entry.actor ?? "ไม่ทราบชื่อ"]),
  );
  const timeline = actor ? filtered : entries;
  if (!allowed) return null;
  return (
    <div className="grid gap-4">
      <Panel className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">สินค้าที่มีผลต่างสูง</h2>
          <div className="flex gap-2">
            {(["7", "30"] as const).map((day) => (
              <button
                key={day}
                type="button"
                className={
                  days === day ? "stock-button-primary" : "stock-button"
                }
                aria-pressed={days === day}
                onClick={() => setDays(day)}
              >
                {day} วัน
              </button>
            ))}
          </div>
        </div>
        <RequestState query={risk} />
        {risk.data && (
          <>
            <p className="text-sm text-stone-300">
              วัดผลได้ {risk.data.measured_intervals} ช่วง · มีข้อมูลค้าง{" "}
              {risk.data.pending_intervals} ช่วง
            </p>
            {risk.data.rows.length ? (
              <ul className="divide-y divide-white/10">
                {risk.data.rows.map((row) => (
                  <li
                    key={row.item_id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <button
                      type="button"
                      className="stock-link"
                      onClick={() => {
                        setItem(row.item_id);
                        setActor("");
                      }}
                    >
                      {row.name}
                    </button>
                    <span>
                      {row.variance_qty} ขวด ·{" "}
                      {currency.format(row.value_satang / 100)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-stone-300">ไม่พบผลต่างในช่วงที่วัดได้</p>
            )}
          </>
        )}
      </Panel>
      <Panel className="grid gap-3">
        <h2 className="text-xl font-semibold">ประวัติรายสินค้า</h2>
        <RequestState query={items} />
        <div
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
          onChange={(event) => {
            if ((event.target as HTMLInputElement).name !== "actor")
              setActor("");
          }}
        >
          <label className="grid gap-1">
            สินค้า
            <select
              className="stock-input"
              value={item}
              onChange={(event) => setItem(event.target.value)}
            >
              <option value="">เลือกสินค้า</option>
              {items.data?.map((row) => (
                <option key={row._id} value={row._id}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            ผู้บันทึก
            <select
              className="stock-input"
              name="actor"
              value={actor}
              onChange={(event) => setActor(event.target.value)}
            >
              <option value="">ทุกคน</option>
              {[...actors].map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            ตั้งแต่วันธุรกิจ
            <input
              className="stock-input"
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label className="grid gap-1">
            ถึงวันธุรกิจ
            <input
              className="stock-input"
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>
          <label className="grid gap-1">
            ประเภท
            <select
              className="stock-input"
              value={type}
              onChange={(event) => setType(event.target.value)}
            >
              <option value="">ทุกประเภท</option>
              {Object.entries(types).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {!dateValid && (
          <p role="alert" className="text-rose-300">
            วันสิ้นสุดต้องตรงกับหรือหลังวันเริ่มต้น
          </p>
        )}
        {item && dateValid && (
          <>
            <RequestState query={timeline} />
            {timeline.data?.length === 0 && (
              <p className="text-stone-300">ไม่พบประวัติตามตัวกรอง</p>
            )}
            {!!timeline.data?.length && (
              <ul className="divide-y divide-white/10">
                {timeline.data.map((entry) => (
                  <li key={entry._id} className="py-2">
                    <p>
                      {types[entry.type]} · {entry.qty_base} ขวด
                    </p>
                    <p className="text-sm text-stone-300">
                      {entry.actor ?? "ไม่ทราบชื่อ"} ·{" "}
                      {time.format(new Date(entry.created_at))} · วันธุรกิจ{" "}
                      {entry.business_date}
                    </p>
                    {entry.note && (
                      <p className="text-sm text-stone-300">{entry.note}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Panel>
    </div>
  );
}

export function PlatformOverviewPage() {
  const { session } = useAuth();
  const allowed = session?.user.role === "super_admin";
  const query = useQuery({
    queryKey: ["platform", "overview"],
    queryFn: ({ signal }) => api<Overview>("/platform/overview", { signal }),
    enabled: allowed,
  });
  if (!allowed) return null;
  const data = query.data;
  return (
    <Panel className="grid gap-4">
      <h2 className="text-xl font-semibold">ภาพรวมระบบ</h2>
      <RequestState query={query} />
      {data && (
        <>
          <Stats
            entries={[
              ["กลุ่มร้าน", data.totals.tenants],
              ["ร้านทั้งหมด", data.totals.shops],
              ["ร้านที่เปิดใช้งาน", data.totals.active_shops],
              ["ผู้ใช้", data.totals.users],
            ]}
          />
          <ul className="divide-y divide-white/10">
            {data.shops.map((shop) => (
              <li key={shop._id} className="py-3">
                <p className="font-semibold">{shop.name}</p>
                <p className="text-sm text-stone-300">
                  {shop.tenant ?? "ไม่มีกลุ่ม"} ·{" "}
                  {shop.is_active ? "เปิดใช้งาน" : "ปิดใช้งาน"} · เริ่ม{" "}
                  {shop.go_live_date}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}
