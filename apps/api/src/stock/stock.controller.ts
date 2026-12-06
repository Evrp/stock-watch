import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Redirect,
  Req,
} from "@nestjs/common";
import {
  breakageSchema,
  objectIdSchema,
  photoSignSchema,
  receiveSchema,
  restockPhotosSchema,
  shiftCountSchema,
  startRestockSchema,
  submitRestockSchema,
  undoSchema,
} from "@stockwatch/shared";
import { AuditMutation, type AuditedRequest } from "../audit";
import { Roles, shopScope, type AuthenticatedRequest } from "../auth/access";
import { database } from "../data";
import { validate } from "../validation";
import { LedgerService } from "./ledger.service";
import { signPhotoRead, signPhotoUpload } from "./photos";
import { StockRepositories } from "./repositories";

async function readStock(req: AuthenticatedRequest) {
  return new StockRepositories(await database(), shopScope(req));
}

@Controller("shops/:shopId")
export class StockController {
  @Get("locations")
  async locations(@Req() req: AuthenticatedRequest) {
    const stock = await readStock(req);
    return stock.locations.find({}, { sort: { name: 1 } });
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
      stock.countLines.find({ count_id: restock.pre_count_id }),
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
  sign(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const { content_type, size } = validate(photoSignSchema, body);
    return signPhotoUpload(
      shopScope(req).shop_id,
      req.user._id,
      content_type,
      size,
    );
  }

  @Get("photos/:uploaderId/:fileId")
  @Redirect()
  async photo(
    @Req() req: AuthenticatedRequest,
    @Param("uploaderId") uploader: string,
    @Param("fileId") file: string,
  ) {
    const uploaderId = validate(objectIdSchema, uploader);
    const fileId = validate(objectIdSchema, file);
    if (req.shopRole === "employee" && req.user._id !== uploaderId)
      throw new ForbiddenException();
    return {
      url: await signPhotoRead(shopScope(req).shop_id, uploaderId, fileId),
      statusCode: 302,
    };
  }
}
