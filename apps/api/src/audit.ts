import { createHash } from "node:crypto";
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  SetMetadata,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { clientRequestIdSchema } from "@stockwatch/shared";
import { from, lastValueFrom } from "rxjs";
import { z } from "zod";
import { shopScope, type AuthenticatedRequest } from "./auth/access";
import { IdentityRepository } from "./auth/identity.repository";
import {
  database,
  newId,
  TenantScopedRepository,
  transaction,
  type Db,
  type ShopDocument,
  type Tx,
} from "./data";
import { validate } from "./validation";

interface AuditChange {
  entity: string;
  entity_id: string;
  before: unknown;
  after: unknown;
}

export interface AuditRecord extends ShopDocument, AuditChange {
  actor_id: string;
  action: string;
  created_at: Date;
}

interface EmployeeRequest extends ShopDocument {
  action: string;
  value: unknown;
}

export interface AuditedRequest extends AuthenticatedRequest {
  audit: {
    db: Db;
    session: Tx;
    record(change: AuditChange): Promise<void>;
    afterCommit(callback: () => Promise<unknown>): void;
  };
}

const mutationKey = Symbol("auditMutation");
const requestSchema = z.object({ client_request_id: clientRequestIdSchema });
export const AuditMutation = (action: string, idempotent = false) =>
  SetMetadata(mutationKey, { action, idempotent });

function duplicateKey(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
}

@Injectable()
export class AuditLogInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const mutation = this.reflector.get<{
      action: string;
      idempotent: boolean;
    }>(mutationKey, context.getHandler());
    if (!mutation) return next.handle();

    const request = context.switchToHttp().getRequest<AuditedRequest>();
    const scope = shopScope(request);
    const requestId = mutation.idempotent
      ? validate(requestSchema, request.body).client_request_id
      : null;
    const receiptId =
      requestId &&
      createHash("sha256")
        .update(JSON.stringify([scope.shop_id, request.user._id, requestId]))
        .digest("hex");

    function replay(receipt: EmployeeRequest) {
      if (receipt.action !== mutation?.action)
        throw new ConflictException("Request ID is already in use");
      return receipt.value;
    }

    const afterCommit: (() => Promise<unknown>)[] = [];
    return from(
      transaction(async (db, session) => {
        afterCommit.length = 0;
        const requests = new TenantScopedRepository<EmployeeRequest>(
          db,
          "employee_requests",
          scope,
          session,
        );
        if (receiptId) {
          const receipt = await requests.findOne({ _id: receiptId });
          if (receipt) return replay(receipt);
        }

        const shop = await new IdentityRepository(db, session).lockActiveShop(
          request.shop!,
        );
        if (!shop) throw new ForbiddenException();
        request.shop = shop;
        const log = new TenantScopedRepository<AuditRecord>(
          db,
          "audit_logs",
          scope,
          session,
        );
        request.audit = {
          db,
          session,
          afterCommit(callback) {
            afterCommit.push(callback);
          },
          async record(change) {
            await log.insert({
              ...change,
              _id: newId(),
              action: mutation.action,
              actor_id: request.user._id,
              created_at: new Date(),
            });
          },
        };

        const value: unknown = await lastValueFrom(next.handle());
        if (receiptId)
          await requests.insert({
            _id: receiptId,
            action: mutation.action,
            value,
          });
        return value;
      })
        .then(async (value) => {
          await Promise.allSettled(afterCommit.map((callback) => callback()));
          return value;
        })
        .catch(async (error: unknown) => {
          if (!duplicateKey(error)) throw error;
          if (receiptId) {
            const requests = new TenantScopedRepository<EmployeeRequest>(
              await database(),
              "employee_requests",
              scope,
            );
            const receipt = await requests.findOne({ _id: receiptId });
            if (receipt) return replay(receipt);
          }
          throw new ConflictException("Record already exists");
        }),
    );
  }
}
