import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  Req,
  type RawBodyRequest,
} from "@nestjs/common";
import type { Request } from "express";
import { Public } from "../auth/access";
import { deliverNotifications } from "./outbox";
import { handleWebhook, protectCron } from "./webhook";

@Controller()
@Public()
export class LineController {
  @Post("line/webhook")
  @HttpCode(200)
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers("x-line-signature") signature: string | undefined,
    @Body() body: unknown,
  ) {
    await handleWebhook(req.rawBody, signature, body);
    return { ok: true };
  }

  @Get("cron/outbox")
  async retry(@Headers("authorization") authorization: string | undefined) {
    protectCron(authorization);
    return { processed: await deliverNotifications() };
  }
}
