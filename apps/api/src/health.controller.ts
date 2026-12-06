import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import type { Health } from "@stockwatch/shared";
import { mongoConnection } from "./database";
import { readEnv } from "./env";

import { Public } from "./auth/access";

@Public()
@Controller("health")
export class HealthController {
  @Get()
  live(): Health {
    return { status: "ok" };
  }

  @Get("ready")
  async ready(): Promise<Health> {
    try {
      const connection = await mongoConnection(readEnv().MONGODB_URI);
      await connection.db?.admin().ping();
      if (connection.readyState !== 1) throw new Error("Database disconnected");
      return { status: "ok" };
    } catch {
      throw new ServiceUnavailableException("Database unavailable");
    }
  }
}
