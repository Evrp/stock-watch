import {
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import { objectIdSchema, type Role } from "@stockwatch/shared";
import type { Request } from "express";
import type { ShopScope } from "../data";
import { validate } from "../validation";
import {
  identityRepository,
  type Shop,
  type User,
} from "./identity.repository";

export const sessionCookieName = "stockwatch_session";
export const sessionDurationSeconds = 30 * 60;
export const publicRouteKey = Symbol("public");
const rolesKey = Symbol("roles");

export const Public = () => SetMetadata(publicRouteKey, true);
export const Roles = (...roles: Role[]) => SetMetadata(rolesKey, roles);

export interface AuthenticatedRequest extends Request {
  user: User;
  shop?: Shop;
  shopRole?: Role;
}

export function shopScope(req: AuthenticatedRequest): ShopScope {
  if (!req.shop) throw new ForbiddenException();
  return { shop_id: req.shop._id, tenant_id: req.shop.tenant_id };
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
  ) {}

  async canActivate(context: ExecutionContext) {
    if (
      this.reflector.getAllAndOverride<boolean>(publicRouteKey, [
        context.getHandler(),
        context.getClass(),
      ])
    )
      return true;
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const cookie = request.headers.cookie
      ?.split(";")
      .map((value) => value.trim())
      .find((value) => value.startsWith(`${sessionCookieName}=`));
    const token = cookie?.slice(sessionCookieName.length + 1);
    if (!token) throw new UnauthorizedException();

    let subject: string;
    try {
      const claims = await this.jwt.verifyAsync<{ sub: string }>(token);
      subject = objectIdSchema.parse(claims.sub);
    } catch {
      throw new UnauthorizedException();
    }
    const identity = await identityRepository();
    const user = await identity.user(subject);
    if (!user) throw new UnauthorizedException();
    const intendedActor = request.get("X-Stockwatch-Actor");
    if (intendedActor && intendedActor !== user._id)
      throw new ForbiddenException();
    request.user = user;
    return true;
  }
}

@Injectable()
export class ShopAccessGuard implements CanActivate {
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.params.shopId === undefined) return true;
    const id = validate(objectIdSchema, request.params.shopId);
    if (!request.user) throw new UnauthorizedException();
    const identity = await identityRepository();
    const shop = await identity.shop(id);
    if (!shop) throw new ForbiddenException();
    const role =
      request.user.role ??
      (await identity.membership(request.user._id, shop))?.role;
    if (!role) throw new ForbiddenException();
    request.shop = shop;
    request.shopRole = role;
    return true;
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext) {
    const roles = this.reflector.getAllAndOverride<Role[]>(rolesKey, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!roles) return true;
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const role = request.shopRole ?? request.user?.role;
    if (!role || !roles.includes(role)) throw new ForbiddenException();
    return true;
  }
}
