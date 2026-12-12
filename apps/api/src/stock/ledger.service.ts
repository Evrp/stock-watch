import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import type {
  Breakage,
  CountKind,
  CountLine,
  Receive,
  RestockPhotos,
  ShiftCount,
  StartRestock,
  SubmitRestock,
  Undo,
} from "@stockwatch/shared";
import type { AuditedRequest } from "../audit";
import { shopScope } from "../auth/access";
import type { Movement } from "../catalog/documents";
import { newId, type ShopScope } from "../data";
import { businessDate } from "./business-date";
import type { RestockSession } from "./documents";
import { verifyPhoto } from "./photos";
import { StockRepositories } from "./repositories";

function receipt(id: string, created_at: Date, session_id?: string) {
  return {
    ref: id.slice(-8).toUpperCase(),
    created_at,
    ...(session_id ? { session_id } : {}),
  };
}

export class LedgerService {
  readonly #store: StockRepositories;
  readonly #scope: ShopScope;
  readonly #actor: string;
  readonly #now = new Date();
  readonly #date: string;

  constructor(private readonly request: AuditedRequest) {
    this.#scope = shopScope(request);
    this.#actor = request.user._id;
    this.#store = new StockRepositories(
      request.audit.db,
      this.#scope,
      request.audit.session,
    );
    this.#date = businessDate(this.#now, request.shop!.cutoff_time);
    if (this.#date < request.shop!.go_live_date)
      throw new ConflictException("The shop has not gone live");
  }

  private async open(id: string) {
    const current = await this.#store.restocks.findOne({
      _id: id,
      started_by: this.#actor,
    });
    if (!current) throw new NotFoundException();
    if (current.status !== "open")
      throw new ConflictException("Restock has already been submitted");
    return current;
  }

  private async locate(locationId: string) {
    if (!(await this.#store.locations.findOne({ _id: locationId })))
      throw new NotFoundException("Location not found");
  }

  private async checkItem(itemId: string) {
    if (
      !(await this.#store.items.findOne({
        _id: itemId,
        status: "active",
        is_active: true,
        kind: { $ne: "category" },
      }))
    ) {
      throw new NotFoundException("Active item not found");
    }
  }

  private async count(
    location_id: string,
    kind: CountKind,
    lines: CountLine[],
    restock_session_id?: string,
  ) {
    const ids = lines.map((line) => line.item_id);
    const items = await this.#store.items.find({
      _id: { $in: ids },
      status: "active",
      is_active: true,
      kind: { $ne: "category" },
    });
    if (items.length !== ids.length)
      throw new NotFoundException("One or more active items were not found");
    const count = await this.#store.counts.insert({
      _id: newId(),
      location_id,
      kind,
      counted_by: this.#actor,
      counted_at: this.#now,
      business_date: this.#date,
      ...(restock_session_id ? { restock_session_id } : {}),
    });
    for (const line of lines)
      await this.#store.countLines.insert({
        ...line,
        _id: newId(),
        count_id: count._id,
      });
    await this.request.audit.record({
      entity: "stock_count",
      entity_id: count._id,
      before: null,
      after: { ...count, lines },
    });
    return count;
  }

  private async movement(
    input: Pick<
      Movement,
      | "item_id"
      | "location_id"
      | "type"
      | "qty_base"
      | "note"
      | "photo_urls"
      | "client_request_id"
    > &
      Partial<Pick<Movement, "restock_session_id" | "reverses_id">>,
  ) {
    const movement = await this.#store.movements.insert({
      ...input,
      _id: newId(),
      business_date: this.#date,
      created_by: this.#actor,
      created_at: this.#now,
    });
    await this.request.audit.record({
      entity: "stock_movement",
      entity_id: movement._id,
      before: null,
      after: movement,
    });
    return receipt(
      movement._id,
      movement.created_at,
      movement.restock_session_id,
    );
  }

  async start(input: StartRestock) {
    await this.locate(input.location_id);
    const existing = await this.#store.restocks.findOne({
      started_by: this.#actor,
      location_id: input.location_id,
      status: "open",
    });
    if (existing)
      throw new ConflictException("Complete the open restock first");
    const id = newId();
    const pre = input.lines
      ? await this.count(input.location_id, "PRE_RESTOCK", input.lines, id)
      : undefined;
    const after = await this.#store.restocks.insert({
      _id: id,
      location_id: input.location_id,
      started_at: this.#now,
      started_by: this.#actor,
      business_date: this.#date,
      pre_count_id: pre?._id,
      received_count: 0,
      status: "open",
    });
    await this.request.audit.record({
      entity: "restock_session",
      entity_id: id,
      before: null,
      after,
    });
    return receipt(id, this.#now, id);
  }

  private async updateRestock(
    before: RestockSession,
    patch: Partial<RestockSession>,
  ) {
    const after = await this.#store.restocks.set(
      { _id: before._id, status: "open" },
      patch,
    );
    if (!after) throw new ConflictException("Restock has changed");
    await this.request.audit.record({
      entity: "restock_session",
      entity_id: before._id,
      before,
      after,
    });
    return after;
  }

  async photos(id: string, input: RestockPhotos) {
    const current = await this.open(id);
    await Promise.all([
      verifyPhoto(input.bill_photo_url, this.#scope.shop_id, this.#actor),
      verifyPhoto(input.goods_photo_url, this.#scope.shop_id, this.#actor),
    ]);
    await this.updateRestock(current, {
      bill_photo_url: input.bill_photo_url,
      goods_photo_url: input.goods_photo_url,
    });
    return receipt(id, this.#now, id);
  }

  async receive(id: string, input: Receive) {
    const current = await this.open(id);
    if (!current.bill_photo_url || !current.goods_photo_url)
      throw new ConflictException("Attach both photos before receiving");
    await this.checkItem(input.item_id);
    const result = await this.movement({
      item_id: input.item_id,
      location_id: current.location_id,
      type: "RECEIVE",
      qty_base: input.qty_base,
      note: input.note ?? "",
      photo_urls: [],
      client_request_id: input.client_request_id,
      restock_session_id: id,
    });
    await this.updateRestock(current, {
      received_count: current.received_count + 1,
    });
    return result;
  }

  async submit(id: string, input: SubmitRestock) {
    const current = await this.open(id);
    if (!current.bill_photo_url || !current.goods_photo_url)
      throw new ConflictException("Attach both photos");
    const entries = await this.#store.movements.find({
      restock_session_id: id,
    });
    if (entries.reduce((qty, movement) => qty + movement.qty_base, 0) <= 0) {
      throw new ConflictException("Record goods received before submitting");
    }
    const patch: Partial<RestockSession> = {
      status: "submitted",
      submitted_at: this.#now,
      skipped_post_count: input.skipped_post_count,
    };
    if (input.skipped_post_count) patch.skip_reason = input.skip_reason;
    else
      patch.post_count_id = (
        await this.count(current.location_id, "POST_RESTOCK", input.lines, id)
      )._id;
    await this.updateRestock(current, patch);
    return receipt(id, this.#now, id);
  }

  async shift(input: ShiftCount) {
    await this.locate(input.location_id);
    const count = await this.count(input.location_id, input.kind, input.lines);
    return receipt(count._id, this.#now);
  }

  async opening(input: { location_id: string; lines: CountLine[] }) {
    await this.locate(input.location_id);
    const ids = input.lines.map((line) => line.item_id);
    const items = await this.#store.items.find({
      _id: { $in: ids },
      status: "active",
      is_active: true,
      kind: { $ne: "category" },
    });
    if (items.length !== ids.length)
      throw new NotFoundException("One or more active items were not found");
    const movements = await this.#store.movements.find({
      location_id: input.location_id,
      item_id: { $in: ids },
    });
    const openingByItem = new Map<string, number>();
    const movedAfterOpening = new Set<string>();
    for (const movement of movements) {
      if (movement.type === "OPENING") {
        openingByItem.set(
          movement.item_id,
          (openingByItem.get(movement.item_id) ?? 0) + movement.qty_base,
        );
      } else {
        movedAfterOpening.add(movement.item_id);
      }
    }
    const itemNames = new Map(items.map((item) => [item._id, item.name]));
    let recorded = 0;
    let unchanged = 0;
    for (const line of input.lines) {
      const previous = openingByItem.get(line.item_id) ?? 0;
      const delta = line.counted_qty_base - previous;
      if (delta === 0) {
        unchanged++;
        continue;
      }
      if (movedAfterOpening.has(line.item_id)) {
        throw new ConflictException(
          `${itemNames.get(line.item_id) ?? "สินค้านี้"} มีรายการเคลื่อนไหวแล้ว แก้ยอดตั้งต้นไม่ได้`,
        );
      }
      if (previous > 0) {
        const movement = await this.#store.movements.insert({
          _id: newId(),
          item_id: line.item_id,
          location_id: input.location_id,
          type: "ADJUST",
          qty_base: delta,
          business_date: this.#date,
          photo_urls: [],
          note: "แก้ไขยอดตั้งต้น",
          client_request_id: newId(),
          created_by: this.#actor,
          created_at: this.#now,
        });
        await this.request.audit.record({
          entity: "stock_movement",
          entity_id: movement._id,
          before: null,
          after: movement,
        });
        recorded++;
        continue;
      }
      if (line.counted_qty_base === 0) {
        unchanged++;
        continue;
      }
      const movement = await this.#store.movements.insert({
        _id: newId(),
        item_id: line.item_id,
        location_id: input.location_id,
        type: "OPENING",
        qty_base: delta,
        business_date: this.#date,
        photo_urls: [],
        note: "ยอดตั้งต้น",
        client_request_id: newId(),
        created_by: this.#actor,
        created_at: this.#now,
      });
      await this.request.audit.record({
        entity: "stock_movement",
        entity_id: movement._id,
        before: null,
        after: movement,
      });
      recorded++;
    }
    return { recorded, unchanged };
  }

  async breakage(input: Breakage) {
    await this.locate(input.location_id);
    await this.checkItem(input.item_id);
    const photo_urls: string[] = [];
    if (input.photo_url) {
      await verifyPhoto(input.photo_url, this.#scope.shop_id, this.#actor);
      photo_urls.push(input.photo_url);
    }
    return this.movement({
      item_id: input.item_id,
      location_id: input.location_id,
      type: "BREAKAGE",
      qty_base: input.qty_base,
      note: input.note ?? "",
      photo_urls,
      client_request_id: input.client_request_id,
    });
  }

  async undo(id: string, input: Undo) {
    const isEmployee = this.request.shopRole === "employee";
    const original = await this.#store.movements.findOne({
      _id: id,
      ...(isEmployee ? { created_by: this.#actor } : {}),
    });
    if (!original) throw new NotFoundException();
    if (
      original.type === "ADJUST" ||
      (isEmployee && original.type === "OPENING")
    )
      throw new ForbiddenException();
    if (
      isEmployee &&
      this.#now.getTime() - original.created_at.getTime() > 5 * 60_000
    )
      throw new ConflictException("Undo window expired");
    if (await this.#store.movements.findOne({ reverses_id: id }))
      throw new ConflictException("This movement was already reversed");
    if (original.restock_session_id) {
      const restock = await this.#store.restocks.findOne({
        _id: original.restock_session_id,
      });
      if (restock?.status === "matched" || restock?.status === "mismatch") {
        throw new ConflictException(
          "This restock already has a confirmed bill",
        );
      }
    }
    return this.movement({
      item_id: original.item_id,
      location_id: original.location_id,
      type: "ADJUST",
      qty_base:
        original.type === "BREAKAGE" ? original.qty_base : -original.qty_base,
      note: input.note,
      photo_urls: [],
      client_request_id: input.client_request_id,
      reverses_id: id,
      ...(original.restock_session_id
        ? { restock_session_id: original.restock_session_id }
        : {}),
    });
  }
}
