import { createServer } from "node:http";
import { createRequire } from "node:module";
import { healthSchema } from "@stockwatch/shared";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";

// Load the deployment entry point with the same decorator metadata as production.
const requireBuilt = createRequire(import.meta.url);
const { devLoginIsEnabled, readEnv } = requireBuilt(
  "../dist/env.js",
) as typeof import("../src/env");
const entry = requireBuilt("../../../api/index.js") as Parameters<
  typeof createServer
>[0];

afterEach(() => vi.unstubAllEnvs());

describe("API bootstrap", () => {
  it("rejects missing or invalid settings without echoing secrets", () => {
    expect(() => readEnv({})).toThrow(
      "Invalid API environment: MONGODB_URI, LINE_LOGIN_CHANNEL_ID, JWT_SECRET",
    );
    expect(() =>
      readEnv({ MONGODB_URI: "sensitive", PORT: "invalid" }),
    ).toThrow(
      "Invalid API environment: MONGODB_URI, LINE_LOGIN_CHANNEL_ID, JWT_SECRET, PORT",
    );
  });

  it("allows fake logins only when explicitly enabled outside Vercel production", () => {
    const base = {
      MONGODB_URI: "mongodb://127.0.0.1:27017/stockwatch",
      LINE_LOGIN_CHANNEL_ID: "1234567890",
      JWT_SECRET: "local-test-secret-repeat-only-for-tests",
      DEV_LOGIN_ENABLED: "true",
    };

    expect(
      devLoginIsEnabled(readEnv({ ...base, NODE_ENV: "development" })),
    ).toBe(true);
    expect(
      devLoginIsEnabled(
        readEnv({
          ...base,
          NODE_ENV: "production",
          VERCEL_ENV: "preview",
          APP_ORIGIN: "https://preview.example",
        }),
      ),
    ).toBe(true);
    expect(
      devLoginIsEnabled(
        readEnv({
          ...base,
          NODE_ENV: "production",
          VERCEL_ENV: "production",
          APP_ORIGIN: "https://stockwatch.example",
        }),
      ),
    ).toBe(false);
  });

  it("serves the shared health contract through the deployed entry point", async () => {
    vi.stubEnv(
      "MONGODB_URI",
      "mongodb://127.0.0.1:27017/stockwatch?replicaSet=rs0",
    );
    vi.stubEnv("LINE_LOGIN_CHANNEL_ID", "1234567890");
    vi.stubEnv("JWT_SECRET", "local-test-secret-repeat-only-for-tests");
    const server = createServer(entry);
    const health = await request(server)
      .get("/api?__stockwatch_route=health")
      .expect(200);
    expect(healthSchema.parse(health.body)).toEqual({ status: "ok" });
    await request(server).get("/api/health").expect(200);
    await request(server).get("/api/unknown").expect(404);
  });
});
