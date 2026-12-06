import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Req,
} from "@nestjs/common";
import {
  membershipUpdateSchema,
  objectIdSchema,
  shopCreateSchema,
  shopUpdateSchema,
  tenantCreateSchema,
  tenantUpdateSchema,
} from "@stockwatch/shared";
import { Roles, type AuthenticatedRequest } from "../auth/access";
import { IdentityRepository } from "../auth/identity.repository";
import { linkMenuForUser } from "../line/webhook";
import { database, transaction } from "../data";
import { validate } from "../validation";
import { PlatformRepository } from "./platform.repository";

@Controller("platform")
@Roles("super_admin")
export class PlatformController {
  @Get("tenants")
  async tenants() {
    return new PlatformRepository(await database()).listTenants();
  }

  @Post("tenants")
  createTenant(@Req() { user }: AuthenticatedRequest, @Body() body: unknown) {
    const { name } = validate(tenantCreateSchema, body);
    return transaction((db, tx) =>
      new PlatformRepository(db, tx).createTenant(user, name),
    );
  }

  @Patch("tenants/:tenantId")
  updateTenant(
    @Req() { user }: AuthenticatedRequest,
    @Param("tenantId") id: string,
    @Body() body: unknown,
  ) {
    const tenantId = validate(objectIdSchema, id);
    const input = validate(tenantUpdateSchema, body);
    return transaction((db, tx) =>
      new PlatformRepository(db, tx).updateTenant(user, tenantId, input),
    );
  }

  @Get("shops")
  async shops() {
    return new PlatformRepository(await database()).listShops();
  }

  @Post("shops")
  createShop(@Req() { user }: AuthenticatedRequest, @Body() body: unknown) {
    const input = validate(shopCreateSchema, body);
    return transaction((db, tx) =>
      new PlatformRepository(db, tx).createShop(user, input),
    );
  }

  @Patch("shops/:platformShopId")
  updateShop(
    @Req() { user }: AuthenticatedRequest,
    @Param("platformShopId") id: string,
    @Body() body: unknown,
  ) {
    const shopId = validate(objectIdSchema, id);
    const input = validate(shopUpdateSchema, body);
    return transaction((db, tx) =>
      new PlatformRepository(db, tx).updateShop(user, shopId, input),
    );
  }

  @Get("users")
  async users() {
    return new PlatformRepository(await database()).listUsers();
  }

  @Get("shops/:shopId/memberships")
  async memberships(@Req() req: AuthenticatedRequest) {
    return new PlatformRepository(await database()).listMemberships(req.shop!);
  }

  @Put("shops/:shopId/memberships/:userId")
  async assign(
    @Req() req: AuthenticatedRequest,
    @Param("userId") id: string,
    @Body() body: unknown,
  ) {
    const userId = validate(objectIdSchema, id);
    const { role } = validate(membershipUpdateSchema, body);
    const membership = await transaction((db, tx) =>
      new PlatformRepository(db, tx).assignMembership(
        req.user,
        req.shop!,
        userId,
        role,
      ),
    );
    const member = await new IdentityRepository(await database()).user(userId);
    if (member)
      await linkMenuForUser(member.line_user_id).catch(() => undefined);
    return membership;
  }
}
