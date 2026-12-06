import { createApp } from "./app";
import { readEnv } from "./env";

async function main() {
  const env = readEnv();
  const { app } = await createApp();
  await app.listen(env.PORT, "127.0.0.1");
  console.info(`Stockwatch API listening on http://127.0.0.1:${env.PORT}/api`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "API startup failed");
  process.exitCode = 1;
});
