import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "./api";

export type Receipt = { ref: string; created_at: string; session_id?: string };
type CommandPath =
  | "/restocks"
  | `/restocks/${string}/photos`
  | `/restocks/${string}/receives`
  | `/restocks/${string}/submit`
  | "/counts"
  | "/movements/breakage"
  | `/movements/${string}/undo`
  | "/items/propose";

type PendingCommand = {
  id: string;
  path: CommandPath;
  body: Record<string, unknown>;
  label: string;
  queuedAt: number;
  rejected?: number;
};

type CommandResult<T> = { state: "saved"; data: T } | { state: "queued" };

type Commands = {
  post: <T = Receipt>(
    path: CommandPath,
    body: Record<string, unknown>,
    label: string,
  ) => Promise<CommandResult<T>>;
  entries: PendingCommand[];
  latest: Receipt | null;
  retry: () => void;
  discardRejected: (id: string) => void;
  storageError: boolean;
};

const routePattern =
  /^\/(?:restocks(?:\/[a-f0-9]{24}\/(?:photos|receives|submit))?|counts|movements\/(?:breakage|[a-f0-9]{24}\/undo)|items\/propose)$/;
const CommandsContext = createContext<Commands | null>(null);
const time = new Intl.DateTimeFormat("th-TH", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Asia/Bangkok",
});

export function displayTime(date: string | number) {
  const milliseconds = typeof date === "string" ? Date.parse(date) : date;
  return Number.isFinite(milliseconds) ? time.format(milliseconds) : "—";
}

function readEntries(prefix: string): PendingCommand[] {
  if (typeof localStorage === "undefined") return [];

  const entries: PendingCommand[] = [];
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (!key?.startsWith(prefix)) continue;
    try {
      const entry = JSON.parse(
        localStorage.getItem(key) ?? "null",
      ) as PendingCommand | null;
      if (
        entry &&
        key === prefix + entry.id &&
        routePattern.test(entry.path) &&
        entry.body?.client_request_id === entry.id &&
        Number.isFinite(entry.queuedAt) &&
        typeof entry.label === "string"
      )
        entries.push(entry);
    } catch {
      continue;
    }
  }
  return entries.sort(
    (left, right) =>
      left.queuedAt - right.queuedAt || left.id.localeCompare(right.id),
  );
}

function asReceipt(result: unknown): Receipt | null {
  if (
    !result ||
    typeof result !== "object" ||
    !("ref" in result) ||
    !("created_at" in result)
  )
    return null;
  if (typeof result.ref !== "string" || typeof result.created_at !== "string")
    return null;
  const session_id =
    "session_id" in result && typeof result.session_id === "string"
      ? result.session_id
      : undefined;
  return { ref: result.ref, created_at: result.created_at, session_id };
}

function retryable(error: unknown) {
  return (
    !(error instanceof ApiError) ||
    [401, 403, 408, 429].includes(error.status) ||
    error.status >= 500
  );
}

export function EmployeeCommandProvider({
  children,
  shopId,
  userId,
}: PropsWithChildren<{
  shopId: string;
  userId: string;
}>) {
  const prefix = `stockwatch:queue:${userId}:${shopId}:`;
  const queryClient = useQueryClient();
  const read = useCallback(() => {
    try {
      return readEntries(prefix);
    } catch {
      return [];
    }
  }, [prefix]);
  const [entries, setEntries] = useState(read);
  const [latest, setLatest] = useState<Receipt | null>(null);
  const [storageError, setStorageError] = useState(false);
  const running = useRef(Promise.resolve());
  const replaying = useRef<Promise<void> | null>(null);
  const lastQueued = useRef(0);

  const refresh = useCallback(() => setEntries(read()), [read]);

  const write = useCallback(
    (entry: PendingCommand) => {
      try {
        localStorage.setItem(prefix + entry.id, JSON.stringify(entry));
        setStorageError(false);
      } catch {
        setStorageError(true);
        throw new Error("Could not store an offline request");
      }
      refresh();
    },
    [prefix, refresh],
  );

  const remove = useCallback(
    (id: string) => {
      try {
        localStorage.removeItem(prefix + id);
        setStorageError(false);
        refresh();
      } catch {
        setStorageError(true);
      }
    },
    [prefix, refresh],
  );

  const exclusive = useCallback(
    <T,>(operation: () => Promise<T>) => {
      const next = running.current.then(
        async () =>
          await (navigator.locks?.request(prefix, operation) ?? operation()),
      );
      running.current = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
    [prefix],
  );

  const send = useCallback(
    async <T,>(entry: PendingCommand) => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 15_000);
      try {
        const data = await api<T>(`/shops/${shopId}${entry.path}`, {
          method: "POST",
          body: entry.body,
          signal: controller.signal,
          headers: { "X-Stockwatch-Actor": userId },
        });
        const receipt = asReceipt(data);
        if (receipt) setLatest(receipt);
        void queryClient.invalidateQueries({ queryKey: ["shops", shopId] });
        return data;
      } finally {
        window.clearTimeout(timeout);
      }
    },
    [queryClient, shopId, userId],
  );

  const flush = useCallback(() => {
    replaying.current ??= exclusive(async () => {
      if (!navigator.onLine) return;
      for (const entry of read()) {
        if (entry.rejected !== undefined) continue;
        try {
          await send(entry);
        } catch (error) {
          if (retryable(error)) break;
          if (error instanceof ApiError)
            write({ ...entry, rejected: error.status });
          continue;
        }
        remove(entry.id);
      }
    }).finally(() => {
      replaying.current = null;
    });
    return replaying.current;
  }, [exclusive, read, remove, send, write]);

  useEffect(() => {
    const sync = () => void flush().catch(() => setStorageError(true));
    const storage = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith(prefix)) refresh();
    };
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("storage", storage);
    const timer = window.setInterval(sync, 15_000);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("storage", storage);
      window.clearInterval(timer);
    };
  }, [flush, prefix, refresh]);

  async function post<T = Receipt>(
    path: CommandPath,
    body: Record<string, unknown>,
    label: string,
  ): Promise<CommandResult<T>> {
    return exclusive<CommandResult<T>>(async () => {
      const id = crypto.randomUUID();
      const queuedAt = Math.max(Date.now(), lastQueued.current + 1);
      lastQueued.current = queuedAt;
      const entry = {
        id,
        path,
        body: { ...body, client_request_id: id },
        label,
        queuedAt,
      };
      const pending = read().filter(
        (command) => command.rejected === undefined,
      );

      if (navigator.onLine && pending.length === 0) {
        try {
          return { state: "saved", data: await send<T>(entry) };
        } catch (error) {
          if (!retryable(error)) throw error;
        }
      }
      write(entry);
      return { state: "queued" };
    });
  }

  return (
    <CommandsContext.Provider
      value={{
        post,
        entries,
        latest,
        storageError,
        retry: () => void flush().catch(() => setStorageError(true)),
        discardRejected: (id) => {
          if (
            read().some(
              (entry) => entry.id === id && entry.rejected !== undefined,
            )
          )
            remove(id);
        },
      }}
    >
      {children}
    </CommandsContext.Provider>
  );
}

export function useEmployeeCommands() {
  const context = useContext(CommandsContext);
  if (!context) throw new Error("Employee commands require a shop");
  return context;
}

export function CommandAlerts({ shopId }: { shopId: string }) {
  const { entries, latest, storageError } = useEmployeeCommands();
  const pending = entries.filter(
    (entry) => entry.rejected === undefined,
  ).length;
  const rejected = entries.length - pending;
  return (
    <div className="contents">
      {storageError && (
        <p role="alert" className="text-rose-300">
          เก็บรายการไว้บนเครื่องไม่ได้ กรุณาเชื่อมต่ออินเทอร์เน็ตก่อนบันทึกอีกครั้ง
        </p>
      )}
      {(pending > 0 || rejected > 0) && (
        <div className="stock-panel flex flex-wrap items-center justify-between gap-2 p-3">
          <div className="text-sm" role="status">
            {pending > 0 && (
              <p className="text-amber-200">รอส่ง {pending} รายการ</p>
            )}
            {rejected > 0 && (
              <p className="text-rose-300">ส่งไม่สำเร็จ {rejected} รายการ</p>
            )}
          </div>
          <Link className="stock-link" to={`/shops/${shopId}/pending`}>
            ดูรายการรอส่ง
          </Link>
        </div>
      )}
      {latest && (
        <div
          role="status"
          className="rounded-xl border border-emerald-900 bg-emerald-950/50 px-4 py-3 text-sm text-emerald-100"
        >
          บันทึกแล้ว <strong>{latest.ref}</strong> ·{" "}
          {displayTime(latest.created_at)}
        </div>
      )}
    </div>
  );
}
