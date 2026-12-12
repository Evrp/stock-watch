import type { ShopDocument } from "../data";

export type BillStatus =
  "draft" | "confirmed" | "matched" | "mismatch" | "void";
export type SaleStatus = "draft" | "confirmed" | "void";

export interface PurchaseBill extends ShopDocument {
  bill_no: string;
  supplier?: string;
  bill_date: string;
  status: BillStatus;
  entered_by: string;
  entered_at: Date;
  backdated: boolean;
  calc_version: number;
  restock_session_id?: string;
  photo_url?: string;
  replaces_id?: string;
  confirmed_at?: Date;
  voided_at?: Date;
  void_reason?: string;
}

export interface PurchaseBillLine extends ShopDocument {
  bill_id: string;
  item_id: string;
  qty_base: number;
}

export interface BillReconciliation extends ShopDocument {
  bill_id: string;
  item_id: string;
  billed_qty: number;
  received_qty: number;
  diff: number;
  cost_satang: number;
  value_diff_satang: number;
  calc_version: number;
  calculated_at: Date;
}

export interface PosDailySale extends ShopDocument {
  business_date: string;
  status: SaleStatus;
  entered_by: string;
  entered_at: Date;
  backdated: boolean;
  confirmed_at?: Date;
  voided_at?: Date;
  void_reason?: string;
  replaces_id?: string;
}

export interface PosDailySaleLine extends ShopDocument {
  sale_id: string;
  item_id: string;
  qty_sold_base: number;
}
