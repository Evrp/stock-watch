import { Controller, Get, Query, Req } from "@nestjs/common";
import {
  businessDateSchema,
  movementTypeSchema,
  objectIdSchema,
} from "@stockwatch/shared";
import { z } from "zod";
import { Roles, type AuthenticatedRequest } from "../auth/access";
import { validate } from "../validation";
import {
  itemTimeline,
  platformOverview,
  stockRisk,
  todayDashboard,
} from "./dashboard.service";

const riskQuery = z.strictObject({ days: z.enum(["7", "30"]).default("7") });
const timelineQuery = z
  .strictObject({
    item_id: objectIdSchema,
    actor_id: objectIdSchema.optional(),
    from: businessDateSchema.optional(),
    to: businessDateSchema.optional(),
    type: movementTypeSchema.optional(),
  })
  .refine(({ from, to }) => !from || !to || from <= to);

@Controller("shops/:shopId/dashboard")
@Roles("shop_admin", "super_admin")
export class DashboardController {
  @Get("today")
  today(@Req() req: AuthenticatedRequest) {
    return todayDashboard(req);
  }

  @Get("risk")
  risk(@Req() req: AuthenticatedRequest, @Query() query: unknown) {
    return stockRisk(req, Number(validate(riskQuery, query).days));
  }

  @Get("timeline")
  timeline(@Req() req: AuthenticatedRequest, @Query() query: unknown) {
    const { from, to, item_id, actor_id, type } = validate(
      timelineQuery,
      query,
    );
    return itemTimeline(req, {
      item_id,
      ...(actor_id ? { created_by: actor_id } : {}),
      ...(type ? { type } : {}),
      ...(from || to
        ? {
            business_date: {
              ...(from ? { $gte: from } : {}),
              ...(to ? { $lte: to } : {}),
            },
          }
        : {}),
    });
  }
}

@Controller("platform/overview")
@Roles("super_admin")
export class PlatformOverviewController {
  @Get()
  overview() {
    return platformOverview();
  }
}
