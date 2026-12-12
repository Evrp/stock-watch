import type { Role } from "@stockwatch/shared";
import type { PropsWithChildren } from "react";
import { ZodError } from "zod";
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
    let text = "บันทึกไม่ได้ กรุณาตรวจสอบข้อมูลแล้วลองอีกครั้ง";
    if (error instanceof ZodError) {
      text = "ข้อมูลที่กรอกไม่ครบหรือไม่ถูกต้อง กรุณาตรวจสอบแล้วลองอีกครั้ง";
    } else if (error instanceof ApiError) {
      if (error.status === 400)
        text = "ข้อมูลไม่ครบหรือรูปแบบไม่ถูกต้อง กรุณาตรวจจำนวนแล้วลองอีกครั้ง";
      else if (error.status === 401)
        text = "เซสชันหมดอายุ กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่";
      else if (error.status === 403)
        text = "บัญชีนี้ไม่มีสิทธิ์ทำรายการในร้านที่เลือก";
      else if (error.status === 404)
        text = "ไม่พบร้าน จุดเก็บ หรือรายการสินค้า กรุณารีเฟรชหน้า";
      else if (error.status === 409)
        text = error.message || "รายการขัดแย้งกับข้อมูลเดิม กรุณาตรวจสอบอีกครั้ง";
      else if (error.status >= 500)
        text = "ระบบบันทึกขัดข้อง กรุณาลองอีกครั้ง หากยังไม่ผ่านให้แจ้งผู้ดูแลระบบ";
    }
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
