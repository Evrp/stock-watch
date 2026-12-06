import type { Role } from "@stockwatch/shared";
import type { PropsWithChildren } from "react";
import { ApiError } from "./api";

export const roleLabels: Record<Role, string> = {
  super_admin: "ผู้ดูแลระบบ",
  shop_admin: "ผู้ดูแลร้าน",
  employee: "พนักงาน",
};

export function Panel({
  children,
  className = "",
}: PropsWithChildren<{ className?: string }>) {
  return <section className={`stock-panel ${className}`}>{children}</section>;
}

export function RequestState({
  query,
}: {
  query: {
    isPending: boolean;
    isError: boolean;
    refetch: () => Promise<unknown>;
  };
}) {
  if (query.isPending)
    return (
      <p role="status" className="text-stone-300">
        กำลังโหลดข้อมูล
      </p>
    );
  if (!query.isError) return null;

  return (
    <div className="flex flex-wrap items-center gap-3">
      <p role="alert" className="text-rose-300">
        โหลดข้อมูลไม่ได้
      </p>
      <button
        className="stock-button"
        type="button"
        onClick={() => void query.refetch()}
      >
        ลองอีกครั้ง
      </button>
    </div>
  );
}

export function SaveFeedback({
  error,
  saved,
  message = "บันทึกแล้ว",
}: {
  error: unknown;
  saved: boolean;
  message?: string;
}) {
  if (error) {
    const text =
      error instanceof ApiError && error.status === 409
        ? "ข้อมูลเปลี่ยนแปลงหรือซ้ำกับรายการเดิม กรุณาตรวจสอบอีกครั้ง"
        : "บันทึกไม่ได้ กรุณาตรวจสอบข้อมูลแล้วลองอีกครั้ง";
    return (
      <p role="alert" className="text-rose-300">
        {text}
      </p>
    );
  }
  return saved ? (
    <p role="status" className="text-emerald-300">
      {message}
    </p>
  ) : null;
}
