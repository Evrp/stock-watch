import {
  countLinesSchema,
  photoSignSchema,
  photoTypeSchema,
} from "@stockwatch/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "./api";
import {
  displayTime,
  useEmployeeCommands,
  type Receipt,
} from "./employee-commands";
import { Panel, RequestState } from "./ui";

export type StockItem = {
  _id: string;
  name: string;
  pack_size: number;
  status: "active" | "pending";
  is_active: boolean;
};
export type Location = { _id: string; name: string };
export type CountLine = { item_id: string; counted_qty_base: number };
export type PackQuantity = { crates: number; bottles: number };

const maxBottles = 1_000_000;
const zero = { crates: 0, bottles: 0 };

export function useStockItems(shopId: string) {
  return useQuery({
    queryKey: ["shops", shopId, "items"],
    queryFn: ({ signal }) =>
      api<StockItem[]>(`/shops/${shopId}/items`, { signal }),
  });
}

export function useLocations(shopId: string) {
  return useQuery({
    queryKey: ["shops", shopId, "locations"],
    queryFn: ({ signal }) =>
      api<Location[]>(`/shops/${shopId}/locations`, { signal }),
  });
}

export function LocationField({
  locations,
  value,
  change,
  disabled,
}: {
  locations: Location[];
  value: string;
  change: (id: string) => void;
  disabled?: boolean;
}) {
  if (locations.length < 2)
    return locations[0] ? (
      <p className="text-sm text-stone-300">จุดเก็บ {locations[0].name}</p>
    ) : null;
  return (
    <label className="stock-field">
      จุดเก็บสินค้า
      <select
        className="stock-input"
        value={value}
        onChange={(event) => change(event.target.value)}
        disabled={disabled}
      >
        {locations.map((location) => (
          <option key={location._id} value={location._id}>
            {location.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function total(quantity: PackQuantity, packSize: number) {
  return quantity.crates * packSize + quantity.bottles;
}

export function QuantityStepper({
  item,
  value = zero,
  change,
  disabled,
}: {
  item: StockItem;
  value?: PackQuantity;
  change: (quantity: PackQuantity) => void;
  disabled?: boolean;
}) {
  const fields =
    item.pack_size === 1
      ? ([{ key: "bottles", label: "ขวด", size: 1 }] as const)
      : ([
          { key: "crates", label: "ลัง", size: item.pack_size },
          { key: "bottles", label: "ขวดแยก", size: 1 },
        ] as const);

  return (
    <div className="grid gap-2">
      <div className="grid gap-3 lg:grid-cols-2">
        {fields.map(({ key, label, size }) => {
          const max = Math.floor(
            (maxBottles - total({ ...value, [key]: 0 }, item.pack_size)) / size,
          );
          const fieldLabel = `${label} ${item.name}`;
          const setValue = (next: number) =>
            change({ ...value, [key]: Math.max(0, Math.min(max, next)) });
          return (
            <div
              key={key}
              className="grid grid-cols-[3rem_minmax(3rem,1fr)_3rem] items-end gap-2"
            >
              <button
                type="button"
                className="stock-button px-0 text-lg"
                aria-label={`ลด ${fieldLabel}`}
                onClick={() => setValue(value[key] - 1)}
                disabled={disabled || value[key] === 0}
              >
                −
              </button>
              <label className="stock-field text-center text-sm">
                {label}
                <input
                  className="stock-input px-1 text-center tabular-nums"
                  type="number"
                  inputMode="numeric"
                  aria-label={fieldLabel}
                  min={0}
                  max={max}
                  step={1}
                  value={value[key] || ""}
                  placeholder="0"
                  disabled={disabled}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    if (Number.isSafeInteger(next)) setValue(next);
                  }}
                />
              </label>
              <button
                type="button"
                className="stock-button px-0 text-lg"
                aria-label={`เพิ่ม ${fieldLabel}`}
                onClick={() => setValue(value[key] + 1)}
                disabled={disabled || value[key] === max}
              >
                +
              </button>
            </div>
          );
        })}
      </div>
      <p className="text-sm text-stone-300">
        รวม{" "}
        <strong className="text-emerald-200">
          {total(value, item.pack_size)}
        </strong>{" "}
        ขวด
      </p>
    </div>
  );
}

export function EmployeeFeedback({
  error,
  result,
}: {
  error: unknown;
  result?: { state: "saved"; data: Receipt } | { state: "queued" };
}) {
  if (error)
    return (
      <p className="text-rose-300" role="alert">
        บันทึกไม่ได้ กรุณาตรวจข้อมูลแล้วลองอีกครั้ง
      </p>
    );
  if (result?.state === "queued")
    return (
      <p className="text-amber-200" role="status">
        เก็บไว้บนเครื่องแล้ว ระบบจะส่งเมื่อเชื่อมต่อได้
      </p>
    );
  if (result?.data)
    return (
      <p className="text-emerald-300" role="status">
        บันทึกแล้ว {result.data.ref} · {displayTime(result.data.created_at)}
      </p>
    );
  return null;
}

export function CountForm({
  items,
  submitLabel,
  submit,
  blocked = false,
}: {
  items: StockItem[];
  submitLabel: string;
  submit: (
    lines: CountLine[],
  ) => Promise<{ state: "saved"; data: Receipt } | { state: "queued" }>;
  blocked?: boolean;
}) {
  const [counts, setCounts] = useState<Record<string, PackQuantity>>({});
  const save = useMutation({
    networkMode: "always",
    mutationFn: submit,
    onSuccess: () => setCounts({}),
  });

  const completed = items.filter(
    (item) => counts[item._id] !== undefined,
  ).length;
  const disabled = blocked || save.isPending;

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const lines = items.flatMap((item) => {
          const quantity = counts[item._id];
          return quantity
            ? [
                {
                  item_id: item._id,
                  counted_qty_base: total(quantity, item.pack_size),
                },
              ]
            : [];
        });
        if (lines.length > 0 && lines.length <= 500)
          save.mutate(countLinesSchema.parse(lines));
      }}
    >
      {items.length === 0 && (
        <p className="text-stone-300">ยังไม่มีสินค้าที่เปิดใช้งาน</p>
      )}
      {items.map((item) => (
        <div
          key={item._id}
          className="grid gap-3 rounded-xl border border-white/10 p-3"
        >
          <div className="flex items-start justify-between gap-2">
            <h3 className="break-words font-semibold">{item.name}</h3>
            {counts[item._id] === undefined && (
              <span className="text-sm text-stone-400">ยังไม่ได้นับ</span>
            )}
          </div>
          <QuantityStepper
            item={item}
            value={counts[item._id]}
            disabled={disabled}
            change={(quantity) =>
              setCounts((current) => ({ ...current, [item._id]: quantity }))
            }
          />
          {counts[item._id] === undefined && (
            <button
              className="stock-button justify-self-start"
              type="button"
              disabled={disabled}
              onClick={() =>
                setCounts((current) => ({ ...current, [item._id]: zero }))
              }
            >
              ยืนยัน 0 ขวด
            </button>
          )}
        </div>
      ))}
      {!!items.length && (
        <p className="text-sm text-stone-300">
          นับแล้ว {completed} จาก {items.length} รายการ
        </p>
      )}
      {completed > 500 && (
        <p className="text-rose-300" role="alert">
          บันทึกได้ครั้งละไม่เกิน 500 รายการ
        </p>
      )}
      <button
        className="stock-button-primary"
        disabled={disabled || completed === 0 || completed > 500}
      >
        {save.isPending
          ? "กำลังบันทึก"
          : completed > 0 && completed < items.length
            ? `${submitLabel} (${completed} รายการที่นับแล้ว)`
            : submitLabel}
      </button>
      <EmployeeFeedback error={save.error} result={save.data} />
    </form>
  );
}

class PhotoUploadError extends Error {}

export function photoUploadMessage(error: unknown) {
  return error instanceof PhotoUploadError
    ? error.message
    : "อัปโหลดรูปไม่ได้ กรุณาลองอีกครั้ง";
}

export async function uploadPhoto(shopId: string, file: File) {
  const metadata = photoSignSchema.safeParse({
    content_type: file.type,
    size: file.size,
  });
  if (!metadata.success)
    throw new PhotoUploadError(
      "รูปต้องเป็น JPEG, PNG หรือ WebP และมีขนาดไม่เกิน 5 MB",
    );

  const signed = await api<{
    upload_url: string;
    photo_url: string;
    headers: Record<string, string>;
  }>(`/shops/${shopId}/photos/sign`, {
    method: "POST",
    body: metadata.data,
  });
  const response = await fetch(signed.upload_url, {
    method: "PUT",
    body: file,
    headers: signed.headers,
    credentials: "same-origin",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) throw new PhotoUploadError("อัปโหลดรูปไม่ได้ กรุณาลองอีกครั้ง");
  return signed.photo_url;
}

export function PhotoField({
  label,
  file,
  change,
  disabled,
}: {
  label: string;
  file: File | null;
  change: (file: File | null) => void;
  disabled?: boolean;
}) {
  return (
    <label className="stock-field">
      {label}
      <input
        className="stock-input file:mr-3 file:text-emerald-300"
        type="file"
        accept={photoTypeSchema.options.join(",")}
        capture="environment"
        onChange={(event) => change(event.target.files?.[0] ?? null)}
        disabled={disabled}
      />
      {file && (
        <span className="break-all text-sm text-emerald-200">{file.name}</span>
      )}
    </label>
  );
}

type Defaults = Record<string, { times: number; quantity: PackQuantity }>;

function readDefaults(key: string): Defaults {
  try {
    return (
      (JSON.parse(localStorage.getItem(key) ?? "{}") as Defaults | null) ?? {}
    );
  } catch {
    return {};
  }
}

function storeDefaults(key: string, defaults: Defaults) {
  try {
    localStorage.setItem(key, JSON.stringify(defaults));
  } catch {
    return;
  }
}

export function MovementForm({
  shopId,
  userId,
  sessionId,
  locationId,
  items,
  blocked,
}: {
  shopId: string;
  userId: string;
  sessionId?: string;
  locationId?: string;
  items: StockItem[];
  blocked?: boolean;
}) {
  const { post } = useEmployeeCommands();
  const kind = sessionId ? "receive" : "breakage";
  const key = `stockwatch:quantities:${userId}:${shopId}:${kind}`;
  const [defaults, setDefaults] = useState(() => readDefaults(key));
  const [selectedId, setSelectedId] = useState("");
  const [labelDraft, setLabelDraft] = useState<{
    itemId: string;
    quantity: PackQuantity;
  } | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoKey, setPhotoKey] = useState(0);
  const [photoIssue, setPhotoIssue] = useState("");
  const [note, setNote] = useState("");

  const sorted = [...items].sort(
    (left, right) =>
      (defaults[right._id]?.times ?? 0) - (defaults[left._id]?.times ?? 0) ||
      left.name.localeCompare(right.name, "th"),
  );
  const item = sorted.find((entry) => entry._id === selectedId) ?? sorted[0];
  const quantity = item
    ? labelDraft?.itemId === item._id
      ? labelDraft.quantity
      : (defaults[item._id]?.quantity ?? zero)
    : zero;
  const save = useMutation({
    networkMode: "always",
    mutationFn: async () => {
      if (!item) throw new Error("No stock item");
      let photo_url: string | undefined;
      if (photo) {
        try {
          photo_url = await uploadPhoto(shopId, photo);
        } catch (error) {
          setPhotoIssue(photoUploadMessage(error));
          throw error;
        }
      }
      const line = {
        item_id: item._id,
        qty_base: total(quantity, item.pack_size),
        note: note.trim() || undefined,
      };
      const result = sessionId
        ? await post(
            `/restocks/${sessionId}/receives`,
            line,
            `รับสินค้า ${item.name}`,
          )
        : await post(
            "/movements/breakage",
            { ...line, location_id: locationId, photo_url },
            `ของแตก ${item.name}`,
          );
      return { result, itemId: item._id, quantity };
    },
    onSuccess: ({ itemId, quantity: saved }) => {
      const next = {
        ...defaults,
        [itemId]: {
          times: (defaults[itemId]?.times ?? 0) + 1,
          quantity: saved,
        },
      };
      setSelectedId(itemId);
      setDefaults(next);
      storeDefaults(key, next);
      setNote("");
      setPhoto(null);
      setPhotoKey((previous) => previous + 1);
    },
  });

  const disabled = blocked || save.isPending;

  if (!item) return <p className="text-stone-300">ยังไม่มีสินค้าที่เปิดใช้งาน</p>;

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || total(quantity, item.pack_size) === 0) return;
        setPhotoIssue("");
        save.mutate();
      }}
    >
      <label className="stock-field">
        สินค้า
        <select
          className="stock-input"
          value={item._id}
          onChange={(event) => {
            setSelectedId(event.target.value);
            setLabelDraft(null);
            save.reset();
          }}
          disabled={disabled}
        >
          {sorted.map((option) => (
            <option key={option._id} value={option._id}>
              {option.name}
            </option>
          ))}
        </select>
      </label>
      <QuantityStepper
        item={item}
        value={quantity}
        disabled={disabled}
        change={(value) => setLabelDraft({ itemId: item._id, quantity: value })}
      />
      <label className="stock-field">
        หมายเหตุ (ไม่บังคับ)
        <input
          className="stock-input"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={500}
          disabled={disabled}
        />
      </label>
      {kind === "breakage" && (
        <PhotoField
          key={photoKey}
          label="รูปของแตก (ไม่บังคับ)"
          file={photo}
          change={setPhoto}
          disabled={disabled}
        />
      )}
      <button
        className="stock-button-primary"
        disabled={disabled || total(quantity, item.pack_size) === 0}
      >
        {save.isPending
          ? "กำลังบันทึก"
          : kind === "receive"
            ? "บันทึกรับสินค้า"
            : "บันทึกของแตก"}
      </button>
      {photoIssue && (
        <p role="alert" className="text-rose-300">
          {photoIssue}
        </p>
      )}
      <EmployeeFeedback
        error={photoIssue ? undefined : save.error}
        result={save.data?.result}
      />
    </form>
  );
}

export function StockLookupNotice({
  items,
  locations,
}: {
  items: ReturnType<typeof useStockItems>;
  locations: ReturnType<typeof useLocations>;
}) {
  return (
    <>
      <RequestState query={items} />
      <RequestState query={locations} />
      {locations.data?.length === 0 && (
        <Panel>
          <p className="text-stone-300">สาขายังไม่มีจุดเก็บสินค้า กรุณาติดต่อผู้ดูแลร้าน</p>
        </Panel>
      )}
    </>
  );
}
