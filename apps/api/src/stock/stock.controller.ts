import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Res,
  Req,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import {
  breakageSchema,
  objectIdSchema,
  openingStockSchema,
  photoSizeLimit,
  photoSignSchema,
  photoTypeSchema,
  receiveSchema,
  restockPhotosSchema,
  shiftCountSchema,
  startRestockSchema,
  submitRestockSchema,
  undoSchema,
} from "@stockwatch/shared";
import type { Request } from "express";
import type { Response } from "express";
import { AuditMutation, type AuditedRequest } from "../audit";
import { Roles, shopScope, type AuthenticatedRequest } from "../auth/access";
import { database, newId } from "../data";
import { validate } from "../validation";
import { LedgerService } from "./ledger.service";
import { photoUploadTarget, readPhoto, storePhoto } from "./photos";
import { StockRepositories } from "./repositories";

async function readStock(req: AuthenticatedRequest) {
  return new StockRepositories(await database(), shopScope(req));
}

@Controller("shops/:shopId")
export class StockController {
  constructor(private readonly jwt: JwtService) {}

  @Get("locations")
  async locations(@Req() req: AuthenticatedRequest) {
    const stock = await readStock(req);
    return stock.locations.find({}, { sort: { name: 1 } });
  }

  @Roles("shop_admin", "super_admin")
  @Post("stock/opening")
  @AuditMutation("OPENING_STOCK")
  openingStock(@Req() req: AuditedRequest, @Body() body: unknown) {
    return new LedgerService(req).opening(
      validate(openingStockSchema, body),
    );
  }

  @Get("restocks")
  async restocks(@Req() req: AuthenticatedRequest) {
    const stock = await readStock(req);
    const filter =
      req.shopRole === "employee" ? { started_by: req.user._id } : {};
    return stock.restocks.find(filter, {
      sort: { started_at: -1, _id: -1 },
      limit: 100,
    });
  }

  @Get("restocks/:sessionId")
  async restock(
    @Req() req: AuthenticatedRequest,
    @Param("sessionId") id: string,
  ) {
    const sessionId = validate(objectIdSchema, id);
    const stock = await readStock(req);
    const filter =
      req.shopRole === "employee" ? { started_by: req.user._id } : {};
    const restock = await stock.restocks.findOne({ _id: sessionId, ...filter });
    if (!restock) throw new NotFoundException();
    const [pre, received] = await Promise.all([
      restock.pre_count_id
        ? stock.countLines.find({ count_id: restock.pre_count_id })
        : Promise.resolve([]),
      stock.movements.find(
        { restock_session_id: sessionId },
        { sort: { created_at: 1, _id: 1 } },
      ),
    ]);
    return {
      ...restock,
      pre_lines: pre.map(({ item_id, counted_qty_base }) => ({
        item_id,
        counted_qty_base,
      })),
      received: received.map(({ item_id, qty_base }) => ({
        item_id,
        qty_base,
      })),
    };
  }

  @Roles("employee")
  @Post("restocks")
  @AuditMutation("START_RESTOCK", true)
  start(@Req() req: AuditedRequest, @Body() body: unknown) {
    return new LedgerService(req).start(validate(startRestockSchema, body));
  }

  @Roles("employee")
  @Post("restocks/:sessionId/photos")
  @AuditMutation("RESTOCK_PHOTOS", true)
  photos(
    @Req() req: AuditedRequest,
    @Param("sessionId") id: string,
    @Body() body: unknown,
  ) {
    return new LedgerService(req).photos(
      validate(objectIdSchema, id),
      validate(restockPhotosSchema, body),
    );
  }

  @Roles("employee")
  @Post("restocks/:sessionId/receives")
  @AuditMutation("RECEIVE", true)
  receives(
    @Req() req: AuditedRequest,
    @Param("sessionId") id: string,
    @Body() body: unknown,
  ) {
    return new LedgerService(req).receive(
      validate(objectIdSchema, id),
      validate(receiveSchema, body),
    );
  }

  @Roles("employee")
  @Post("restocks/:sessionId/submit")
  @AuditMutation("SUBMIT_RESTOCK", true)
  submit(
    @Req() req: AuditedRequest,
    @Param("sessionId") id: string,
    @Body() body: unknown,
  ) {
    return new LedgerService(req).submit(
      validate(objectIdSchema, id),
      validate(submitRestockSchema, body),
    );
  }

  @Roles("employee")
  @Post("counts")
  @AuditMutation("COUNT", true)
  count(@Req() req: AuditedRequest, @Body() body: unknown) {
    return new LedgerService(req).shift(validate(shiftCountSchema, body));
  }

  @Roles("employee")
  @Post("movements/breakage")
  @AuditMutation("BREAKAGE", true)
  breakage(@Req() req: AuditedRequest, @Body() body: unknown) {
    return new LedgerService(req).breakage(validate(breakageSchema, body));
  }

  @Roles("employee")
  @Post("movements/:movementId/undo")
  @AuditMutation("UNDO", true)
  undo(
    @Req() req: AuditedRequest,
    @Param("movementId") id: string,
    @Body() body: unknown,
  ) {
    return new LedgerService(req).undo(
      validate(objectIdSchema, id),
      validate(undoSchema, body),
    );
  }

  @Roles("shop_admin", "super_admin")
  @Post("movements/:movementId/adjust")
  @AuditMutation("ADJUST", true)
  adjust(
    @Req() req: AuditedRequest,
    @Param("movementId") id: string,
    @Body() body: unknown,
  ) {
    return new LedgerService(req).undo(
      validate(objectIdSchema, id),
      validate(undoSchema, body),
    );
  }

  @Get("history")
  async history(@Req() req: AuthenticatedRequest) {
    const stock = await readStock(req);
    return stock.audit.find(
      { actor_id: req.user._id },
      { sort: { created_at: -1, _id: -1 }, limit: 100 },
    );
  }

  @Post("photos/sign")
  async sign(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const { content_type, size } = validate(photoSignSchema, body);
    const { shop_id } = shopScope(req);
    const file_id = newId();
    const uploadToken = await this.jwt.signAsync(
      {
        purpose: "photo-upload",
        shop_id,
        file_id,
        content_type,
        size,
      },
      { subject: req.user._id, expiresIn: 300 },
    );
    return photoUploadTarget(
      shop_id,
      req.user._id,
      file_id,
      uploadToken,
      content_type,
    );
  }

  @Put("photos/upload/:uploaderId/:fileId")
  @HttpCode(204)
  async uploadPhoto(
    @Req() req: AuthenticatedRequest & Request,
    @Param("uploaderId") uploader: string,
    @Param("fileId") file: string,
  ) {
    const shopId = shopScope(req).shop_id;
    const uploaderId = validate(objectIdSchema, uploader);
    const fileId = validate(objectIdSchema, file);
    const token = req.get("x-photo-upload-token");
    if (!token) throw new UnauthorizedException();
    let claims: {
      sub: string;
      purpose?: string;
      shop_id?: string;
      file_id?: string;
      content_type?: string;
      size?: number;
    };
    try {
      claims = await this.jwt.verifyAsync(token);
    } catch {
      throw new UnauthorizedException();
    }
    if (
      claims.purpose !== "photo-upload" ||
      claims.sub !== req.user._id ||
      claims.sub !== uploaderId ||
      claims.shop_id !== shopId ||
      claims.file_id !== fileId ||
      !Number.isInteger(claims.size) ||
      claims.size! < 1 ||
      claims.size! > photoSizeLimit
    ) {
      throw new ForbiddenException();
    }
    const contentType = req.get("content-type") ?? "";
    if (
      contentType !== claims.content_type ||
      !photoTypeSchema.safeParse(contentType).success
    ) {
      throw new BadRequestException("Invalid photo");
    }
    const chunks: Buffer[] = [];
    let received = 0;
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      received += buffer.byteLength;
      if (received > claims.size!)
        throw new BadRequestException("Invalid photo size");
      chunks.push(buffer);
    }
    if (received !== claims.size)
      throw new BadRequestException("Invalid photo size");
    await storePhoto(
      shopId,
      uploaderId,
      fileId,
      contentType,
      Buffer.concat(chunks, received),
    );
  }

  @Get("photos/:uploaderId/:fileId")
  async photo(
    @Req() req: AuthenticatedRequest,
    @Param("uploaderId") uploader: string,
    @Param("fileId") file: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const uploaderId = validate(objectIdSchema, uploader);
    const fileId = validate(objectIdSchema, file);
    if (req.shopRole === "employee" && req.user._id !== uploaderId)
      throw new ForbiddenException();
    const { content, contentType } = await readPhoto(
      shopScope(req).shop_id,
      uploaderId,
      fileId,
    );
    res.set({
      "Content-Type": contentType,
      "Content-Disposition": "attachment",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    return content;
  }
}
