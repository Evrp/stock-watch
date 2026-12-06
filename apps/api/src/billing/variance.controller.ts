import { Controller, Get, Param, Query, Req } from "@nestjs/common";
import { objectIdSchema, periodVarianceQuerySchema } from "@stockwatch/shared";
import { z } from "zod";
import { Roles, shopScope, type AuthenticatedRequest } from "../auth/access";
import { database } from "../data";
import { StockRepositories } from "../stock/repositories";
import { validate } from "../validation";
import { periodVariance, receiveVariance } from "./variance.service";

const countQuery = z.strictObject({ location_id: objectIdSchema.optional() });

@Controller("shops/:shopId/variance")
@Roles("shop_admin", "super_admin")
export class VarianceController {
  @Get("counts")
  async counts(@Req() req: AuthenticatedRequest, @Query() query: unknown) {
    const { location_id } = validate(countQuery, query);
    const stock = new StockRepositories(await database(), shopScope(req));
    return stock.counts.find(location_id ? { location_id } : {}, {
      sort: { counted_at: -1, _id: -1 },
      limit: 150,
    });
  }

  @Get("period")
  period(@Req() req: AuthenticatedRequest, @Query() query: unknown) {
    return periodVariance(req, validate(periodVarianceQuerySchema, query));
  }

  @Get("receive/:sessionId")
  receive(@Req() req: AuthenticatedRequest, @Param("sessionId") id: string) {
    return receiveVariance(req, validate(objectIdSchema, id));
  }
}
