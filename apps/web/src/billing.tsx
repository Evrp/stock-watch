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
type RecordStatus = {
  _id: string;
  status: Status;
  backdated?: boolean;
  entered_at: string;
  void_reason?: string;
};
type Bill = RecordStatus & {
  bill_no: string;
  supplier: string;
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
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [photo, setPhoto] = useState<File | null>(null);
  const defaults = Object.fromEntries(
    replacement?.lines.map((line) => [line.item_id, line.qty_base]) ?? [],
  );
  const available = selectableItems(items.data, defaults);
  const initialRestock = fromRestock ?? replacement?.restock_session_id;
  const save = useMutation({
    mutationFn: async (values: FormData) => {
      const input = purchaseBillCreateSchema.parse({
        bill_no: values.get("bill_no"),
        supplier: values.get("supplier"),
        bill_date: values.get("bill_date"),
        restock_session_id: values.get("restock_session_id") || undefined,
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
            เลขที่บิล
            <input
              className="stock-input"
              name="bill_no"
              defaultValue={replacement?.bill_no}
              required
              maxLength={120}
            />
          </label>
          <label className="stock-field">
            ผู้ขาย
            <input
              className="stock-input"
              name="supplier"
              defaultValue={replacement?.supplier}
              required
              maxLength={120}
            />
          </label>
          <label className="stock-field">
            วันที่บิล
            <input
              className="stock-input"
              name="bill_date"
              type="date"
              defaultValue={replacement?.bill_date}
              required
            />
          </label>
          <label className="stock-field">
            เชื่อมรายการรับสินค้า
            <select
              className="stock-input"
              name="restock_session_id"
              defaultValue={
                restocks.some((restock) => restock._id === initialRestock)
                  ? initialRestock
                  : ""
              }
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
        <RequestState query={items} />
        {items.data && (
          <QuantityTable items={available} defaults={defaults} minimum={1} />
        )}
        <button
          className="stock-button-primary justify-self-start"
          disabled={save.isPending || available.length === 0}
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
                  <th scope="col">ผู้ขาย</th>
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
                    <td>{bill.supplier}</td>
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
            <p>
              {record.supplier} · {record.bill_date}
            </p>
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
