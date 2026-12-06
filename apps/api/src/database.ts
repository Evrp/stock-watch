import mongoose, { type Connection } from "mongoose";

declare global {
  var stockwatchMongo:
    { uri: string; connection: Promise<Connection> } | undefined;
}

export function mongoConnection(uri: string): Promise<Connection> {
  if (globalThis.stockwatchMongo && globalThis.stockwatchMongo.uri !== uri) {
    throw new Error("The MongoDB URI changed after initialization");
  }

  globalThis.stockwatchMongo ??= {
    uri,
    connection: mongoose
      .connect(uri, {
        autoCreate: false,
        autoIndex: false,
        maxPoolSize: 10,
        serverSelectionTimeoutMS: 5000,
      })
      .then((instance) => instance.connection)
      .catch((error: unknown) => {
        globalThis.stockwatchMongo = undefined;
        throw error;
      }),
  };

  return globalThis.stockwatchMongo.connection;
}
