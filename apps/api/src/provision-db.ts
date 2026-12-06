import mongoose from "mongoose";
import { mongoConnection } from "./database";
import { installIndexes } from "./indexes";

async function main() {
  const uri = process.env.MONGODB_ADMIN_URI ?? process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_ADMIN_URI is required");
  const connection = await mongoConnection(uri);
  if (!connection.db) throw new Error("MongoDB is disconnected");
  await installIndexes(connection.db);
  console.info("Stockwatch collections and indexes installed");
}

main()
  .catch(() => {
    console.error(
      "Could not provision the database. Check the connection and index administration permissions.",
    );
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
