import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import {
  objectIdSchema,
  posDailySaleCreateSchema,
  purchaseBillCreateSchema,
  voidRecordSchema,
} from "@stockwatch/shared";
import { z } from "zod";
import { AuditMutation, type AuditedRequest } from "../audit";
import { Roles, shopScope, type AuthenticatedRequest } from "../auth/access";
import { database, transaction } from "../data";
import { validate } from "../validation";
import { billDetails, BillingService, saleDetails } from "./billing.service";
import { BillingRepositories } from "./repositories";

const emptyBody = z.strictObject({});

@Controller("shops/:shopId")
@Roles("shop_admin", "super_admin")
export class BillingController {
  @Get("bills")
  async bills(@Req() req: AuthenticatedRequest) {
    const store = new BillingRepositories(await database(), shopScope(req));
    return store.bills.find(
      {},
      {
        sort: { bill_date: -1, entered_at: -1, _id: -1 },
        limit: 100,
      },
    );
  }

  @Get("bills/:billId")
  bill(@Req() req: AuthenticatedRequest, @Param("billId") rawId: string) {
    const id = validate(objectIdSchema, rawId);
    return transaction(async (db, tx) => {
      const store = new BillingRepositories(db, shopScope(req), tx);
      const bill = await store.bills.findOne({ _id: id });
      if (!bill) throw new NotFoundException("Bill not found");
      return billDetails(store, bill);
    });
  }

  @Post("bills")
  @AuditMutation("BILL_CREATE")
  createBill(@Req() req: AuditedRequest, @Body() body: unknown) {
    return new BillingService(req).createBill(
      validate(purchaseBillCreateSchema, body),
    );
  }

  @Post("bills/:billId/confirm")
  @HttpCode(200)
  @AuditMutation("BILL_CONFIRM")
  confirmBill(
    @Req() req: AuditedRequest,
    @Param("billId") rawId: string,
    @Body() body: unknown,
  ) {
    validate(emptyBody, body ?? {});
    return new BillingService(req).confirmBill(validate(objectIdSchema, rawId));
  }

  @Post("bills/:billId/void")
  @HttpCode(200)
  @AuditMutation("BILL_VOID")
  voidBill(
    @Req() req: AuditedRequest,
    @Param("billId") rawId: string,
    @Body() body: unknown,
  ) {
    const { reason } = validate(voidRecordSchema, body);
    return new BillingService(req).voidBill(
      validate(objectIdSchema, rawId),
      reason,
    );
  }

  @Get("sales")
  async sales(@Req() req: AuthenticatedRequest) {
    const store = new BillingRepositories(await database(), shopScope(req));
    return store.sales.find(
      {},
      {
        sort: { business_date: -1, entered_at: -1, _id: -1 },
        limit: 120,
      },
    );
  }

  @Get("sales/:saleId")
  sale(@Req() req: AuthenticatedRequest, @Param("saleId") rawId: string) {
    const id = validate(objectIdSchema, rawId);
    return transaction(async (db, tx) => {
      const store = new BillingRepositories(db, shopScope(req), tx);
      const sale = await store.sales.findOne({ _id: id });
      if (!sale) throw new NotFoundException("POS summary not found");
      return saleDetails(store, sale);
    });
  }

  @Post("sales")
  @AuditMutation("POS_CREATE")
  createSale(@Req() req: AuditedRequest, @Body() body: unknown) {
    return new BillingService(req).createSale(
      validate(posDailySaleCreateSchema, body),
    );
  }

  @Post("sales/:saleId/confirm")
  @HttpCode(200)
  @AuditMutation("POS_CONFIRM")
  confirmSale(
    @Req() req: AuditedRequest,
    @Param("saleId") rawId: string,
    @Body() body: unknown,
  ) {
    validate(emptyBody, body ?? {});
    return new BillingService(req).confirmSale(validate(objectIdSchema, rawId));
  }

  @Post("sales/:saleId/void")
  @HttpCode(200)
  @AuditMutation("POS_VOID")
  voidSale(
    @Req() req: AuditedRequest,
    @Param("saleId") rawId: string,
    @Body() body: unknown,
  ) {
    const { reason } = validate(voidRecordSchema, body);
    return new BillingService(req).voidSale(
      validate(objectIdSchema, rawId),
      reason,
    );
  }
}
