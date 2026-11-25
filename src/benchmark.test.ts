import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { availableParallelism, cpus, freemem, totalmem } from "node:os";
import test from "node:test";
import { benchmarkMongo, benchmarkPostgres } from "./benchmark-databases.js";
import { benchmarkSettings, operations, runCrudPair, type Backend, type Sample } from "./benchmark-workload.js";

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

test("PostgreSQL und MongoDB · CRUD und Laufzeiten", async (t) => {
  const { DATABASE_URL, MONGODB_URI, BENCH_REPORT = "benchmark-results.json" } = process.env;
  assert.ok(DATABASE_URL && MONGODB_URI, "Setze DATABASE_URL und MONGODB_URI für den Benchmark.");
  const { sizes, repeats } = benchmarkSettings(process.env);

  const startedAt = new Date().toISOString();
  const memoryAvailableBytesAtStart = freemem();
  const database = `bike_bench_${randomUUID().replaceAll("-", "")}`;
  const postgres = await benchmarkPostgres(t, DATABASE_URL, database);
  const mongo = await benchmarkMongo(t, MONGODB_URI, database);
  const samples: Sample[] = [];

  for (const [sizeIndex, count] of sizes.entries()) {
    const passed = await t.test(`${count} Fahrräder`, async (sizeTest) => {
      for (let repetition = 1; repetition <= repeats; repetition++) {
        sizeTest.diagnostic(`Wiederholung ${repetition}/${repeats}`);
        const backends = (sizeIndex + repetition) % 2 === 1 ? [postgres, mongo] : [mongo, postgres];
        samples.push(...await runCrudPair(count, repetition, backends));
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
