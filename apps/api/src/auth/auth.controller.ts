import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { devLoginSchema, lineLoginSchema } from "@stockwatch/shared";
import type { Response } from "express";
import { linkMenuForUser } from "../line/webhook";
import { devLoginIsEnabled, readEnv } from "../env";
import { validate } from "../validation";
import {
  Public,
  sessionCookieName,
  sessionDurationSeconds,
  type AuthenticatedRequest,
} from "./access";
import { identityRepository, registerLineLogin } from "./identity.repository";
import { verifyLineIdToken } from "./line";

function cookieOptions() {
  return {
    httpOnly: true,
    secure: readEnv().NODE_ENV === "production",
    sameSite: "strict" as const,
    path: "/api",
  };
}

@Controller("auth")
export class AuthController {
  constructor(private readonly jwt: JwtService) {}

  @Public()
  @Post("line")
  @HttpCode(204)
  async login(
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { id_token } = validate(lineLoginSchema, body);
    const identity = await verifyLineIdToken(id_token);
    const user = await registerLineLogin(identity.id, identity.name);
    await linkMenuForUser(user.line_user_id).catch(() => undefined);
    const token = await this.jwt.signAsync({}, { subject: user._id });
    res.cookie(sessionCookieName, token, {
      ...cookieOptions(),
      maxAge: sessionDurationSeconds * 1000,
    });
  }

  @Public()
  @Post("dev")
  @HttpCode(204)
  async devLogin(
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!devLoginIsEnabled()) throw new NotFoundException();
    const { username } = validate(devLoginSchema, body);
    const normalized = username.toLowerCase();
    const user = await registerLineLogin(
      `DEV_${normalized}`,
      `ทดลอง: ${username}`,
    );
    const token = await this.jwt.signAsync({}, { subject: user._id });
    res.cookie(sessionCookieName, token, {
      ...cookieOptions(),
      maxAge: sessionDurationSeconds * 1000,
    });
  }

  @Get("me")
  async me(@Req() { user }: AuthenticatedRequest) {
    const identity = await identityRepository();
    return identity.sessionFor(user);
  }

  @Public()
  @Post("logout")
  @HttpCode(204)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(sessionCookieName, cookieOptions());
  }
}
