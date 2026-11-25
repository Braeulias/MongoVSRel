import { randomUUID } from "node:crypto";
import { generateSeed, isBikeCount, MAX_BIKES, MIN_BIKES } from "./generator.js";
import { saveMongoSeed } from "./mongo.js";
import { saveSeed } from "./postgres.js";

async function main() {
  const args = process.argv.slice(2);
  const count = Number(args[0]);
  const useMongo = args.length === 3 && args[1] === "--backend" && args[2] === "mongo";
  if ((!useMongo && args.length !== 1) || !/^\d+$/.test(args[0]) || !isBikeCount(count)) {
    throw new Error(`Aufruf: npm run seed -- <Fahrradanzahl von ${MIN_BIKES} bis ${MAX_BIKES}> [--backend mongo]`);
  }

  const variable = useMongo ? "MONGODB_URI" : "DATABASE_URL";
  const connectionString = process.env[variable];
  if (!connectionString) {
    throw new Error(`Setze ${variable} auf die ${useMongo ? "MongoDB" : "PostgreSQL"}-Verbindungs-URL.`);
  }

  const runId = randomUUID().replaceAll("-", "");
  const save = useMongo ? saveMongoSeed : saveSeed;
  try {
    await save(connectionString, runId, generateSeed(count));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Seed-Lauf ${runId} fehlgeschlagen: ${message}`);
  }
  console.log(`Seed-Lauf ${runId}: ${count} Fahrräder und ${count * 3} Wartungseinträge gespeichert.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
