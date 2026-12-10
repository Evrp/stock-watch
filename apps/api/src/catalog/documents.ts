import type { MovementType } from "@stockwatch/shared";
import type { Document, ShopDocument } from "../data";

export interface Tenant extends Document {
  name: string;
  is_active: boolean;
  version: number;
}

export interface Location extends ShopDocument {
  name: string;
}

export interface Item extends ShopDocument {
  name: string;
  normalized_name: string;
  kind?: "category" | "product";
  parent_id?: string | null;
  base_unit: "bottle";
  pack_size: number;
  cost_satang: number;
  min_level: number;
  is_active: boolean;
  status: "active" | "pending";
  proposed_by?: string;
  client_request_id?: string;
}

export interface Movement extends ShopDocument {
  item_id: string;
  location_id: string;
  type: MovementType;
  qty_base: number;
  business_date: string;
  restock_session_id?: string;
  bill_id?: string;
  reverses_id?: string;
  photo_urls: string[];
  note: string;
  client_request_id: string;
  created_by: string;
  created_at: Date;
}
