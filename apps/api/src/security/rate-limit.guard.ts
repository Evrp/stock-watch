import { createHash } from "node:crypto";
import {
  HttpException,
  HttpStatus,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from "@nestjs/common";
import type { AuthenticatedRequest } from "../auth/access";
import { countRequest } from "./rate-limit.repository";

@Injectable()
export class RateLimitGuard implements CanActivate {
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const login = request.path === "/api/auth/line";
    if (!login && !request.user) return true;
    const vercelAddress =
      process.env.VERCEL === "1"
        ? request.get("x-vercel-forwarded-for")?.split(",")[0]?.trim()
        : undefined;
    const source = login
      ? `login:${vercelAddress ?? request.socket.remoteAddress ?? "unknown"}`
      : `user:${request.user._id}`;
    const key = createHash("sha256").update(source).digest("hex");
    const now = Date.now();
    if ((await countRequest(key, now)) <= (login ? 20 : 240)) return true;
    context
      .switchToHttp()
      .getResponse()
      .setHeader("Retry-After", String(60 - Math.floor((now % 60_000) / 1000)));
    throw new HttpException("Too many requests", HttpStatus.TOO_MANY_REQUESTS);
  }
}
