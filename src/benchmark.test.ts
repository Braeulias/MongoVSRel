import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { availableParallelism, cpus, freemem, totalmem } from "node:os";
import { performance } from "node:perf_hooks";
import test from "node:test";
import {
  benchmarkMongo, benchmarkPostgres,
  type BenchmarkDatabase, type BikeDetails, type BikeProjection, type FixtureState, type ReadMode,
} from "./benchmark-databases.js";
import { generateSeed, isBikeCount } from "./generator.js";

const readModes = ["all", "filtered", "projected", "sorted"] as const;
const operations = [
  "write", "find-all", "find-filtered", "find-projected", "find-sorted",
  "update-filtered", "update-all", "delete-filtered",
] as const;
type Operation = typeof operations[number];
type Backend = BenchmarkDatabase["name"];

interface Sample {
  bikes: number;
  repetition: number;
  operation: Operation;
  backend: Backend;
  ms: number;
  records: number;
}

const lexicalCompare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

function readDigest(rows: BikeProjection[], mode: ReadMode) {
  if (mode === "sorted") {
    for (let i = 1; i < rows.length; i++) {
      const previous = rows[i - 1];
      const current = rows[i];
      assert.ok((lexicalCompare(previous.acquiredOn, current.acquiredOn) ||
        lexicalCompare(previous.assetTag, current.assetTag)) < 0, "Find-Sortierung");
    }
  } else {
    rows.sort((a, b) => lexicalCompare(a.assetTag, b.assetTag));
  }

  const hash = createHash("sha256");
  for (const row of rows) {
    const fields: unknown[] = [row.assetTag, row.modelName, row.acquiredOn];
    if (mode === "all" || mode === "filtered") {
      const { bikeType, availableForRent, station, maintenanceJobs } = row as BikeDetails;
      assert.equal(maintenanceJobs.length, 3);
      assert.equal(new Set(maintenanceJobs.map(({ mechanic }) => mechanic.displayName)).size, 3);
      fields.push(bikeType, availableForRent, [station.name, station.address, station.capacity],
        maintenanceJobs.map(({ servicedAt, serviceType, notes, mechanic }) =>
          [servicedAt, serviceType, notes, mechanic.displayName]));
    } else {
      assert.deepEqual(Object.keys(row).sort(), ["acquiredOn", "assetTag", "modelName"]);
    }
    hash.update(JSON.stringify(fields));
  }
  return hash.digest("hex");
}

function expectedState(count: number): FixtureState {
  const state = { bikes: count, jobs: 0, electric: 0, available: 0, electricAvailable: 0 };
  for (const { bike, jobs } of generateSeed(count).cases) {
    state.jobs += jobs.length;
    if (bike.availableForRent) state.available++;
    if (bike.type === "Electric") {
      state.electric++;
      if (bike.availableForRent) state.electricAvailable++;
    }
  }
  return state;
}

async function elapsed<T>(operation: () => Promise<T>) {
  const start = performance.now();
  const result = await operation();
  return { result, ms: performance.now() - start };
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

test("PostgreSQL und MongoDB · CRUD und Laufzeiten", async (t) => {
  const { DATABASE_URL, MONGODB_URI, BENCH_SIZES = "100,1000,100000",
    BENCH_REPEATS = "3", BENCH_REPORT = "benchmark-results.json" } = process.env;
  assert.ok(DATABASE_URL && MONGODB_URI, "Setze DATABASE_URL und MONGODB_URI für den Benchmark.");
  const sizes = BENCH_SIZES.split(",").map(Number);
  assert.ok(sizes.every(isBikeCount) && new Set(sizes).size === sizes.length, "Ungültige BENCH_SIZES.");
  const repeats = Number(BENCH_REPEATS);
  assert.ok(Number.isSafeInteger(repeats) && repeats > 0, "Ungültige BENCH_REPEATS.");

  const startedAt = new Date().toISOString();
  const memoryAvailableBytesAtStart = freemem();
  const database = `bike_bench_${randomUUID().replaceAll("-", "")}`;
  const postgres = await benchmarkPostgres(t, DATABASE_URL, database);
  const mongo = await benchmarkMongo(t, MONGODB_URI, database);
  const samples: Sample[] = [];

  for (const [sizeIndex, count] of sizes.entries()) {
    const passed = await t.test(`${count} Fahrräder`, async (sizeTest) => {
      const baseline = expectedState(count);
      for (let repetition = 1; repetition <= repeats; repetition++) {
        sizeTest.diagnostic(`Wiederholung ${repetition}/${repeats}`);
        const backends = (sizeIndex + repetition) % 2 === 1 ? [postgres, mongo] : [mongo, postgres];
        const runId = randomUUID().replaceAll("-", "");
        const record = (backend: BenchmarkDatabase, operation: Operation, ms: number, records: number) =>
          samples.push({ bikes: count, repetition, operation, backend: backend.name, ms, records });

        for (const backend of backends) {
          await backend.reset();
          const fixture = generateSeed(count);
          const { ms } = await elapsed(() => backend.insert(runId, fixture));
          assert.deepEqual(await backend.state(), baseline, `${backend.name} Seed`);
          record(backend, "write", ms, baseline.bikes);
          await backend.prepareReads();
        }

        for (const mode of readModes) {
          let firstDigest: string | undefined;
          for (const backend of backends) {
            const { ms, result: rows } = await elapsed(() => backend.read(mode));
            assert.equal(rows.length, mode === "all" ? count : baseline.electric, `${backend.name} Find ${mode}`);
            const digest = readDigest(rows, mode);
            if (firstDigest) assert.equal(digest, firstDigest, `Find ${mode}: verschiedene Ergebnisse`);
            firstDigest = digest;
            record(backend, `find-${mode}`, ms, rows.length);
          }
        }

        for (const filtered of [true, false]) {
          for (const backend of backends) {
            const { ms, result: updated } = await elapsed(() => backend.update(filtered));
            assert.equal(updated, filtered ? baseline.electric : count, `${backend.name} Update`);
            assert.deepEqual(await backend.state(), {
              ...baseline, available: filtered ? baseline.available - baseline.electricAvailable : 0,
              electricAvailable: 0,
            }, `${backend.name} Update-Zustand`);
            record(backend, filtered ? "update-filtered" : "update-all", ms, updated);
            await backend.restoreAvailability();
            assert.deepEqual(await backend.state(), baseline, `${backend.name} wiederhergestellter Zustand`);
          }
        }

        for (const backend of backends) {
          const { ms, result: deleted } = await elapsed(() => backend.deleteFiltered());
          assert.equal(deleted, baseline.electric, `${backend.name} Delete`);
          assert.deepEqual(await backend.state(), {
            bikes: baseline.bikes - deleted, jobs: baseline.jobs - deleted * 3,
            electric: 0, available: baseline.available - baseline.electricAvailable, electricAvailable: 0,
          }, `${backend.name} Delete-Zustand`);
          record(backend, "delete-filtered", ms, deleted);
        }
      }
    }).then(() => samples.filter((sample) => sample.bikes === count).length);
    assert.equal(passed, repeats * operations.length * 2, "Benchmark für diese Größe unvollständig.");
  }

  const summary = sizes.flatMap((bikes) => operations.map((operation) => {
    const matching = samples.filter((sample) => sample.bikes === bikes && sample.operation === operation);
    const backendMedian = (backend: Backend) =>
      median(matching.filter((sample) => sample.backend === backend).map(({ ms }) => ms));
    return {
      bikes, operation, records: matching[0].records,
      postgresMedianMs: backendMedian("PostgreSQL"),
      mongoMedianMs: backendMedian("MongoDB"),
    };
  }));
  console.table(summary.map(({ postgresMedianMs, mongoMedianMs, ...row }) => ({
    ...row, postgresMs: postgresMedianMs.toFixed(2), mongoMs: mongoMedianMs.toFixed(2),
  })));
  const report = {
    startedAt,
    environment: {
      node: process.version, platform: process.platform, architecture: process.arch,
      cpu: cpus()[0]?.model, availableParallelism: availableParallelism(),
      memoryBytes: totalmem(), memoryAvailableBytesAtStart,
    },
    databases: { PostgreSQL: postgres.info, MongoDB: mongo.info },
    sizes, repeats, summary, samples,
  };
  await writeFile(BENCH_REPORT, JSON.stringify(report, null, 2) + "\n");
  t.diagnostic(`Messbericht: ${BENCH_REPORT}`);
});
