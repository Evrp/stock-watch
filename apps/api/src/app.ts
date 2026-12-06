import "reflect-metadata";
import { Module } from "@nestjs/common";
import { APP_GUARD, APP_INTERCEPTOR, NestFactory } from "@nestjs/core";
import {
  ExpressAdapter,
  type NestExpressApplication,
} from "@nestjs/platform-express";
import express from "express";
import { JwtModule } from "@nestjs/jwt";
import { AuditLogInterceptor } from "./audit";
import {
  AuthGuard,
  RolesGuard,
  ShopAccessGuard,
  sessionDurationSeconds,
} from "./auth/access";
import { AuthController } from "./auth/auth.controller";
import { ItemsController } from "./catalog/items.controller";
import { PlatformController } from "./catalog/platform.controller";
import { BillingController } from "./billing/billing.controller";
import { VarianceController } from "./billing/variance.controller";
import { StockController } from "./stock/stock.controller";
import { ShopsController } from "./shops.controller";
import { LineController } from "./line/line.controller";
import { readEnv } from "./env";
import { RateLimitGuard } from "./security/rate-limit.guard";
import { NoonController } from "./reminders/noon.controller";
import { HealthController } from "./health.controller";

@Module({
  imports: [
    JwtModule.registerAsync({
      useFactory: () => ({
        secret: readEnv().JWT_SECRET,
        signOptions: {
          algorithm: "HS256",
          issuer: "stockwatch",
          audience: "stockwatch-api",
          expiresIn: sessionDurationSeconds,
        },
        verifyOptions: {
          algorithms: ["HS256"],
          issuer: "stockwatch",
          audience: "stockwatch-api",
        },
      }),
    }),
  ],
  controllers: [
    HealthController,
    NoonController,
    AuthController,
    ShopsController,
    PlatformController,
    ItemsController,
    StockController,
    BillingController,
    VarianceController,
    LineController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: ShopAccessGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_INTERCEPTOR, useClass: AuditLogInterceptor },
  ],
})
class AppModule {}

export async function createApp() {
  const env = readEnv();
  const server = express();
  server.disable("x-powered-by");
  server.use((request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      const origin = request.get("origin");
      if (origin && env.APP_ORIGIN && origin !== env.APP_ORIGIN) {
        response.status(403).json({ message: "Invalid origin" });
        return;
      }
    }
    next();
  });
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule,
    new ExpressAdapter(server),
    { rawBody: true, abortOnError: false, logger: ["error", "warn"] },
  );
  app.useBodyParser("json", { limit: "512kb" });
  app.setGlobalPrefix("api");
  await app.init();
  return { app, server };
}
