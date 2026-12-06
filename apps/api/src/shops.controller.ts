import { Controller, Get, Req } from "@nestjs/common";
import { type AuditRecord } from "./audit";
import { Roles, shopScope, type AuthenticatedRequest } from "./auth/access";
import { database, TenantScopedRepository } from "./data";

@Controller("shops/:shopId")
export class ShopsController {
  @Get()
  detail(@Req() req: AuthenticatedRequest) {
    return { ...req.shop, role: req.shopRole };
  }

  @Roles("shop_admin", "super_admin")
  @Get("audit")
  async audit(@Req() req: AuthenticatedRequest) {
    const log = new TenantScopedRepository<AuditRecord>(
      await database(),
      "audit_logs",
      shopScope(req),
    );
    return log.find({}, { sort: { created_at: -1, _id: -1 }, limit: 100 });
  }
}
