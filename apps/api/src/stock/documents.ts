import type { CountKind, RestockStatus, CountLine } from "@stockwatch/shared";
import type { ShopDocument } from "../data";

export interface StockCount extends ShopDocument {
  location_id: string;
  kind: CountKind;
  counted_by: string;
  counted_at: Date;
  business_date: string;
  restock_session_id?: string;
}

export interface StockCountLine extends ShopDocument, CountLine {
  count_id: string;
}

export interface RestockSession extends ShopDocument {
  location_id: string;
  started_by: string;
  started_at: Date;
  business_date: string;
  pre_count_id?: string;
  post_count_id?: string;
  bill_photo_url?: string;
  goods_photo_url?: string;
  skipped_post_count?: boolean;
  skip_reason?: string;
  submitted_at?: Date;
  received_count: number;
  status: RestockStatus;
}
