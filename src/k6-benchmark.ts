import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { benchmarkMongo, benchmarkPostgres } from "./benchmark-databases.js";
import { benchmarkSettings, elapsed, operations, runCrudPair } from "./benchmark-workload.js";
import { generateSeed, isBikeCount } from "./generator.js";
import { bikeAssetTag } from "./seed-batches.js";

const execute = promisify(execFile);

async function k6Version() {
  try {
    const { stdout } = await execute("k6", ["version"]);
    return stdout.trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error("k6 wurde nicht gefunden. Installiere k6 im PATH.");
    }
    throw new Error(`k6 konnte nicht gestartet werden: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function send(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

async function runK6(env: NodeJS.ProcessEnv, signal: AbortSignal) {
  const script = fileURLToPath(new URL("../benchmarks/k6.js", import.meta.url));
  const child = spawn("k6", ["run", script], { env, signal, stdio: "inherit" });
  const [exitCode, exitSignal] = await once(child, "close");
  if (exitCode !== 0) {
    throw new Error(`k6 fehlgeschlagen (${exitSignal ?? exitCode}).`);
  }
}

async function main() {
  const { DATABASE_URL, MONGODB_URI, BENCH_MODE = "crud", BENCH_LOAD_VUS = "20",
    BENCH_LOAD_DURATION = "20s", BENCH_LOAD_SIZE = "1000", BENCH_K6_REPORT = "k6-results" } = process.env;
  assert.ok(DATABASE_URL && MONGODB_URI, "Setze DATABASE_URL und MONGODB_URI für den Benchmark.");
  assert.ok(BENCH_MODE === "crud" || BENCH_MODE === "read", "BENCH_MODE muss crud oder read sein.");
  const version = await k6Version();
  const { sizes, repeats } = benchmarkSettings(process.env);
  const loadSize = Number(BENCH_LOAD_SIZE);
  const vus = Number(BENCH_LOAD_VUS);
  if (BENCH_MODE === "read") {
    assert.ok(isBikeCount(loadSize), "Ungültige BENCH_LOAD_SIZE.");
    assert.ok(Number.isSafeInteger(vus) && vus > 0, "Ungültige BENCH_LOAD_VUS.");
    assert.ok(/^[1-9]\d*[smh]$/.test(BENCH_LOAD_DURATION), "Ungültige BENCH_LOAD_DURATION, z. B. 20s.");
  }
  const poolSize = BENCH_MODE === "read" ? Math.min(vus, 20) : 0;
  const database = `bike_bench_${randomUUID().replaceAll("-", "")}`;
  const cleanup: (() => Promise<void>)[] = [];
  const hooks = { after: (callback: () => Promise<void>) => { cleanup.push(callback); } };
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  try {
    const postgres = await benchmarkPostgres(hooks, DATABASE_URL, database, poolSize);
    const mongo = await benchmarkMongo(hooks, MONGODB_URI, database, poolSize);
    const backends = { postgres, mongo };
    const runId = randomUUID().replaceAll("-", "");

    if (BENCH_MODE === "read") {
      for (const backend of Object.values(backends)) {
        await backend.insert(runId, generateSeed(loadSize));
        await backend.prepareReads();
      }
      const tags = Array.from({ length: poolSize }, (_, index) =>
        bikeAssetTag(runId, index % loadSize + 1));
      const pgBikes = await Promise.all(tags.map((tag) => postgres.readBike(tag)));
      const mongoBikes = await Promise.all(tags.map((tag) => mongo.readBike(tag)));
      assert.ok(pgBikes.every((bike) => bike?.maintenanceJobs.length === 3));
      assert.deepEqual(pgBikes, JSON.parse(JSON.stringify(mongoBikes)), "Unterschiedliche Fahrraddetails");
    }

    const active = new Set<Promise<void>>();
    let crudRunning = false;
    const server = createServer((request, response) => {
      const work = (async () => {
        if (BENCH_MODE === "crud" && request.method === "POST") {
          const match = request.url?.match(/^\/crud\/(\d+)\/(\d+)$/);
          const count = Number(match?.[1]);
          const repetition = Number(match?.[2]);
          const sizeIndex = sizes.indexOf(count);
          if (sizeIndex < 0 || repetition < 1 || repetition > repeats) {
            return send(response, 400, { error: "Ungültiger Testfall." });
          }
          if (crudRunning) return send(response, 409, { error: "Ein CRUD-Test läuft bereits." });
          crudRunning = true;
          try {
            const order = (sizeIndex + repetition) % 2 === 1 ? [postgres, mongo] : [mongo, postgres];
            console.log(`k6 CRUD · ${count} Fahrräder · ${repetition}/${repeats}`);
            send(response, 200, await runCrudPair(count, repetition, order));
          } finally {
            crudRunning = false;
          }
          return;
        }

        if (BENCH_MODE === "read" && request.method === "GET") {
          const match = request.url?.match(/^\/bike\/(postgres|mongo)\/(\d+)$/);
          const key = Number(match?.[2]);
          if (!match || key < 1 || key > loadSize) return send(response, 400, { error: "Ungültiges Fahrrad." });
          const backend = backends[match[1] as keyof typeof backends];
          const { ms, result: bike } = await elapsed(() => backend.readBike(bikeAssetTag(runId, key)));
          return send(response, bike ? 200 : 404, { ms, bike });
        }

        send(response, 404, { error: "Unbekannte Benchmark-Operation." });
      })().catch((error: unknown) => {
        console.error(error);
        if (!response.headersSent) send(response, 500, { error: "Benchmark-Operation fehlgeschlagen." });
        else response.destroy();
      });
      active.add(work);
      void work.then(() => active.delete(work));
    });

    try {
      controller.signal.throwIfAborted();
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const env = { ...process.env };
      delete env.DATABASE_URL;
      delete env.MONGODB_URI;
      Object.assign(env, {
        K6_NO_USAGE_REPORT: "true",
        BIKE_BENCH_URL: `http://127.0.0.1:${address.port}`,
        BIKE_BENCH_MODE: BENCH_MODE,
        BIKE_BENCH_SIZES: sizes.join(","),
        BIKE_BENCH_REPEATS: String(repeats),
        BIKE_BENCH_OPERATIONS: operations.join(","),
        BIKE_BENCH_LOAD_SIZE: String(loadSize),
        BIKE_BENCH_VUS: String(vus),
        BIKE_BENCH_DURATION: BENCH_LOAD_DURATION,
        BIKE_BENCH_METADATA: JSON.stringify({
          k6: version, node: process.version,
          databases: { PostgreSQL: postgres.info, MongoDB: mongo.info },
        }),
      });
      if (BENCH_MODE === "crud") {
        await runK6({ ...env, BIKE_BENCH_REPORT: `${BENCH_K6_REPORT}.json` }, controller.signal);
      } else {
        for (const backend of ["postgres", "mongo"]) {
          await runK6({
            ...env, BIKE_BENCH_BACKEND: backend,
            BIKE_BENCH_REPORT: `${BENCH_K6_REPORT}-${backend}.json`,
          }, controller.signal);
        }
      }
    } finally {
      if (server.listening) await new Promise<void>((resolve) => { server.close(() => resolve()); });
      await Promise.allSettled(active);
    }
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
    const results = await Promise.allSettled(cleanup.reverse().map((callback) => callback()));
    for (const result of results) {
      if (result.status === "rejected") {
        console.error("Benchmark-Datenbank konnte nicht entfernt werden:", database, result.reason);
        process.exitCode = 1;
      }
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
