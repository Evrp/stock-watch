import { type CountKind } from "@stockwatch/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "./api";
import { useAdminShop, useShopResource } from "./billing";
import { displayTime } from "./employee-commands";
import { LocationField, useLocations, useStockItems } from "./employee-fields";
import { Panel, RequestState } from "./ui";

type Restock = {
  _id: string;
  status: "open" | "submitted" | "matched" | "mismatch";
  started_at: string;
  submitted_at?: string;
};
type Count = {
  _id: string;
  location_id: string;
  kind: CountKind;
  counted_at: string;
};
const kinds: Record<CountKind, string> = {
  PRE_RESTOCK: "ก่อนรับสินค้า",
  POST_RESTOCK: "หลังรับสินค้า",
  SHIFT_OPEN: "เปิดกะ",
  SHIFT_CLOSE: "ปิดกะ",
};
type Reason =
  | "missing_count"
  | "missing_post_count"
  | "missing_pos"
  | "pos_unallocated"
  | "unconfirmed_bill";
const reasons: Record<Reason, string> = {
  missing_count: "ยอดนับสินค้าไม่ครบ",
  missing_post_count: "ไม่มีการนับหลังรับสินค้า",
  missing_pos: "ยอดขาย POS ยังไม่ครบหรือยังไม่ยืนยัน",
  pos_unallocated: "ระบุยอดขายสำหรับช่วงหรือจุดเก็บนี้ไม่ได้",
  unconfirmed_bill: "บิลที่เชื่อมกับรายการรับยังไม่ยืนยัน",
};

type Pending = { item_id: string; status: "PENDING_DATA"; reasons: Reason[] };
type Ready = { item_id: string; status: "READY" };
type ReceiptVariance = Ready & {
  pre_count: number;
  received_qty: number;
  post_count: number;
  expected_after: number;
  receive_variance: number;
};
type PeriodVariance = Ready & {
  count_a: number;
  count_b: number;
  received_qty: number;
  sold_qty: number;
  breakage_qty: number;
  adjustment_qty: number;
  expected_b: number;
  variance: number;
};
type Report<Row extends Ready> = {
  status: "READY" | "PENDING_DATA";
  rows: (Row | Pending)[];
};

function ReportTable<Row extends Ready>({
  result,
  items,
  columns,
}: {
  result: Report<Row>;
  items: ReadonlyMap<string, string>;
  columns: { label: string; value: (entry: Row) => number }[];
}) {
  return (
    <div className="grid gap-3">
      <p
        role="status"
        className={
          result.status === "PENDING_DATA"
            ? "text-amber-200"
            : "text-emerald-300"
        }
      >
        {result.status === "PENDING_DATA" ? "ข้อมูลยังไม่ครบ" : "คำนวณผลต่างแล้ว"}
      </p>
      {result.rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="stock-table tabular-nums">
            <thead>
              <tr>
                <th scope="col">สินค้า</th>
                {columns.map(({ label }) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.rows.map((entry) => (
                <tr key={entry.item_id}>
                  <th scope="row">
                    {items.get(entry.item_id) ?? entry.item_id}
                  </th>
                  {entry.status === "PENDING_DATA" ? (
                    <td colSpan={columns.length} className="text-amber-200">
                      {entry.reasons
                        .map((reason) => reasons[reason])
                        .join(" · ")}
                    </td>
                  ) : (
                    columns.map(({ label, value }) => (
                      <td key={label}>{value(entry)}</td>
                    ))
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ReceiveReport({
  shopId,
  items,
}: {
  shopId: string;
  items: ReadonlyMap<string, string>;
}) {
  const [sessionId, setSessionId] = useState("");
  const restocks = useShopResource<Restock[]>(shopId, "restocks");
  const report = useShopResource<Report<ReceiptVariance>>(
    shopId,
    "variance/receive",
    sessionId || "none",
    Boolean(sessionId),
  );
  const submitted =
    restocks.data?.filter((restock) => restock.status !== "open") ?? [];
  return (
    <Panel className="grid gap-4">
      <h3 className="text-xl font-semibold">ผลต่างตอนรับสินค้า</h3>
      <RequestState query={restocks} />
      {restocks.data && submitted.length === 0 && (
        <p className="text-stone-300">ยังไม่มีรายการรับสินค้าที่ส่งแล้ว</p>
      )}
      {submitted.length > 0 && (
        <label className="stock-field max-w-md">
          รายการรับสินค้า
          <select
            className="stock-input"
            value={sessionId}
            onChange={(event) => setSessionId(event.target.value)}
          >
            <option value="">เลือกรายการรับสินค้า</option>
            {submitted.map((restock) => (
              <option key={restock._id} value={restock._id}>
                {displayTime(restock.submitted_at ?? restock.started_at)} ·{" "}
                {restock._id.slice(-6).toUpperCase()}
              </option>
            ))}
          </select>
        </label>
      )}
      {sessionId && <RequestState query={report} />}
      {report.data && (
        <ReportTable
          result={report.data}
          items={items}
          columns={[
            { label: "นับก่อน", value: (row) => row.pre_count },
            { label: "รับจริง", value: (row) => row.received_qty },
            { label: "คาดว่าคงเหลือ", value: (row) => row.expected_after },
            { label: "นับหลัง", value: (row) => row.post_count },
            { label: "ต่าง (ขวด)", value: (row) => row.receive_variance },
          ]}
        />
      )}
    </Panel>
  );
}

function countLabel(count: Count) {
  return `${kinds[count.kind]} · ${displayTime(count.counted_at)}`;
}

function PeriodReport({
  shopId,
  items,
}: {
  shopId: string;
  items: ReadonlyMap<string, string>;
}) {
  const locations = useLocations(shopId);
  const [selectedLocation, setSelectedLocation] = useState("");
  const [selectedCount, setSelectedCount] = useState("");
  const locationId = selectedLocation || locations.data?.[0]?._id || "";
  const counts = useQuery({
    queryKey: ["shops", shopId, "variance", "counts", locationId],
    queryFn: ({ signal }) =>
      api<Count[]>(
        `/shops/${shopId}/variance/counts?location_id=${locationId}`,
        { signal },
      ),
    enabled: Boolean(locationId),
  });
  const position =
    counts.data?.findIndex((count) => count._id === selectedCount) ?? -1;
  const pairs = counts.data?.slice(1) ?? [];
  const from = position > 0 ? counts.data?.[position] : undefined;
  const to = position > 0 ? counts.data?.[position - 1] : undefined;
  const query = new URLSearchParams({
    location_id: locationId,
    from_count_id: from?._id ?? "",
    to_count_id: to?._id ?? "",
  });
  const report = useQuery({
    queryKey: [
      "shops",
      shopId,
      "variance",
      "period",
      locationId,
      from?._id,
      to?._id,
    ],
    queryFn: ({ signal }) =>
      api<Report<PeriodVariance>>(`/shops/${shopId}/variance/period?${query}`, {
        signal,
      }),
    enabled: Boolean(from && to),
  });

  return (
    <Panel className="grid gap-4">
      <h3 className="text-xl font-semibold">ผลต่างระหว่างการนับ</h3>
      <RequestState query={locations} />
      {locations.data && (
        <LocationField
          locations={locations.data}
          value={locationId}
          change={(id) => {
            setSelectedLocation(id);
            setSelectedCount("");
          }}
        />
      )}
      {locationId && <RequestState query={counts} />}
      {counts.data && counts.data.length < 2 && (
        <p className="text-stone-300">ต้องมีการนับต่อเนื่องอย่างน้อยสองครั้งที่จุดเก็บนี้</p>
      )}
      {pairs.length > 0 && (
        <label className="stock-field max-w-2xl">
          รอบนับเริ่มต้น
          <select
            className="stock-input"
            value={selectedCount}
            onChange={(event) => setSelectedCount(event.target.value)}
          >
            <option value="">เลือกรอบนับเริ่มต้น</option>
            {pairs.map((count) => (
              <option key={count._id} value={count._id}>
                {countLabel(count)}
              </option>
            ))}
          </select>
        </label>
      )}
      {to && <p className="text-stone-300">รอบนับถัดไป {countLabel(to)}</p>}
      {from && to && <RequestState query={report} />}
      {report.data && (
        <ReportTable
          result={report.data}
          items={items}
          columns={[
            { label: "นับเริ่มต้น", value: (row) => row.count_a },
            { label: "รับ", value: (row) => row.received_qty },
            { label: "ขาย", value: (row) => row.sold_qty },
            { label: "แตก", value: (row) => row.breakage_qty },
            { label: "ปรับ", value: (row) => row.adjustment_qty },
            { label: "คาดว่าคงเหลือ", value: (row) => row.expected_b },
            { label: "นับครั้งถัดไป", value: (row) => row.count_b },
            { label: "ต่าง (ขวด)", value: (row) => row.variance },
          ]}
        />
      )}
    </Panel>
  );
}

export function VariancePage() {
  const shopId = useAdminShop();
  const items = useStockItems(shopId);
  const names = new Map(items.data?.map((item) => [item._id, item.name]));
  return (
    <>
      <h2 className="text-2xl font-bold">ตรวจผลต่างสต็อก</h2>
      <RequestState query={items} />
      <ReceiveReport key={`receive/${shopId}`} shopId={shopId} items={names} />
      <PeriodReport key={`period/${shopId}`} shopId={shopId} items={names} />
    </>
  );
}
