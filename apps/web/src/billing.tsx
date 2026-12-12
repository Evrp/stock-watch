import {
  objectIdSchema,
  posDailySaleCreateSchema,
  purchaseBillCreateSchema,
  voidRecordSchema,
} from "@stockwatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Link,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { api } from "./api";
import { useAuth } from "./auth";
import { displayTime } from "./employee-commands";
import {
  PhotoField,
  uploadPhoto,
  useStockItems,
  type StockItem,
} from "./employee-fields";
import { Panel, RequestState, SaveFeedback } from "./ui";

export const adminBillingPages = [
  { path: "bills", label: "บิลซื้อ" },
  { path: "sales", label: "ยอดขาย POS" },
  { path: "variance", label: "ตรวจผลต่าง" },
];

type Status = "draft" | "confirmed" | "matched" | "mismatch" | "void";
const labels: Record<Status, string> = {
  draft: "รอยืนยัน",
  confirmed: "ยืนยันแล้ว",
  matched: "ยอดตรง",
  mismatch: "ยอดต่าง",
  void: "ยกเลิกแล้ว",
};

export function AdminRoutes() {
  const { activeShop } = useAuth();
  if (activeShop?.role === "shop_admin") return <Outlet />;
  return (
    <Navigate to={activeShop ? `/shops/${activeShop.id}/items` : "/"} replace />
  );
}

export function useAdminShop() {
  const { activeShop } = useAuth();
  if (!activeShop) throw new Error("Shop access is required");
  return activeShop.id;
}

type Restock = {
  _id: string;
  status: "open" | "submitted" | "matched" | "mismatch";
  started_at: string;
  submitted_at?: string;
  bill_photo_url?: string;
};
type RestockDetail = Restock & {
  received: { item_id: string; qty_base: number }[];
};
type RecordStatus = {
  _id: string;
  status: Status;
  backdated?: boolean;
  entered_at: string;
  void_reason?: string;
};
type Bill = RecordStatus & {
  bill_no: string;
  bill_date: string;
  restock_session_id?: string;
  photo_url?: string;
  calc_version: number;
};
type BillDetail = Bill & {
  lines: { item_id: string; qty_base: number }[];
  reconciliation: {
    item_id: string;
    billed_qty: number;
    received_qty: number;
    diff: number;
    value_diff_satang: number;
  }[];
  total_mismatch_satang: number;
};
type Sale = RecordStatus & { business_date: string };
type SaleDetail = Sale & {
  lines: { item_id: string; qty_sold_base: number }[];
};

export function useShopResource<T>(
  shopId: string,
  resource: string,
  id?: string,
  enabled = true,
) {
  const path = id ? `${resource}/${id}` : resource;
  return useQuery({
    queryKey: id
      ? ["shops", shopId, resource, id]
      : ["shops", shopId, resource],
    queryFn: ({ signal }) => api<T>(`/shops/${shopId}/${path}`, { signal }),
    enabled,
  });
}

function StatusLabel({ record }: { record: RecordStatus }) {
  const color =
    record.status === "mismatch" || record.status === "draft"
      ? "text-amber-200"
      : "text-stone-200";
  return (
    <span className={color}>
      {labels[record.status]}
      {record.backdated && (
        <>
          {" "}
          · <span className="text-amber-200">บันทึกย้อนหลัง</span>
        </>
      )}
    </span>
  );
}

function makeLines(values: FormData, items: StockItem[]) {
  return items.flatMap(({ _id }) => {
    const raw = values.get(_id);
    return typeof raw === "string" && raw !== ""
      ? [{ item_id: _id, quantity: Number(raw) }]
      : [];
  });
}

function todayInBangkok() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function previewBillNumber(bills: Bill[], billDate: string) {
  const prefix = `INVC${billDate.replaceAll("-", "")}-`;
  const lastNumber = bills.reduce((max, bill) => {
    if (!bill.bill_no.startsWith(prefix)) return max;
    const sequence = Number(bill.bill_no.slice(prefix.length));
    return Number.isSafeInteger(sequence) ? Math.max(max, sequence) : max;
  }, 0);
  return `${prefix}${String(lastNumber + 1).padStart(3, "0")}`;
}

function BillDatePicker({
  value,
  change,
}: {
  value: string;
  change: (value: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const selected = value ? new Date(`${value}T00:00:00.000Z`) : new Date(`${todayInBangkok()}T00:00:00.000Z`);
  const [visibleMonth, setVisibleMonth] = useState(() => new Date(Date.UTC(selected.getUTCFullYear(), selected.getUTCMonth(), 1)));
  const year = visibleMonth.getUTCFullYear();
  const month = visibleMonth.getUTCMonth();
  const monthTitle = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" }).format(visibleMonth);
  const weekdays = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
  const firstDay = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cellCount = Math.ceil((firstDay + daysInMonth) / 7) * 7;
  const today = todayInBangkok();
  const formatDate = (date: Date) => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
  const formatThaiDate = (date: string) => new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00.000Z`));

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: MouseEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", dismiss);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", dismiss);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <label className="stock-field">
      วันที่บิล
      <span className="relative block" ref={root}>
        <input type="hidden" name="bill_date" value={value} required />
        <button
          className="stock-input flex items-center justify-between text-left"
          type="button"
          aria-label="เปิดปฏิทินวันที่บิล"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
        >
          <span>{value ? formatThaiDate(value) : "เลือกวันที่บิล"}</span>
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            className="size-5"
          >
            <rect x="3.5" y="5" width="17" height="16" rx="2" />
            <path d="M7.5 3v4M16.5 3v4M4 9.5h16" />
          </svg>
        </button>
        {open && (
          <div className="bill-calendar" role="dialog" aria-label="เลือกวันที่บิล">
            <div className="bill-calendar-header">
              <strong>{monthTitle}</strong>
              <div className="flex gap-1">
                <button type="button" className="bill-calendar-nav" aria-label="เดือนก่อนหน้า" onClick={() => setVisibleMonth(new Date(Date.UTC(year, month - 1, 1)))}>‹</button>
                <button type="button" className="bill-calendar-nav" aria-label="เดือนถัดไป" onClick={() => setVisibleMonth(new Date(Date.UTC(year, month + 1, 1)))}>›</button>
              </div>
            </div>
            <div className="bill-calendar-grid" role="grid">
              {weekdays.map((weekday) => <span className="bill-calendar-weekday" key={weekday}>{weekday}</span>)}
              {Array.from({ length: cellCount }, (_, index) => {
                const day = index - firstDay + 1;
                const date = new Date(Date.UTC(year, month, day));
                const iso = formatDate(date);
                const inMonth = day > 0 && day <= daysInMonth;
                const isSelected = iso === value;
                const isToday = iso === today;
                return (
                  <button
                    key={iso}
                    type="button"
                    role="gridcell"
                    aria-label={formatThaiDate(iso)}
                    aria-pressed={isSelected}
                    className={`bill-calendar-day${inMonth ? "" : " is-outside"}${isSelected ? " is-selected" : ""}${isToday ? " is-today" : ""}`}
                    onClick={() => { change(iso); setVisibleMonth(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))); setOpen(false); }}
                  >{date.getUTCDate()}</button>
                );
              })}
            </div>
            <div className="bill-calendar-footer">
              <button type="button" onClick={() => { change(""); setOpen(false); }}>ล้าง</button>
              <button type="button" onClick={() => { change(today); setVisibleMonth(new Date(`${today}T00:00:00.000Z`)); setOpen(false); }}>วันนี้</button>
            </div>
          </div>
        )}
      </span>
    </label>
  );
}

function QuantityTable({
  items,
  defaults,
  minimum,
}: {
  items: StockItem[];
  defaults?: Record<string, number>;
  minimum: number;
}) {
  if (!items.length) return <p className="text-stone-300">ยังไม่มีสินค้าให้บันทึก</p>;
  return (
    <div className="overflow-x-auto">
      <table className="stock-table">
        <thead>
          <tr>
            <th scope="col">สินค้า</th>
            <th scope="col">จำนวน (ขวด)</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item._id}>
              <th scope="row">
                {item.name}
                {!item.is_active && (
                  <span className="block text-xs text-stone-400">ปิดใช้งาน</span>
                )}
              </th>
              <td>
                <input
                  className="stock-input w-28"
                  name={item._id}
                  type="number"
                  inputMode="numeric"
                  min={minimum}
                  max={1_000_000}
                  step={1}
                  aria-label={`จำนวน ${item.name}`}
                  defaultValue={defaults?.[item._id]}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function selectableItems(
  items: StockItem[] | undefined,
  defaults?: Record<string, number>,
) {
  return (items ?? []).filter(
    (item) =>
      item.status === "active" &&
      (item.is_active || defaults?.[item._id] !== undefined),
  );
}

function RecordActions({
  shopId,
  resource,
  record,
}: {
  shopId: string;
  resource: "bills" | "sales";
  record: RecordStatus;
}) {
  const queryClient = useQueryClient();
  const [showVoid, setShowVoid] = useState(false);
  const change = useMutation({
    mutationFn: ({
      action,
      reason,
    }: {
      action: "confirm" | "void";
      reason?: unknown;
    }) =>
      api(`/shops/${shopId}/${resource}/${record._id}/${action}`, {
        method: "POST",
        body: action === "void" ? voidRecordSchema.parse({ reason }) : {},
      }),
    onSuccess: async () => {
      setShowVoid(false);
      await queryClient.invalidateQueries({ queryKey: ["shops", shopId] });
    },
  });

  if (record.status === "void") {
    return record.void_reason ? (
      <p className="text-stone-300">เหตุผลที่ยกเลิก {record.void_reason}</p>
    ) : null;
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        {record.status === "draft" && (
          <button
            className="stock-button-primary"
            type="button"
            disabled={change.isPending}
            onClick={() => change.mutate({ action: "confirm" })}
          >
            ยืนยันรายการ
          </button>
        )}
        <button
          className="stock-button"
          type="button"
          disabled={change.isPending}
          onClick={() => {
            change.reset();
            setShowVoid(!showVoid);
          }}
        >
          {showVoid ? "กลับ" : "ยกเลิกรายการ"}
        </button>
      </div>
      {showVoid && (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            change.mutate({
              action: "void",
              reason: new FormData(event.currentTarget).get("reason"),
            });
          }}
        >
          <label className="stock-field">
            เหตุผลที่ยกเลิก
            <textarea
              className="stock-input"
              name="reason"
              required
              maxLength={500}
              rows={2}
            />
          </label>
          <button
            className="stock-button justify-self-start text-rose-200"
            disabled={change.isPending}
          >
            ยืนยันการยกเลิก
          </button>
        </form>
      )}
      <SaveFeedback error={change.error} saved={change.isSuccess} />
    </div>
  );
}

function NewBillForm({
  shopId,
  restocks,
  fromRestock,
  replacement,
}: {
  shopId: string;
  restocks: Restock[];
  fromRestock?: string;
  replacement?: BillDetail;
}) {
  const items = useStockItems(shopId);
  const bills = useShopResource<Bill[]>(shopId, "bills");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState("");
  const initialRestock = fromRestock ?? replacement?.restock_session_id;
  const [restockSessionId, setRestockSessionId] = useState(initialRestock ?? "");
  const [billDate, setBillDate] = useState(
    replacement?.bill_date ?? todayInBangkok(),
  );
  const restockDetail = useShopResource<RestockDetail>(
    shopId,
    "restocks",
    restockSessionId || undefined,
    Boolean(restockSessionId),
  );
  const receivedDefaults = Object.fromEntries(
    (restockDetail.data?.received ?? []).map((line) => [
      line.item_id,
      line.qty_base,
    ]),
  );
  const defaults = replacement
    ? Object.fromEntries(
        replacement.lines.map((line) => [line.item_id, line.qty_base]),
      )
    : receivedDefaults;
  const available = selectableItems(items.data, defaults);
  const billNoPreview = bills.data
    ? previewBillNumber(bills.data, billDate)
    : `INVC${billDate.replaceAll("-", "")}-…`;

  useEffect(() => {
    if (!photo) {
      setPhotoPreviewUrl("");
      return;
    }
    const url = URL.createObjectURL(photo);
    setPhotoPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  const save = useMutation({
    mutationFn: async (values: FormData) => {
      const input = purchaseBillCreateSchema.parse({
        bill_date: values.get("bill_date"),
        restock_session_id: restockSessionId || undefined,
        replaces_id: replacement?._id,
        lines: makeLines(values, available).map((line) => ({
          item_id: line.item_id,
          qty_base: line.quantity,
        })),
      });
      const photo_url = photo ? await uploadPhoto(shopId, photo) : undefined;
      return api<Bill>(`/shops/${shopId}/bills`, {
        method: "POST",
        body: { ...input, photo_url },
      });
    },
    onSuccess: (bill) => {
      void queryClient.invalidateQueries({ queryKey: ["shops", shopId] });
      void navigate(`/shops/${shopId}/bills/${bill._id}`);
    },
  });

  return (
    <Panel>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3">
        <h2 className="text-xl font-semibold">
          {replacement ? "บันทึกบิลแทนรายการเดิม" : "ลงบิลซื้อ"}
        </h2>
        {replacement && (
          <Link className="stock-link" to={`/shops/${shopId}/bills#bill-form`}>
            ลงบิลใหม่
          </Link>
        )}
      </div>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate(new FormData(event.currentTarget));
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="stock-field">
            เลขที่บิล (รันอัตโนมัติ)
            <input className="stock-input" value={billNoPreview} readOnly />
          </label>
          <BillDatePicker value={billDate} change={setBillDate} />
          <label className="stock-field">
            เชื่อมรายการรับสินค้า
            <select
              className="stock-input"
              value={restockSessionId}
              onChange={(event) => setRestockSessionId(event.target.value)}
              disabled={save.isPending}
            >
              <option value="">ยังไม่เชื่อมรายการรับ</option>
              {restocks.map((restock) => (
                <option key={restock._id} value={restock._id}>
                  {displayTime(restock.submitted_at ?? restock.started_at)} ·{" "}
                  {restock._id.slice(-6).toUpperCase()}
                </option>
              ))}
            </select>
          </label>
        </div>
        <PhotoField
          label="รูปบิลเพิ่มเติม (ถ้ามี)"
          file={photo}
          change={setPhoto}
          disabled={save.isPending}
        />
        {(photoPreviewUrl || restockDetail.data?.bill_photo_url) && (
          <a
            className="stock-link justify-self-start"
            href={photoPreviewUrl || restockDetail.data?.bill_photo_url}
            target="_blank"
            rel="noreferrer"
          >
            ดูรูปบิล
          </a>
        )}
        <RequestState query={items} />
        {restockSessionId && <RequestState query={restockDetail} />}
        {restockSessionId && restockDetail.data?.received.length ? (
          <p className="text-sm text-emerald-200">
            เติมจำนวนจากรายการรับสินค้าแล้ว ตรวจทานและปรับให้ตรงกับบิลก่อนบันทึก
          </p>
        ) : null}
        {items.data && (!restockSessionId || restockDetail.isSuccess) && (
          <QuantityTable
            key={`${restockSessionId}:${JSON.stringify(defaults)}`}
            items={available}
            defaults={defaults}
            minimum={1}
          />
        )}
        <button
          className="stock-button-primary justify-self-start"
          disabled={
            save.isPending ||
            available.length === 0 ||
            Boolean(restockSessionId && !restockDetail.isSuccess)
          }
        >
          {save.isPending ? "กำลังบันทึก" : "บันทึกบิลรอยืนยัน"}
        </button>
        <SaveFeedback error={save.error} saved={save.isSuccess} />
      </form>
    </Panel>
  );
}

export function BillsPage() {
  const shopId = useAdminShop();
  const [search] = useSearchParams();
  const { hash } = useLocation();
  const formRegion = useRef<HTMLDivElement>(null);
  const rawId = objectIdSchema.safeParse(search.get("replaces"));
  const bills = useShopResource<Bill[]>(shopId, "bills");
  const restocks = useShopResource<Restock[]>(shopId, "restocks");
  const replaced = useShopResource<BillDetail>(
    shopId,
    "bills",
    rawId.data ?? "none",
    rawId.success,
  );
  const linked = new Set(
    bills.data
      ?.filter((bill) => bill.status !== "void")
      .map((bill) => bill.restock_session_id),
  );
  const pending =
    restocks.data?.filter(
      (restock) => restock.status === "submitted" && !linked.has(restock._id),
    ) ?? [];
  const canReplace = !rawId.success || replaced.data?.status === "void";
  const canEnterBill = Boolean(bills.data && restocks.data && canReplace);

  useEffect(() => {
    if (hash === "#bill-form" && canEnterBill) formRegion.current?.focus();
  }, [hash, canEnterBill, search]);

  return (
    <>
      <h2 className="text-2xl font-bold">บิลซื้อ</h2>
      <Panel className="grid gap-3">
        <h3 className="text-xl font-semibold">รายการรับสินค้าที่ยังไม่ลงบิล</h3>
        <RequestState query={bills} />
        <RequestState query={restocks} />
        {restocks.data && bills.data && pending.length === 0 && (
          <p className="text-stone-300">ไม่มีรายการที่รอลงบิล</p>
        )}
        {pending.length > 0 && (
          <ul className="divide-y divide-white/10">
            {pending.map((restock) => (
              <li
                key={restock._id}
                className="flex flex-wrap items-center gap-x-3"
              >
                <span>
                  {displayTime(restock.submitted_at ?? restock.started_at)}
                </span>
                <Link
                  className="stock-link"
                  to={`?restock=${restock._id}#bill-form`}
                >
                  ลงบิล
                </Link>
                {restock.bill_photo_url && (
                  <a
                    className="stock-link"
                    href={restock.bill_photo_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    ดูรูปบิล
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel>
        <h3 className="mb-3 text-xl font-semibold">ประวัติบิล</h3>
        {bills.data?.length === 0 && (
          <p className="text-stone-300">ยังไม่มีบิลซื้อ</p>
        )}
        {!!bills.data?.length && (
          <div className="overflow-x-auto">
            <table className="stock-table">
              <thead>
                <tr>
                  <th scope="col">วันที่บิล</th>
                  <th scope="col">เลขที่บิล</th>
                  <th scope="col">สถานะ</th>
                </tr>
              </thead>
              <tbody>
                {bills.data.map((bill) => (
                  <tr key={bill._id}>
                    <td>{bill.bill_date}</td>
                    <th scope="row">
                      <Link className="stock-link" to={bill._id}>
                        {bill.bill_no}
                      </Link>
                    </th>
                    <td>
                      <StatusLabel record={bill} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <div id="bill-form" ref={formRegion} tabIndex={-1}>
        {rawId.success && <RequestState query={replaced} />}
        {canEnterBill && (
          <NewBillForm
            key={
              shopId +
              (search.get("restock") ?? "") +
              (replaced.data?._id ?? "")
            }
            shopId={shopId}
            restocks={pending}
            fromRestock={search.get("restock") ?? undefined}
            replacement={replaced.data}
          />
        )}
        {replaced.data && replaced.data.status !== "void" && (
          <Panel>
            <p role="alert">ยกเลิกบิลเดิมก่อนบันทึกรายการใหม่</p>
          </Panel>
        )}
      </div>
    </>
  );
}

const baht = new Intl.NumberFormat("th-TH", {
  style: "currency",
  currency: "THB",
});

export function BillPage() {
  const shopId = useAdminShop();
  const { billId } = useParams();
  const id = objectIdSchema.safeParse(billId);
  const bill = useShopResource<BillDetail>(
    shopId,
    "bills",
    id.data ?? "none",
    id.success,
  );
  const items = useStockItems(shopId);
  const names = new Map(items.data?.map((item) => [item._id, item.name]));
  const record = bill.data;

  return (
    <>
      <Link
        className="stock-link justify-self-start"
        to={`/shops/${shopId}/bills`}
      >
        กลับรายการบิล
      </Link>
      {!id.success ? (
        <Panel>
          <p role="alert">ไม่พบเลขอ้างอิงบิล</p>
        </Panel>
      ) : (
        <RequestState query={bill} />
      )}
      {record && (
        <>
          <Panel className="grid gap-3">
            <h2 className="text-2xl font-bold">บิล {record.bill_no}</h2>
            <p>วันที่บิล {record.bill_date}</p>
            <StatusLabel record={record} />
            <p className="text-sm text-stone-300">
              บันทึก {displayTime(record.entered_at)}
            </p>
            {record.photo_url && (
              <a
                className="stock-link justify-self-start"
                href={record.photo_url}
                target="_blank"
                rel="noreferrer"
              >
                ดูรูปบิล
              </a>
            )}
            <RecordActions shopId={shopId} resource="bills" record={record} />
            {record.status === "void" && !bill.isFetching && (
              <Link
                className="stock-button-primary justify-self-start"
                to={`/shops/${shopId}/bills?replaces=${record._id}#bill-form`}
              >
                บันทึกบิลแทนรายการนี้
              </Link>
            )}
          </Panel>
          <Panel>
            <h3 className="mb-3 text-xl font-semibold">
              {record.reconciliation.length ? "ผลตรวจบิล" : "รายการในบิล"}
            </h3>
            {record.reconciliation.length > 0 ? (
              <>
                <p className="mb-2 text-stone-300">
                  มูลค่าผลต่างรวม {baht.format(record.total_mismatch_satang / 100)}
                </p>
                <div className="overflow-x-auto">
                  <table className="stock-table">
                    <thead>
                      <tr>
                        {[
                          "สินค้า",
                          "ตามบิล",
                          "รับจริง",
                          "ต่าง (ขวด)",
                          "มูลค่าผลต่าง",
                        ].map((label) => (
                          <th key={label} scope="col">
                            {label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {record.reconciliation.map((line) => (
                        <tr key={line.item_id}>
                          <th scope="row">
                            {names.get(line.item_id) ?? line.item_id}
                          </th>
                          <td>{line.billed_qty}</td>
                          <td>{line.received_qty}</td>
                          <td>{line.diff}</td>
                          <td>{baht.format(line.value_diff_satang / 100)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <ul className="divide-y divide-white/10">
                {record.lines.map((line) => (
                  <li
                    key={line.item_id}
                    className="flex justify-between gap-3 py-2"
                  >
                    <span>{names.get(line.item_id) ?? line.item_id}</span>
                    <span>{line.qty_base} ขวด</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </>
      )}
    </>
  );
}

function NewSaleForm({
  shopId,
  replacement,
  open,
}: {
  shopId: string;
  replacement?: SaleDetail;
  open: (id: string) => void;
}) {
  const items = useStockItems(shopId);
  const queryClient = useQueryClient();
  const defaults = Object.fromEntries(
    replacement?.lines.map((line) => [line.item_id, line.qty_sold_base]) ?? [],
  );
  const available = selectableItems(items.data, defaults);
  const save = useMutation({
    mutationFn: (values: FormData) =>
      api<Sale>(`/shops/${shopId}/sales`, {
        method: "POST",
        body: posDailySaleCreateSchema.parse({
          business_date: values.get("business_date"),
          lines: makeLines(values, available).map((line) => ({
            item_id: line.item_id,
            qty_sold_base: line.quantity,
          })),
        }),
      }),
    onSuccess: (sale) => {
      void queryClient.invalidateQueries({ queryKey: ["shops", shopId] });
      open(sale._id);
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    save.mutate(new FormData(form), { onSuccess: () => form.reset() });
  }

  return (
    <Panel>
      <h3 className="mb-3 text-xl font-semibold">
        {replacement ? "บันทึกยอด POS แทนรายการเดิม" : "ลงยอดขายจาก POS"}
      </h3>
      <form className="grid gap-4" onSubmit={submit}>
        <label className="stock-field max-w-xs">
          วันที่ตามรอบร้าน
          <input
            className="stock-input"
            name="business_date"
            type="date"
            defaultValue={replacement?.business_date}
            required
          />
        </label>
        <p className="text-sm text-stone-300">
          ใส่ 0 เมื่อสินค้านั้นขายไม่ได้ในวันดังกล่าว ช่องว่างจะถือว่าข้อมูลยังไม่ครบ
        </p>
        <RequestState query={items} />
        {items.data && (
          <QuantityTable items={available} defaults={defaults} minimum={0} />
        )}
        <button
          className="stock-button-primary justify-self-start"
          disabled={save.isPending || available.length === 0}
        >
          {save.isPending ? "กำลังบันทึก" : "บันทึกยอดรอยืนยัน"}
        </button>
        <SaveFeedback error={save.error} saved={save.isSuccess} />
      </form>
    </Panel>
  );
}

export function SalesPage() {
  const shopId = useAdminShop();
  const sales = useShopResource<Sale[]>(shopId, "sales");
  const items = useStockItems(shopId);
  const names = new Map(items.data?.map((item) => [item._id, item.name]));
  const [selected, setSelected] = useState("");
  const [replace, setReplace] = useState(false);
  const detail = useShopResource<SaleDetail>(
    shopId,
    "sales",
    selected || "none",
    Boolean(selected),
  );
  const sale = detail.data;

  function open(id: string) {
    setReplace(false);
    setSelected(id);
  }

  return (
    <>
      <h2 className="text-2xl font-bold">ยอดขาย POS</h2>
      <Panel>
        <h3 className="mb-3 text-xl font-semibold">ประวัติยอดขาย</h3>
        <RequestState query={sales} />
        {sales.data?.length === 0 && (
          <p className="text-stone-300">ยังไม่มียอดขายที่บันทึก</p>
        )}
        {!!sales.data?.length && (
          <ul className="divide-y divide-white/10">
            {sales.data.map((record) => (
              <li
                key={record._id}
                className="flex flex-wrap items-center gap-x-3"
              >
                <button
                  className="stock-link"
                  type="button"
                  onClick={() => open(record._id)}
                >
                  {record.business_date}
                </button>
                <StatusLabel record={record} />
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {selected && <RequestState query={detail} />}
      {sale && (
        <Panel className="grid gap-3" key={sale._id}>
          <h3 className="text-xl font-semibold">ยอดขาย {sale.business_date}</h3>
          <StatusLabel record={sale} />
          <p className="text-sm text-stone-300">
            บันทึก {displayTime(sale.entered_at)}
          </p>
          <ul className="divide-y divide-white/10">
            {sale.lines.map((line) => (
              <li
                key={line.item_id}
                className="flex justify-between gap-3 py-2"
              >
                <span>{names.get(line.item_id) ?? line.item_id}</span>
                <span>{line.qty_sold_base} ขวด</span>
              </li>
            ))}
          </ul>
          <RecordActions shopId={shopId} resource="sales" record={sale} />
          {sale.status === "void" && (
            <button
              className="stock-button justify-self-start"
              type="button"
              onClick={() => setReplace(true)}
            >
              บันทึกยอดแทนรายการนี้
            </button>
          )}
        </Panel>
      )}
      <NewSaleForm
        key={shopId + (replace ? selected : "")}
        shopId={shopId}
        open={open}
        replacement={replace ? sale : undefined}
      />
    </>
  );
}
