import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MongoClient, type Filter } from "mongodb";
import { generateSeed, isBikeCount } from "./generator.js";
import { generateBikeDocuments, type BikeDocument } from "./mongo.js";

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const bikeTag = /^[a-f0-9]{32}-\d{6}$/;
const bikeTypes = new Set(["City", "Trekking", "Mountain", "Electric"]);
const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/lab.css", ["lab.css", "text/css; charset=utf-8"]],
  ["/lab.js", ["lab.js", "text/javascript; charset=utf-8"]],
]);
const commands = new Map<string, { args: readonly string[]; report: string }>([
  ["crud", { args: ["--test", "benchmark.test.js"], report: "BENCH_REPORT" }],
  ...["index", "validation", "aggregation"].map((mode) =>
    [mode, { args: ["benchmark-bonus.js", mode], report: "BENCH_BONUS_REPORT" }] as const),
  ...["referencing", "cloud"].map((mode) =>
    [mode, { args: ["model-benchmarks.js", mode], report: "BENCH_EXTENSION_REPORT" }] as const),
]);
type LabBike = Omit<BikeDocument, "modelName"> & { modelName: string };

function json(response: ServerResponse, status: number, data: unknown) {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify(data));
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
    throw new HttpError(415, "Erwartet application/json.");
  }
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    const bytes = Buffer.from(chunk);
    length += bytes.length;
    if (length > 16_384) throw new HttpError(413, "Die Anfrage ist zu groß.");
    chunks.push(bytes);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // Report syntax errors and unexpected body types the same way.
  }
  throw new HttpError(400, "Ungültige JSON-Daten.");
}

function bikeFields(value: Record<string, unknown>) {
  const { modelName, bikeType, availableForRent } = value;
  if (typeof modelName !== "string" || !modelName.trim() || modelName.trim().length > 100 ||
      typeof bikeType !== "string" || !bikeTypes.has(bikeType) || typeof availableForRent !== "boolean") {
    throw new HttpError(400, "Gib einen Modellnamen, einen gültigen Typ und die Verfügbarkeit an.");
  }
  return { modelName: modelName.trim(), bikeType: bikeType as BikeDocument["bikeType"], availableForRent };
}

type Job = {
  status: "running" | "done" | "error";
  mode: string;
  startedAt: string;
  report?: unknown;
  error?: string;
};

async function runBenchmark(job: Job, command: NonNullable<ReturnType<typeof commands.get>>, size: number, repeats: number) {
  const directory = await mkdtemp(join(tmpdir(), "bike-lab-"));
  const file = join(directory, "report.json");
  try {
    const args = command.args.map((part) => part.endsWith(".js")
      ? fileURLToPath(new URL(part, import.meta.url)) : part);
    const child = spawn(process.execPath, args, {
      env: { ...process.env, BENCH_SIZES: String(size), BENCH_REPEATS: String(repeats), [command.report]: file },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let errors = "";
    child.stderr.on("data", (chunk: Buffer) => { errors = (errors + chunk.toString()).slice(-1800); });
    const [code] = await once(child, "close");
    if (code !== 0) throw new Error(errors.trim() || `Benchmark beendet mit Code ${code}.`);
    job.report = JSON.parse(await readFile(file, "utf8"));
    job.status = "done";
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function main() {
  const { MONGODB_URI, DATABASE_URL, CLOUD_DATABASE_URL, CLOUD_MONGODB_URI, LAB_PORT = "8080" } = process.env;
  if (!MONGODB_URI) throw new Error("Setze MONGODB_URI für das Fahrradlab.");
  const port = Number(LAB_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Ungültiger LAB_PORT.");
  const origin = `http://127.0.0.1:${port}`;
  const client = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 5_000 });
  let task: Promise<void> | undefined;
  let job: Job | null = null;
  const bikes = client.db().collection<LabBike>("bikes");
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", origin);
      const method = request.method;
      if (method !== "GET" && request.headers.origin && request.headers.origin !== origin) {
        throw new HttpError(403, "Diese Herkunft ist nicht erlaubt.");
      }

      const asset = assets.get(url.pathname);
      if (method === "GET" && asset) {
        const [file, type] = asset;
        const body = await readFile(new URL(`../frontend/${file}`, import.meta.url));
        response.writeHead(200, {
          "Content-Type": type,
          "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'",
          "X-Content-Type-Options": "nosniff",
        });
        response.end(body);
        return;
      }

      if (url.pathname === "/api/bikes" && method === "GET") {
        const filter: Filter<LabBike> = {};
        const type = url.searchParams.get("type");
        const after = url.searchParams.get("after");
        if (type) {
          if (!bikeTypes.has(type)) throw new HttpError(400, "Ungültiger Fahrradtyp.");
          filter.bikeType = type as BikeDocument["bikeType"];
        }
        if (after) {
          if (!bikeTag.test(after)) throw new HttpError(400, "Ungültiger Seitenzeiger.");
          filter._id = { $gt: after };
        }
        const list = await bikes.find(filter, {
          projection: { modelName: 1, assetTag: 1, bikeType: 1, availableForRent: 1, "station.name": 1 },
        }).sort({ _id: 1 }).limit(31).toArray();
        return json(response, 200, { bikes: list.slice(0, 30), next: list.length > 30 ? list[29]._id : null });
      }
      if (url.pathname === "/api/bikes" && method === "POST") {
        const fields = bikeFields(await readJson(request));
        const template = generateBikeDocuments(randomUUID().replaceAll("-", ""), generateSeed(10)).next().value;
        if (!template) throw new Error("Keine Fahrradvorlage.");
        const bike = { ...template, ...fields };
        await bikes.insertOne(bike);
        return json(response, 201, bike);
      }

      const detail = url.pathname.match(/^\/api\/bikes\/([a-f0-9]{32}-\d{6})$/);
      if (detail) {
        const filter = { _id: detail[1] };
        if (method === "GET") {
          const bike = await bikes.findOne(filter);
          if (bike) return json(response, 200, bike);
        } else if (method === "PATCH") {
          const fields = bikeFields(await readJson(request));
          const bike = await bikes.findOneAndUpdate(filter, { $set: fields }, { returnDocument: "after" });
          if (bike) return json(response, 200, bike);
        } else if (method === "DELETE") {
          if ((await bikes.deleteOne(filter)).deletedCount === 1) return json(response, 200, { deleted: true });
        }
        throw new HttpError(404, "Fahrrad nicht gefunden.");
      }

      if (url.pathname === "/api/benchmark" && method === "GET") {
        return json(response, 200, { job, postgres: Boolean(DATABASE_URL),
          cloud: Boolean(DATABASE_URL && CLOUD_DATABASE_URL && CLOUD_MONGODB_URI) });
      }
      if (url.pathname === "/api/benchmark" && method === "POST") {
        const { mode, size, repeats } = await readJson(request);
        const command = typeof mode === "string" ? commands.get(mode) : undefined;
        if (!command || typeof mode !== "string" || typeof size !== "number" || !isBikeCount(size)
            || (repeats !== 1 && repeats !== 3)) throw new HttpError(400, "Ungültige Benchmark-Parameter.");
        if (["crud", "aggregation", "referencing", "cloud"].includes(mode) && !DATABASE_URL) {
          throw new HttpError(400, "Setze DATABASE_URL für diese Variante.");
        }
        if (mode === "cloud" && !(CLOUD_DATABASE_URL && CLOUD_MONGODB_URI)) {
          throw new HttpError(400, "Für diese Variante fehlen die Cloud-Verbindungen.");
        }
        if (task) throw new HttpError(409, "Ein Benchmark läuft bereits.");
        const running: Job = { status: "running", mode, startedAt: new Date().toISOString() };
        job = running;
        task = runBenchmark(running, command, size, repeats).catch((error: unknown) => {
          running.status = "error";
          running.error = (error instanceof Error ? error.message : String(error))
            .replace(/(?:mongodb(?:\+srv)?|postgres(?:ql)?):\/\/[^\s"'<>]+/g, "[Verbindungs-URL]");
        }).finally(() => { task = undefined; });
        return json(response, 202, job);
      }
      throw new HttpError(404, "Seite nicht gefunden.");
    } catch (error) {
      if (error instanceof HttpError) json(response, error.status, { error: error.message });
      else json(response, 500, { error: "Datenbank oder Server konnte die Anfrage nicht verarbeiten." });
    }
  });

  try {
    await client.connect();
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
  } catch (error) {
    await client.close();
    throw error;
  }
  console.log(`Fahrradlab · ${origin}`);
  const stop = () => {
    server.close(async () => {
      await task;
      await client.close();
    });
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
