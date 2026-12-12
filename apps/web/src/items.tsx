import {
  csvCommitSchema,
  csvPreviewSchema,
  itemProposalSchema,
  itemUpdateSchema,
  openingStockSchema,
} from "@stockwatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { api } from "./api";
import { useAuth } from "./auth";
import { useEmployeeCommands } from "./employee-commands";
import { Panel, RequestState, SaveFeedback } from "./ui";
import { QuantityStepper, useLocations, useStockItems } from "./employee-fields";
import type { PackQuantity } from "./employee-fields";

type Item = {
  _id: string;
  name: string;
  pack_size: number;
  cost_satang?: number;
  min_level: number;
  is_active: boolean;
  status: "active" | "pending";
  kind?: "category" | "product";
  parent_id?: string | null;
};

type Preview = {
  rows: {
    name: string;
    pack_size: number;
    cost_satang: number;
    min_level: number;
    opening_qty: number;
  }[];
  errors: string[];
  preview_key: string | null;
};

const itemKey = (shopId: string) => ["shops", shopId, "items"];
const catalogCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(["category", "product"]),
  parent_id: z
    .string()
    .regex(/^[\da-f]{24}$/)
    .nullable(),
  pack_size: z.number().int().min(1).max(1000).optional(),
  cost_satang: z.number().int().nonnegative().max(100_000_000).optional(),
  min_level: z.number().int().nonnegative().max(1_000_000).optional(),
});
const money = new Intl.NumberFormat("th-TH", {
  style: "currency",
  currency: "THB",
});

function OpeningStock({ shopId }: { shopId: string }) {
  const items = useStockItems(shopId);
  const locations = useLocations(shopId);
  const queryClient = useQueryClient();
  const [locationId, setLocationId] = useState("");
  const [quantities, setQuantities] = useState<Record<string, PackQuantity>>({});
  const save = useMutation({
    mutationFn: (lines: { item_id: string; counted_qty_base: number }[]) =>
      api<{ recorded: number; unchanged: number }>(`/shops/${shopId}/stock/opening`, {
        method: "POST",
        body: openingStockSchema.parse({ location_id: selectedLocation, lines }),
      }),
    onSuccess: async () => {
      setQuantities({});
      await queryClient.invalidateQueries({ queryKey: ["shops", shopId] });
    },
  });
  const activeItems = (items.data ?? []).filter(
    (item) => item.status === "active" && item.is_active,
  );
  const selectedLocation = locationId || locations.data?.[0]?._id || "";

  return (
    <Panel className="grid gap-4">
      <div>
        <h2 className="text-xl font-semibold">บันทึกยอดตั้งต้น</h2>
        <p className="mt-1 text-sm text-stone-300">
          กรอกจำนวนที่มีอยู่จริงก่อนเริ่มใช้ระบบ หน่วยเป็นลังและขวดแยก
          ระบบจะบันทึกเป็นยอดตั้งต้นและห้ามบันทึกซ้ำในจุดเก็บเดิม
        </p>
      </div>
      <RequestState query={items} />
      <RequestState query={locations} />
      {(locations.data?.length ?? 0) > 1 && (
        <label className="stock-field max-w-md">
          จุดเก็บสินค้า
          <select
            className="stock-input"
            value={selectedLocation}
            onChange={(event) => setLocationId(event.target.value)}
            disabled={save.isPending}
          >
            {locations.data?.map((location) => (
              <option key={location._id} value={location._id}>
                {location.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {locations.data?.length === 1 && locations.data[0] && (
        <p className="text-sm text-stone-300">จุดเก็บ {locations.data[0].name}</p>
      )}
      {activeItems.map((item) => (
        <div key={item._id} className="grid gap-3 rounded-xl border border-white/10 p-3">
          <h3 className="font-semibold">{item.name}</h3>
          <QuantityStepper
            item={item}
            value={quantities[item._id]}
            disabled={save.isPending}
            change={(quantity) =>
              setQuantities((current) => ({ ...current, [item._id]: quantity }))
            }
          />
        </div>
      ))}
      <button
        className="stock-button-primary justify-self-start"
        type="button"
        disabled={
          save.isPending ||
          !selectedLocation ||
          !Object.keys(quantities).length ||
          !activeItems.length
        }
        onClick={() => {
          const lines = activeItems.flatMap((item) => {
            const quantity = quantities[item._id];
            return quantity
              ? [{
                  item_id: item._id,
                  counted_qty_base:
                    quantity.crates * item.pack_size + quantity.bottles,
                }]
              : [];
          });
          save.mutate(lines);
        }}
      >
        {save.isPending ? "กำลังบันทึก" : "บันทึกยอดตั้งต้น"}
      </button>
      <SaveFeedback
        error={save.error}
        saved={save.isSuccess}
        message={`บันทึกยอดตั้งต้น ${save.data?.recorded ?? 0} รายการ · ยอดเดิมตรงกัน ${save.data?.unchanged ?? 0} รายการ`}
      />
    </Panel>
  );
}

function ItemImport({ shopId }: { shopId: string }) {
  const queryClient = useQueryClient();
  const [csv, setCsv] = useState("");
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState("");

  const preview = useMutation({
    mutationFn: (source: string) =>
      api<Preview>(`/shops/${shopId}/items/import/preview`, {
        method: "POST",
        body: csvPreviewSchema.parse({ csv: source }),
      }),
  });
  const result = preview.variables === csv ? preview.data : undefined;
  const commit = useMutation({
    mutationFn: ({ source, key }: { source: string; key: string }) =>
      api<{ imported: number }>(`/shops/${shopId}/items/import/commit`, {
        method: "POST",
        body: csvCommitSchema.parse({ csv: source, preview_key: key }),
      }),
    onSuccess: () => {
      setCsv("");
      preview.reset();
      void queryClient.invalidateQueries({ queryKey: itemKey(shopId) });
    },
  });

  function changeCsv(value: string) {
    setCsv(value);
    setFileError("");
    preview.reset();
    commit.reset();
  }

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    setFileLoading(true);
    setFileError("");
    try {
      if (file.size > 600_003) {
        setFileError("ไฟล์ใหญ่เกินกำหนด");
        return;
      }
      const contents = await file.text();
      if (contents.length > 150_000) {
        setFileError("ข้อมูลในไฟล์เกิน 150,000 ตัวอักษร");
        return;
      }
      changeCsv(contents);
    } catch {
      setFileError("อ่านไฟล์ไม่ได้ กรุณาเลือกไฟล์อีกครั้ง");
    } finally {
      setFileLoading(false);
    }
  }

  const busy = preview.isPending || commit.isPending || fileLoading;

  return (
    <Panel className="grid gap-4">
      <h2 className="text-xl font-semibold">นำเข้าสินค้าจาก CSV</h2>
      <div className="grid gap-1 text-sm text-stone-300">
        <p>หัวตารางตามลำดับ</p>
        <code className="break-all">
          name,pack_size,cost,min_level,opening_qty
        </code>
        <p>ต้นทุนเป็นบาทต่อขวด จำนวนขั้นต่ำและยอดยกมาเป็นขวด</p>
      </div>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          commit.reset();
          preview.mutate(csv);
        }}
      >
        <label className="stock-field max-w-md">
          เลือกไฟล์ CSV
          <input
            className="stock-input file:mr-3 file:text-emerald-300"
            type="file"
            accept=".csv,text/csv"
            onChange={(event) => void chooseFile(event)}
            disabled={busy}
          />
        </label>
        <label className="stock-field">
          หรือวางข้อมูล CSV
          <textarea
            className="stock-input min-h-28 font-mono"
            rows={4}
            value={csv}
            maxLength={150_000}
            onChange={(event) => changeCsv(event.target.value)}
            disabled={busy}
            required
          />
        </label>
        <button
          className="stock-button justify-self-start"
          disabled={busy || !csv.trim()}
        >
          {preview.isPending ? "กำลังตรวจสอบ" : "ดูตัวอย่างก่อนนำเข้า"}
        </button>
      </form>
      {fileError && (
        <p role="alert" className="text-rose-300">
          {fileError}
        </p>
      )}
      {preview.isError && (
        <p role="alert" className="text-rose-300">
          ตรวจสอบไฟล์ไม่ได้ กรุณาตรวจข้อมูลแล้วลองอีกครั้ง
        </p>
      )}
      {result && (
        <div className="grid gap-4 border-t border-white/10 pt-4">
          {result.errors.length > 0 && (
            <ul className="list-disc ps-5 text-rose-300" role="alert">
              {result.errors.map((error, index) => (
                <li key={index}>{error}</li>
              ))}
            </ul>
          )}
          {result.rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="stock-table">
                <caption className="mb-2 text-left font-medium">
                  ตัวอย่าง {result.rows.length} รายการ
                </caption>
                <thead>
                  <tr>
                    <th scope="col">สินค้า</th>
                    <th scope="col">ขวดต่อลัง</th>
                    <th scope="col">ต้นทุนต่อขวด</th>
                    <th scope="col">ขั้นต่ำ (ขวด)</th>
                    <th scope="col">ยอดยกมา (ขวด)</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row, index) => (
                    <tr key={index}>
                      <th scope="row">{row.name}</th>
                      <td>{row.pack_size}</td>
                      <td>{money.format(row.cost_satang / 100)}</td>
                      <td>{row.min_level}</td>
                      <td>{row.opening_qty}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {result.preview_key &&
            result.rows.length > 0 &&
            result.errors.length === 0 && (
              <button
                className="stock-button-primary justify-self-start"
                type="button"
                disabled={busy}
                onClick={() => {
                  if (result.preview_key)
                    commit.mutate({ source: csv, key: result.preview_key });
                }}
              >
                {commit.isPending ? "กำลังนำเข้า" : "ยืนยันนำเข้า"}
              </button>
            )}
        </div>
      )}
      <SaveFeedback
        error={null}
        saved={commit.isSuccess}
        message={`นำเข้าแล้ว ${commit.data?.imported ?? 0} รายการ`}
      />
      {commit.isError && (
        <p role="alert" className="text-rose-300">
          นำเข้าไม่ได้ กรุณาดูตัวอย่างใหม่แล้วลองอีกครั้ง
        </p>
      )}
    </Panel>
  );
}

function CatalogTree({ shopId }: { shopId: string }) {
  const queryClient = useQueryClient();
  const items = useQuery({
    queryKey: itemKey(shopId),
    queryFn: ({ signal }) =>
      api<Item[]>(`/shops/${shopId}/items/catalog`, { signal }),
  });
  const [kind, setKind] = useState<"category" | "product">("product");
  const [parent, setParent] = useState("");
  const create = useMutation({
    mutationFn: (body: z.infer<typeof catalogCreateSchema>) =>
      api(`/shops/${shopId}/items/catalog`, {
        method: "POST",
        body: catalogCreateSchema.parse(body),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: itemKey(shopId) });
      setParent("");
    },
  });
  const categories =
    items.data?.filter((item) => item.kind === "category") ?? [];
  const products = items.data?.filter((item) => item.kind !== "category") ?? [];
  const children = new Map<string | null, Item[]>();
  for (const entry of [...categories, ...products]) {
    const parentId = entry.parent_id ?? null;
    children.set(parentId, [...(children.get(parentId) ?? []), entry]);
  }
  const categoryName = (id: string | null) =>
    categories.find((entry) => entry._id === id)?.name ?? "";
  return (
    <Panel className="grid gap-5">
      <div>
        <h2 className="text-xl font-semibold">เพิ่มรายการสินค้า</h2>
        <p className="mt-1 text-sm text-stone-300">
          จัดหมวดหมู่และสินค้าเป็นลำดับชั้นได้
        </p>
      </div>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const name = String(form.get("name")).trim();
          create.mutate({
            name,
            kind,
            parent_id: parent || null,
            ...(kind === "product"
              ? {
                  pack_size: Number(form.get("pack_size") || 1),
                  min_level: Number(form.get("min_level") || 0),
                }
              : {}),
          });
          event.currentTarget.reset();
        }}
      >
        <label className="stock-field">
          ประเภท
          <select
            className="stock-input"
            value={kind}
            onChange={(event) =>
              setKind(event.target.value as "category" | "product")
            }
          >
            <option value="category">หมวดหมู่</option>
            <option value="product">สินค้า</option>
          </select>
        </label>
        <label className="stock-field">
          อยู่ภายใต้
          <select
            className="stock-input"
            value={parent}
            onChange={(event) => setParent(event.target.value)}
          >
            <option value="">ระดับบนสุด</option>
            {categories.map((entry) => (
              <option key={entry._id} value={entry._id}>
                {categoryName(entry.parent_id ?? null)}
                {entry.parent_id ? " / " : ""}
                {entry.name}
              </option>
            ))}
          </select>
        </label>
        <label className="stock-field sm:col-span-2">
          ชื่อ{kind === "category" ? "หมวดหมู่" : "สินค้า"}
          <input className="stock-input" name="name" required maxLength={120} />
        </label>
        {kind === "product" && (
          <>
            <label className="stock-field">
              ขวดต่อลัง
              <input
                className="stock-input"
                name="pack_size"
                type="number"
                min={1}
                max={1000}
                defaultValue={1}
                required
              />
            </label>
            <label className="stock-field">
              ขั้นต่ำ (ขวด)
              <input
                className="stock-input"
                name="min_level"
                type="number"
                min={0}
                defaultValue={0}
                required
              />
            </label>
          </>
        )}
        <button
          className="stock-button-primary sm:col-span-2 justify-self-start"
          disabled={create.isPending}
        >
          {create.isPending
            ? "กำลังบันทึก"
            : kind === "category"
              ? "เพิ่มหมวดหมู่"
              : "เพิ่มสินค้า"}
        </button>
      </form>
      <SaveFeedback
        error={create.error}
        saved={create.isSuccess}
        message="เพิ่มรายการแล้ว"
      />
      <RequestState query={items} />
      {products.length === 0 && categories.length === 0 ? (
        <p className="text-stone-300">
          ยังไม่มีรายการ เริ่มจากเพิ่มสินค้าได้เลย หรือเลือกหมวดหมู่เพื่อจัดกลุ่มสินค้า
        </p>
      ) : (
        <ul className="grid gap-2">
          {(function renderTree(
            parentId: string | null,
            depth = 0,
          ): React.ReactNode {
            return (children.get(parentId) ?? []).map((entry) => (
              <li key={entry._id}>
                <div
                  className="flex items-center justify-between rounded-xl border border-white/10 bg-black/10 px-3 py-3"
                  style={{ marginInlineStart: depth * 20 }}
                >
                  <span>
                    {entry.kind === "category" ? "▸ " : "• "}
                    {entry.name}
                  </span>
                  <span className="text-sm text-stone-300">
                    {entry.kind === "category" ? "หมวดหมู่" : "สินค้า"}
                  </span>
                </div>
                {entry.kind === "category" && (
                  <ul className="mt-2 grid gap-2">
                    {renderTree(entry._id, depth + 1)}
                  </ul>
                )}
              </li>
            ));
          })(null)}
        </ul>
      )}
    </Panel>
  );
}

const proposalDraftSchema = itemProposalSchema.omit({
  client_request_id: true,
});

function ItemProposal() {
  const { post } = useEmployeeCommands();
  const propose = useMutation({
    networkMode: "always",
    mutationFn: (draft: { name: string; pack_size: number }) =>
      post<unknown>(
        "/items/propose",
        proposalDraftSchema.parse(draft),
        `เสนอสินค้า ${draft.name}`,
      ),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const name = String(values.get("name")).trim();
    const pack_size = Number(values.get("pack_size"));

    propose.mutate({ name, pack_size }, { onSuccess: () => form.reset() });
  }

  return (
    <Panel>
      <h2 className="mb-4 text-xl font-semibold">เสนอสินค้าใหม่</h2>
      <form
        className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem_auto] sm:items-end"
        onSubmit={submit}
      >
        <label className="stock-field">
          ชื่อสินค้า
          <input className="stock-input" name="name" required maxLength={120} />
        </label>
        <label className="stock-field">
          ขวดต่อลัง
          <input
            className="stock-input"
            name="pack_size"
            type="number"
            inputMode="numeric"
            min={1}
            max={1000}
            defaultValue={1}
            required
          />
        </label>
        <button className="stock-button-primary" disabled={propose.isPending}>
          ส่งให้ผู้ดูแลร้าน
        </button>
        <div className="sm:col-span-full">
          <SaveFeedback
            error={propose.error}
            saved={propose.isSuccess}
            message={
              propose.data?.state === "queued"
                ? "เก็บข้อเสนอไว้บนเครื่องแล้ว"
                : "ส่งรายการให้ผู้ดูแลร้านแล้ว"
            }
          />
        </div>
      </form>
    </Panel>
  );
}

function ItemEditor({
  item,
  shopId,
  close,
  onSaved,
}: {
  item: Item;
  shopId: string;
  close: () => void;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const approve = item.status === "pending";
  const save = useMutation({
    mutationFn: (fields: FormData) => {
      const [baht = "0", satang = ""] = String(fields.get("cost")).split(".");
      const patch = itemUpdateSchema.parse({
        name: String(fields.get("name")).trim(),
        pack_size: Number(fields.get("pack_size")),
        cost_satang: Number(baht) * 100 + Number(satang.padEnd(2, "0")),
        min_level: Number(fields.get("min_level")),
        is_active: approve || fields.has("is_active"),
        ...(approve ? { status: "active" } : {}),
      });
      return api(`/shops/${shopId}/items/${item._id}`, {
        method: "PATCH",
        body: patch,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: itemKey(shopId) });
      onSaved();
    },
  });

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(new FormData(event.currentTarget));
      }}
    >
      <label className="stock-field">
        ชื่อสินค้า
        <input
          className="stock-input"
          name="name"
          defaultValue={item.name}
          required
          maxLength={120}
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="stock-field">
          ขวดต่อลัง
          <input
            className="stock-input"
            name="pack_size"
            type="number"
            inputMode="numeric"
            min={1}
            max={1000}
            defaultValue={item.pack_size}
            required
          />
        </label>
        <label className="stock-field">
          ขั้นต่ำ (ขวด)
          <input
            className="stock-input"
            name="min_level"
            type="number"
            inputMode="numeric"
            min={0}
            max={1_000_000}
            defaultValue={item.min_level}
            required
          />
        </label>
      </div>
      <label className="stock-field">
        ต้นทุนต่อขวด (บาท)
        <input
          className="stock-input"
          name="cost"
          inputMode="decimal"
          pattern="[0-9]+([.][0-9]{1,2})?"
          defaultValue={((item.cost_satang ?? 0) / 100).toFixed(2)}
          required
        />
      </label>
      {!approve && (
        <label className="stock-checkbox">
          <input
            type="checkbox"
            name="is_active"
            defaultChecked={item.is_active}
          />
          เปิดใช้งาน
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <button className="stock-button-primary" disabled={save.isPending}>
          {approve ? "ยืนยันอนุมัติ" : "บันทึก"}
        </button>
        <button
          className="stock-button"
          type="button"
          onClick={close}
          disabled={save.isPending}
        >
          ยกเลิก
        </button>
      </div>
      <SaveFeedback error={save.error} saved={false} />
    </form>
  );
}

function ItemList({
  shopId,
  canManage,
}: {
  shopId: string;
  canManage: boolean;
}) {
  const items = useQuery({
    queryKey: itemKey(shopId),
    queryFn: ({ signal }) => api<Item[]>(`/shops/${shopId}/items`, { signal }),
  });
  const [editingId, setEditingId] = useState("");
  const [status, setStatus] = useState("all");
  const [saved, setSaved] = useState("");
  const filtered = items.data?.filter(
    (item) =>
      item.kind !== "category" &&
      (status === "all" ||
        (status === "enabled"
          ? item.status === "active" && item.is_active
          : status === "disabled"
            ? item.status === "active" && !item.is_active
            : item.status === "pending")),
  );

  return (
    <>
      <section className="grid gap-4" aria-labelledby="item-list-title">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="item-list-title" className="text-xl font-semibold">
            รายการสินค้า
          </h2>
          {canManage && (
            <label className="stock-field">
              สถานะ
              <select
                className="stock-input"
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                <option value="all">ทุกสถานะ</option>
                <option value="pending">รออนุมัติ</option>
                <option value="enabled">เปิดใช้งาน</option>
                <option value="disabled">ปิดใช้งาน</option>
              </select>
            </label>
          )}
        </div>
        <RequestState query={items} />
        {saved && (
          <p className="text-emerald-300" role="status">
            {saved}
          </p>
        )}
        {filtered?.length === 0 && (
          <Panel>
            <p className="text-stone-300">ไม่มีรายการสินค้าในมุมมองนี้</p>
          </Panel>
        )}
        {!!filtered?.length && (
          <ul className="grid items-start gap-3 sm:grid-cols-2">
            {filtered.map((item) => (
              <li key={item._id} className="stock-panel">
                {canManage && editingId === item._id ? (
                  <ItemEditor
                    item={item}
                    shopId={shopId}
                    close={() => setEditingId("")}
                    onSaved={() => {
                      setEditingId((id) => (id === item._id ? "" : id));
                      setSaved(
                        item.status === "pending"
                          ? "อนุมัติสินค้าแล้ว"
                          : "บันทึกสินค้าแล้ว",
                      );
                    }}
                  />
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="break-all font-semibold">{item.name}</h3>
                      <span
                        className={
                          item.status === "pending"
                            ? "text-sm text-amber-300"
                            : "text-sm text-stone-300"
                        }
                      >
                        {item.status === "pending"
                          ? "รออนุมัติ"
                          : item.is_active
                            ? "เปิดใช้งาน"
                            : "ปิดใช้งาน"}
                      </span>
                    </div>
                    <p className="mt-2 text-sm text-stone-300">
                      {item.pack_size} ขวดต่อลัง
                    </p>
                    {canManage && (
                      <>
                        <p className="mt-1 text-sm text-stone-300">
                          {money.format((item.cost_satang ?? 0) / 100)} ต่อขวด ·
                          ขั้นต่ำ {item.min_level} ขวด
                        </p>
                        <button
                          className="stock-button mt-3"
                          type="button"
                          onClick={() => {
                            setSaved("");
                            setEditingId(item._id);
                          }}
                        >
                          {item.status === "pending" ? "ตรวจและอนุมัติ" : "แก้ไข"}
                        </button>
                      </>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

export function ItemsWorkspace({
  shopId,
  canManage,
  canImport = false,
  treeMode = false,
}: {
  shopId: string;
  canManage: boolean;
  canImport?: boolean;
  treeMode?: boolean;
}) {
  return (
    <>
      {canManage && <OpeningStock shopId={shopId} />}
      {canImport && treeMode && <CatalogTree shopId={shopId} />}
      {canImport && !treeMode && <ItemImport shopId={shopId} />}
      {!canManage && <ItemProposal />}
      <ItemList shopId={shopId} canManage={canManage} />
    </>
  );
}

export function ShopItemsPage() {
  const { activeShop } = useAuth();
  if (!activeShop) return null;
  return (
    <ItemsWorkspace
      key={activeShop.id}
      shopId={activeShop.id}
      canManage={activeShop.role === "shop_admin"}
    />
  );
}
