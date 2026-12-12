import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, Outlet, useSearchParams } from "react-router-dom";
import { objectIdSchema, type RestockStatus } from "@stockwatch/shared";
import { api } from "./api";
import { useAuth } from "./auth";
import { displayTime, useEmployeeCommands } from "./employee-commands";
import {
  CountForm,
  EmployeeFeedback,
  LocationField,
  MovementForm,
  PhotoField,
  photoUploadMessage,
  StockLookupNotice,
  uploadPhoto,
  useLocations,
  useStockItems,
  type StockItem,
} from "./employee-fields";
import { Panel, RequestState } from "./ui";

type Restock = {
  _id: string;
  location_id: string;
  started_at: string;
  submitted_at?: string;
  bill_photo_url?: string;
  goods_photo_url?: string;
  skipped_post_count?: boolean;
  skip_reason?: string;
  received_count: number;
  status: RestockStatus;
};
type RestockDetails = Restock & {
  received: { item_id: string; qty_base: number }[];
};

const labels: Record<RestockStatus, string> = {
  open: "กำลังรับสินค้า",
  submitted: "รอตรวจบิล",
  matched: "ยอดตรงกับบิล",
  mismatch: "ยอดต่างจากบิล",
};

export const employeePages = [
  { path: "receive", label: "รับสินค้า" },
  { path: "count", label: "นับสต็อก" },
  { path: "breakage", label: "ของแตก" },
  { path: "pending", label: "บิลที่รอ" },
  { path: "history", label: "ประวัติฉัน" },
  { path: "help", label: "ช่วยเหลือ" },
];

export function EmployeeRoutes() {
  const { activeShop } = useAuth();
  return activeShop?.role === "employee" ? (
    <Outlet />
  ) : (
    <Navigate to={activeShop ? `/shops/${activeShop.id}/items` : "/"} replace />
  );
}

function useShop() {
  const { activeShop, session } = useAuth();
  if (!activeShop || !session) throw new Error("Shop access is required");
  return { shopId: activeShop.id, userId: session.user.id };
}

function activeOnly(items: StockItem[] | undefined) {
  return (
    items?.filter((item) => item.status === "active" && item.is_active) ?? []
  );
}

function useRestocks(shopId: string) {
  return useQuery({
    queryKey: ["shops", shopId, "restocks"],
    queryFn: ({ signal }) =>
      api<Restock[]>(`/shops/${shopId}/restocks`, { signal }),
  });
}

function RestockPhotos({
  shopId,
  sessionId,
  blocked,
}: {
  shopId: string;
  sessionId: string;
  blocked: boolean;
}) {
  const [bill, setBill] = useState<File | null>(null);
  const [goods, setGoods] = useState<File | null>(null);
  const [photoError, setPhotoError] = useState("");
  const uploads = useRef(new Map<File, string>());
  const { post } = useEmployeeCommands();

  const save = useMutation({
    networkMode: "always",
    mutationFn: async () => {
      if (!bill || !goods) throw new Error("Both photos are required");
      async function upload(file: File) {
        const uploaded = uploads.current.get(file);
        if (uploaded) return uploaded;
        const url = await uploadPhoto(shopId, file);
        uploads.current.set(file, url);
        return url;
      }
      let bill_photo_url: string;
      let goods_photo_url: string;
      try {
        bill_photo_url = await upload(bill);
        goods_photo_url = await upload(goods);
      } catch (error) {
        setPhotoError(photoUploadMessage(error));
        throw error;
      }
      return post(
        `/restocks/${sessionId}/photos`,
        { bill_photo_url, goods_photo_url },
        "รูปบิลและรูปสินค้า",
      );
    },
  });

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        setPhotoError("");
        save.mutate();
      }}
    >
      <PhotoField
        label="รูปบิล"
        file={bill}
        change={(file) => {
          if (bill) uploads.current.delete(bill);
          setBill(file);
        }}
        disabled={blocked || save.isPending}
      />
      <PhotoField
        label="รูปสินค้า"
        file={goods}
        change={(file) => {
          if (goods) uploads.current.delete(goods);
          setGoods(file);
        }}
        disabled={blocked || save.isPending}
      />
      <p className="text-sm text-stone-300">
        JPEG, PNG หรือ WebP ไม่เกิน 5 MB ต่อรูป
      </p>
      <button
        className="stock-button-primary"
        disabled={
          blocked || save.isPending || save.isSuccess || !bill || !goods
        }
      >
        {save.isPending ? "กำลังอัปโหลด" : "บันทึกรูป"}
      </button>
      {photoError && (
        <p role="alert" className="text-rose-300">
          {photoError}
        </p>
      )}
      <EmployeeFeedback
        result={save.data}
        error={photoError ? undefined : save.error}
      />
    </form>
  );
}

function ReceiveSession({
  shopId,
  userId,
  sessionId,
  items,
  startNew,
}: {
  shopId: string;
  userId: string;
  sessionId: string;
  items: StockItem[];
  startNew: () => void;
}) {
  const { entries, post } = useEmployeeCommands();
  const submit = useMutation({
    networkMode: "always",
    mutationFn: () =>
      post(
        `/restocks/${sessionId}/submit`,
        {
          skipped_post_count: true,
          skip_reason: "ใช้ขั้นตอนรับสินค้าแบบย่อ จึงไม่มีการนับหลังรับ",
        },
        "ส่งรายการรับสินค้าให้ผู้ดูแล",
      ),
  });
  const details = useQuery({
    queryKey: ["shops", shopId, "restocks", sessionId],
    queryFn: ({ signal }) =>
      api<RestockDetails>(`/shops/${shopId}/restocks/${sessionId}`, { signal }),
  });
  const session = details.data;

  if (!session)
    return (
      <Panel>
        <RequestState query={details} />
      </Panel>
    );

  if (session.status !== "open") {
    return (
      <Panel className="grid gap-4">
        <div>
          <h3 className="text-xl font-semibold">{labels[session.status]}</h3>
          <p className="mt-1 text-sm text-stone-300">
            {displayTime(session.submitted_at ?? session.started_at)}
          </p>
        </div>
        <button
          className="stock-button-primary justify-self-start"
          type="button"
          onClick={startNew}
        >
          เริ่มรับสินค้าใหม่
        </button>
      </Panel>
    );
  }

  const hasPhotos = Boolean(session.bill_photo_url && session.goods_photo_url);
  const pending = entries.filter(
    (entry) =>
      entry.rejected === undefined &&
      entry.path.startsWith(`/restocks/${sessionId}/`),
  );
  const sendingPhotos = pending.some((entry) => entry.path.endsWith("/photos"));
  const sendingFinal = pending.some((entry) => entry.path.endsWith("/submit"));
  const receiving = pending.filter((entry) =>
    entry.path.endsWith("/receives"),
  ).length;
  const canFinish =
    session.received.reduce((sum, line) => sum + line.qty_base, 0) > 0 ||
    receiving > 0;
  const names = new Map(items.map((item) => [item._id, item.name]));

  return (
    <Panel className="grid gap-5">
      <div>
        <h3 className="text-xl font-semibold">รับสินค้า</h3>
        <p className="mt-1 text-sm text-stone-300">
          {hasPhotos ? "เลือกสินค้าและกรอกจำนวนที่รับจริง" : "ถ่ายรูปบิลและสินค้าที่มาส่ง"}
        </p>
      </div>
      {!hasPhotos ? (
        <RestockPhotos
          shopId={shopId}
          sessionId={sessionId}
          blocked={sendingPhotos}
        />
      ) : (
        <>
          <MovementForm
            shopId={shopId}
            userId={userId}
            sessionId={sessionId}
            items={items}
            blocked={sendingFinal}
          />
          {session.received.length > 0 && (
            <div className="grid gap-2 border-t border-white/10 pt-4">
              <h3 className="font-semibold">ของใหม่ที่ลงรับแล้ว</h3>
              <ul className="grid gap-1 text-sm text-stone-300">
                {session.received.slice(-8).map((line, index) => (
                  <li key={index}>
                    {names.get(line.item_id) ?? "สินค้าเดิม"} · {line.qty_base} ขวด
                  </li>
                ))}
              </ul>
            </div>
          )}
          <button
            className="stock-button justify-self-start"
            type="button"
            disabled={!canFinish || sendingFinal || submit.isPending}
            onClick={() => submit.mutate()}
          >
            {submit.isPending ? "กำลังส่งรายการ" : "ส่งรายการให้ผู้ดูแล"}
          </button>
          <EmployeeFeedback result={submit.data} error={submit.error} />
        </>
      )}
      <RequestState query={details} />
    </Panel>
  );
}

export function ReceivePage() {
  const { shopId, userId } = useShop();
  const { post, entries } = useEmployeeCommands();
  const locations = useLocations(shopId);
  const items = useStockItems(shopId);
  const restocks = useRestocks(shopId);
  const [params, setParams] = useSearchParams();
  const [selectedLocation, setSelectedLocation] = useState("");
  const itemList = activeOnly(items.data);
  const list = locations.data ?? [];
  const locationId = list.some((location) => location._id === selectedLocation)
    ? selectedLocation
    : (list[0]?._id ?? "");
  const waiting = entries.some(
    (entry) => entry.path === "/restocks" && entry.rejected === undefined,
  );
  const open =
    restocks.data?.filter((restock) => restock.status === "open") ?? [];
  const targetSession = objectIdSchema.safeParse(params.get("session"));
  const sessionId = targetSession.success ? targetSession.data : open[0]?._id;
  const openSession = (id: string) => setParams({ session: id });
  const names = new Map(list.map((location) => [location._id, location.name]));
  const start = useMutation({
    networkMode: "always",
    mutationFn: () =>
      post("/restocks", { location_id: locationId }, "เริ่มรอบรับสินค้า"),
    onSuccess: (result) => {
      if (result.state === "saved" && result.data.session_id)
        openSession(result.data.session_id);
    },
  });

  return (
    <div className="grid gap-4">
      <h2 className="text-2xl font-bold">รับสินค้า</h2>
      <StockLookupNotice items={items} locations={locations} />
      <RequestState query={restocks} />
      {open.length > 1 && (
        <label className="stock-field">
          เลือกรอบรับสินค้า
          <select
            className="stock-input"
            value={sessionId}
            onChange={(event) => openSession(event.target.value)}
          >
            {!open.some((session) => session._id === sessionId) && (
              <option value={sessionId}>รอบที่กำลังดู</option>
            )}
            {open.map((session) => (
              <option key={session._id} value={session._id}>
                {names.get(session.location_id) ?? "จุดเก็บสินค้า"} ·{" "}
                {displayTime(session.started_at)}
              </option>
            ))}
          </select>
        </label>
      )}
      {sessionId ? (
        <ReceiveSession
          key={sessionId}
          shopId={shopId}
          userId={userId}
          sessionId={sessionId}
          items={itemList}
          startNew={() => setParams({})}
        />
      ) : (
        locationId && restocks.isSuccess && (
          <Panel className="grid gap-4">
            <div>
              <h3 className="text-xl font-semibold">เริ่มรับสินค้า</h3>
              <p className="mt-2 text-sm text-stone-300">
                ถ่ายรูปของที่มาส่ง แล้วกรอกจำนวนรับจริง ระบบจะบันทึกเข้าสต็อก
              </p>
            </div>
            <LocationField
              locations={list}
              value={locationId}
              change={setSelectedLocation}
              disabled={waiting || start.isPending}
            />
            <button
              className="stock-button-primary justify-self-start"
              type="button"
              disabled={waiting || start.isPending || itemList.length === 0}
              onClick={() => start.mutate()}
            >
              {start.isPending ? "กำลังเริ่มรอบรับ" : "เริ่มรับสินค้า"}
            </button>
            <EmployeeFeedback result={start.data} error={start.error} />
          </Panel>
        )
      )}
    </div>
  );
}

export function CountPage() {
  const { shopId } = useShop();
  const { post } = useEmployeeCommands();
  const locations = useLocations(shopId);
  const items = useStockItems(shopId);
  const [location, setLocation] = useState("");
  const [kind, setKind] = useState<"SHIFT_OPEN" | "SHIFT_CLOSE">("SHIFT_OPEN");
  const list = locations.data ?? [];
  const locationId =
    list.find((entry) => entry._id === location)?._id ?? list[0]?._id;

  return (
    <Panel className="grid gap-4">
      <h2 className="text-xl font-semibold">นับสต็อก</h2>
      <StockLookupNotice items={items} locations={locations} />
      {locationId && (
        <>
          <LocationField
            locations={list}
            value={locationId}
            change={setLocation}
          />
          <label className="stock-field">
            รอบนับ
            <select
              className="stock-input"
              value={kind}
              onChange={(event) =>
                setKind(
                  event.target.value === "SHIFT_CLOSE"
                    ? "SHIFT_CLOSE"
                    : "SHIFT_OPEN",
                )
              }
            >
              <option value="SHIFT_OPEN">เปิดกะ</option>
              <option value="SHIFT_CLOSE">ปิดกะ</option>
            </select>
          </label>
          <CountForm
            key={locationId + kind}
            items={activeOnly(items.data)}
            submitLabel="บันทึกยอดนับ"
            submit={(lines) =>
              post(
                "/counts",
                { location_id: locationId, kind, lines },
                kind === "SHIFT_OPEN" ? "นับเปิดกะ" : "นับปิดกะ",
              )
            }
          />
        </>
      )}
    </Panel>
  );
}

export function BreakagePage() {
  const { shopId, userId } = useShop();
  const locations = useLocations(shopId);
  const items = useStockItems(shopId);
  const [location, setLocation] = useState("");
  const list = locations.data ?? [];
  const locationId =
    list.find((entry) => entry._id === location)?._id ?? list[0]?._id;

  return (
    <Panel className="grid gap-4">
      <h2 className="text-xl font-semibold">บันทึกของแตก</h2>
      <StockLookupNotice items={items} locations={locations} />
      {locationId && (
        <>
          <LocationField
            locations={list}
            value={locationId}
            change={setLocation}
          />
          <MovementForm
            shopId={shopId}
            userId={userId}
            locationId={locationId}
            items={activeOnly(items.data)}
          />
        </>
      )}
    </Panel>
  );
}

export function PendingPage() {
  const { shopId } = useShop();
  const restocks = useRestocks(shopId);
  const { entries, retry, discardRejected } = useEmployeeCommands();
  const pending = restocks.data?.filter(
    (entry) => entry.status === "submitted" || entry.status === "mismatch",
  );

  return (
    <>
      <Panel className="grid gap-3">
        <h2 className="text-xl font-semibold">บิลที่รอตรวจ</h2>
        <RequestState query={restocks} />
        {pending?.length === 0 && (
          <p className="text-stone-300">ไม่มีบิลที่รอตรวจ</p>
        )}
        {!!pending?.length && (
          <ul className="divide-y divide-white/10">
            {pending.map((session) => (
              <li className="grid gap-1 py-3" key={session._id}>
                <p className="font-semibold">{labels[session.status]}</p>
                <p className="text-sm text-stone-300">
                  {session._id.slice(-8).toUpperCase()} ·{" "}
                  {displayTime(session.submitted_at ?? session.started_at)}
                </p>
                {session.skipped_post_count && (
                  <p className="text-sm text-amber-200">
                    ข้ามการนับหลังรับ · {session.skip_reason}
                  </p>
                )}
                <Link
                  className="stock-link justify-self-start"
                  to={`../receive?session=${session._id}`}
                >
                  ดูรอบรับสินค้า
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel className="grid gap-3">
        <h2 className="text-xl font-semibold">รายการรอส่งจากเครื่องนี้</h2>
        {entries.length === 0 && (
          <p className="text-stone-300">ไม่มีรายการรอส่ง</p>
        )}
        {entries.some((entry) => entry.rejected === undefined) && (
          <button
            type="button"
            className="stock-button justify-self-start"
            onClick={retry}
          >
            ลองส่งอีกครั้ง
          </button>
        )}
        {entries.length > 0 && (
          <ul className="divide-y divide-white/10">
            {entries.map((entry) => (
              <li key={entry.id} className="grid gap-1 py-3">
                <p className="font-medium">{entry.label}</p>
                <p
                  className={
                    entry.rejected
                      ? "text-sm text-rose-300"
                      : "text-sm text-amber-200"
                  }
                >
                  {entry.rejected ? "ส่งไม่สำเร็จ" : "รอเชื่อมต่อ"} ·{" "}
                  {displayTime(entry.queuedAt)}
                </p>
                {entry.rejected !== undefined && (
                  <button
                    className="stock-button justify-self-start"
                    type="button"
                    onClick={() => discardRejected(entry.id)}
                  >
                    นำออกจากคิวในเครื่อง
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}

type HistoryEntry = {
  _id: string;
  entity: string;
  entity_id: string;
  action: string;
  created_at: string;
  after: Record<string, unknown> | null;
};

const actionLabels: Record<string, string> = {
  START_RESTOCK: "เริ่มรับสินค้า",
  RESTOCK_PHOTOS: "บันทึกรูปบิลและสินค้า",
  RECEIVE: "รับสินค้า",
  SUBMIT_RESTOCK: "ส่งรายการรับสินค้า",
  COUNT: "นับสต็อก",
  BREAKAGE: "ของแตก",
  UNDO: "บันทึกปรับยอด",
  PROPOSE: "เสนอสินค้าใหม่",
};

function UndoMovement({ id, close }: { id: string; close: () => void }) {
  const { post } = useEmployeeCommands();
  const [reason, setReason] = useState("");
  const undo = useMutation({
    networkMode: "always",
    mutationFn: () =>
      post(
        `/movements/${id}/undo`,
        { note: reason.trim() },
        "ปรับยอดจากรายการเดิม",
      ),
    onSuccess: ({ state }) => {
      if (state === "saved") close();
    },
  });

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        undo.mutate();
      }}
    >
      <label className="stock-field">
        เหตุผลที่ปรับยอด
        <input
          className="stock-input"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          required
          maxLength={500}
          disabled={undo.isPending}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          className="stock-button-primary"
          disabled={
            undo.isPending || !reason.trim() || undo.data?.state === "queued"
          }
        >
          ยืนยันปรับยอด
        </button>
        <button
          className="stock-button"
          type="button"
          onClick={close}
          disabled={undo.isPending}
        >
          ปิด
        </button>
      </div>
      <EmployeeFeedback result={undo.data} error={undo.error} />
    </form>
  );
}

export function HistoryPage() {
  const { shopId } = useShop();
  const { entries } = useEmployeeCommands();
  const items = useStockItems(shopId);
  const history = useQuery({
    queryKey: ["shops", shopId, "history"],
    queryFn: ({ signal }) =>
      api<HistoryEntry[]>(`/shops/${shopId}/history`, { signal }),
  });
  const [now, setNow] = useState(Date.now);
  const [undoId, setUndoId] = useState("");
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);

  const names = new Map(items.data?.map((item) => [item._id, item.name]));
  const reversed = new Set(
    history.data?.flatMap((entry) =>
      typeof entry.after?.reverses_id === "string"
        ? [entry.after.reverses_id]
        : [],
    ),
  );
  const pendingUndo = new Set(
    entries
      .filter((entry) => entry.rejected === undefined)
      .map((entry) => entry.path),
  );

  return (
    <Panel className="grid gap-3">
      <h2 className="text-xl font-semibold">ประวัติของฉัน</h2>
      <RequestState query={history} />
      {history.data?.length === 0 && (
        <p className="text-stone-300">ยังไม่มีประวัติการบันทึก</p>
      )}
      {!!history.data?.length && (
        <ul className="divide-y divide-white/10">
          {history.data.map((entry) => {
            const { after } = entry;
            const action =
              entry.entity === "stock_count" && entry.action === "START_RESTOCK"
                ? "นับก่อนรับสินค้า"
                : entry.entity === "stock_count" &&
                    entry.action === "SUBMIT_RESTOCK"
                  ? "นับหลังรับสินค้า"
                  : (actionLabels[entry.action] ?? "บันทึกรายการ");
            const item =
              typeof after?.item_id === "string"
                ? (names.get(after.item_id) ?? "สินค้าเดิม")
                : undefined;
            const restored = reversed.has(entry.entity_id);
            const queued = pendingUndo.has(
              `/movements/${entry.entity_id}/undo`,
            );
            const time = Date.parse(
              typeof after?.created_at === "string"
                ? after.created_at
                : entry.created_at,
            );
            const canUndo =
              entry.entity === "stock_movement" &&
              (after?.type === "RECEIVE" || after?.type === "BREAKAGE") &&
              now - time <= 5 * 60_000 &&
              !restored &&
              !queued;
            return (
              <li className="grid gap-2 py-3" key={entry._id}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">
                    {action}
                    {item ? ` · ${item}` : ""}
                  </p>
                  <span className="text-sm text-stone-300">
                    {restored
                      ? "ปรับยอดแล้ว"
                      : queued
                        ? "รอส่งการปรับยอด"
                        : "บันทึกแล้ว"}
                  </span>
                </div>
                <p className="text-sm text-stone-300">
                  {entry.entity_id.slice(-8).toUpperCase()} ·{" "}
                  {displayTime(entry.created_at)}
                  {typeof after?.qty_base === "number"
                    ? ` · ${Math.abs(after.qty_base)} ขวด`
                    : ""}
                </p>
                {undoId === entry.entity_id && canUndo ? (
                  <UndoMovement
                    id={entry.entity_id}
                    close={() => setUndoId("")}
                  />
                ) : (
                  canUndo && (
                    <button
                      className="stock-button justify-self-start"
                      type="button"
                      onClick={() => setUndoId(entry.entity_id)}
                    >
                      ปรับยอดรายการนี้
                    </button>
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

export function HelpPage() {
  return (
    <Panel className="grid gap-4">
      <h2 className="text-xl font-semibold">วิธีใช้งาน</h2>
      <dl className="grid gap-3">
        <div>
          <dt className="font-semibold">รับสินค้า</dt>
          <dd className="text-stone-300">
            นับสินค้าที่มีอยู่ ถ่ายรูปบิลและของใหม่ ลงจำนวนของที่รับ แล้วส่งให้ผู้ดูแล
          </dd>
        </div>
        <div>
          <dt className="font-semibold">นับสต็อกและของแตก</dt>
          <dd className="text-stone-300">
            เลือกจุดเก็บ ใส่จำนวนลังและขวดแยก ระบบจะรวมเป็นขวด
          </dd>
        </div>
        <div>
          <dt className="font-semibold">รายการรอส่ง</dt>
          <dd className="text-stone-300">
            เปิดหน้าบิลที่รอดูคิวในเครื่อง ระบบจะลองส่งเมื่อกลับมาออนไลน์
          </dd>
        </div>
        <div>
          <dt className="font-semibold">ปรับยอด</dt>
          <dd className="text-stone-300">
            เปิดประวัติของฉันเพื่อปรับรายการรับหรือของแตกภายใน 5 นาที
          </dd>
        </div>
      </dl>
      <p className="text-stone-300">หากเข้าใช้งานสาขาไม่ได้ กรุณาติดต่อผู้ดูแลร้าน</p>
    </Panel>
  );
}
