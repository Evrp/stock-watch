import type { IncomingMessage, ServerResponse } from "node:http";
import { createApp } from "./app";

let application: ReturnType<typeof createApp> | undefined;

export async function handler(req: IncomingMessage, res: ServerResponse) {
  application ??= createApp().catch((error: unknown) => {
    application = undefined;
    throw error;
  });

  try {
    const { server } = await application;
    server(req, res);
  } catch {
    res.writeHead(503, { "content-type": "application/json" });
    res.end(JSON.stringify({ message: "API unavailable" }));
  }
}
