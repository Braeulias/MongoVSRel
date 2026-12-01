import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { availableParallelism, cpus } from "node:os";
import {
  benchmarkMongo, benchmarkPostgres, sortedFindIndex,
  type BenchmarkDatabase, type BikeProjection, type StationSummary,
} from "./benchmark-databases.js";
import { benchmarkSettings, elapsed, lexicalCompare, median, readDigest } from "./benchmark-workload.js";
import { generateSeed } from "./generator.js";
import { bikeAssetTag } from "./seed-batches.js";

async function seedFixture(backend: BenchmarkDatabase, count: number, runId: string) {
  await backend.reset();
  await backend.insert(runId, generateSeed(count));
  await backend.prepareReads();
}

function expectedSortedBikes(count: number, runId: string) {
  const bikes: BikeProjection[] = [];
  for (const { bike } of generateSeed(count).cases) {
    if (bike.type === "Electric") {
      bikes.push({
        assetTag: bikeAssetTag(runId, bike.key), modelName: bike.modelName, acquiredOn: bike.acquiredOn,
      });
    }
  }
  return bikes.sort((a, b) =>
    lexicalCompare(a.acquiredOn, b.acquiredOn) || lexicalCompare(a.assetTag, b.assetTag));
}

function expectedStationSummary(count: number) {
  const seed = generateSeed(count);
  const stations = new Map<number, StationSummary>(seed.stations.map(({ key, name }) => [
    key, { station: name, bikes: 0, jobs: 0 },
  ]));
  for (const { bike, jobs } of seed.cases) {
    const summary = stations.get(bike.stationKey)!;
    summary.bikes++;
    summary.jobs += jobs.length;
  }
  return [...stations.values()].sort((a, b) => lexicalCompare(a.station, b.station));
}

async function compareIndexes(
  mongo: Awaited<ReturnType<typeof benchmarkMongo>>, count: number, repeats: number,
) {
  const runId = randomUUID().replaceAll("-", "");
  const expected = expectedSortedBikes(count, runId);
  const digest = readDigest(expected, "sorted");
  await seedFixture(mongo, count, runId);

  const measure = async () => {
    assert.equal(readDigest(await mongo.sortedFind(), "sorted"), digest, "Find-Ergebnis beim Aufwärmen");
    const plan = await mongo.explainSortedFind();
    assert.equal(plan.returned, expected.length, "Explain-Rückgabemenge");
    const timingsMs: number[] = [];
    for (let i = 0; i < repeats; i++) {
      const { result, ms } = await elapsed(() => mongo.sortedFind());
      assert.equal(readDigest(result, "sorted"), digest, "Find-Ergebnis");
      timingsMs.push(ms);
    }
    return { medianMs: median(timingsMs), timingsMs, plan };
  };

  const withoutIndex = await measure();
  await mongo.setSortedFindIndex(true);
  try {
    const withIndex = await measure();
    return { bikes: count, returned: expected.length, withoutIndex, withIndex };
  } finally {
    await mongo.setSortedFindIndex(false);
  }
}

async function compareAggregation(
  postgres: BenchmarkDatabase, mongo: BenchmarkDatabase, count: number, repeats: number,
) {
  const runId = randomUUID().replaceAll("-", "");
  const expected = expectedStationSummary(count);
  for (const backend of [postgres, mongo]) {
    await seedFixture(backend, count, runId);
    assert.deepEqual(await backend.stationSummary(), expected, `${backend.name} Aufwärmen`);
  }

  const timings = { PostgreSQL: [] as number[], MongoDB: [] as number[] };
  for (let i = 0; i < repeats; i++) {
    const order = i % 2 === 0 ? [postgres, mongo] : [mongo, postgres];
    for (const backend of order) {
      const { result, ms } = await elapsed(() => backend.stationSummary());
      assert.deepEqual(result, expected, `${backend.name} Stationsergebnis`);
      timings[backend.name].push(ms);
    }
  }

  return {
    bikes: count,
    stations: expected,
    postgres: { medianMs: median(timings.PostgreSQL), timingsMs: timings.PostgreSQL },
    mongo: { medianMs: median(timings.MongoDB), timingsMs: timings.MongoDB },
  };
}

async function compareValidation(
  mongo: Awaited<ReturnType<typeof benchmarkMongo>>, count: number, repeats: number, sizeIndex: number,
) {
  const runId = randomUUID().replaceAll("-", "");
  const strictMs: number[] = [];
  const offMs: number[] = [];
  for (let repetition = 0; repetition < repeats; repetition++) {
    const levels = (sizeIndex + repetition) % 2 === 0 ? [false, true] : [true, false];
    for (const enabled of levels) {
      await mongo.reset();
      await mongo.setBikeValidation(enabled);
      const fixture = generateSeed(count);
      const { ms } = await elapsed(() => mongo.insert(runId, fixture));
      const { bikes, jobs } = await mongo.state();
      assert.equal(bikes, count, "Anzahl Fahrräder nach dem Write");
      assert.equal(jobs, count * 3, "Anzahl Wartungen nach dem Write");
      (enabled ? strictMs : offMs).push(ms);
    }
  }
  return {
    bikes: count, jobs: count * 3,
    withoutValidation: { medianMs: median(offMs), timingsMs: offMs },
    withValidation: { medianMs: median(strictMs), timingsMs: strictMs },
  };
}

async function main() {
  const [mode] = process.argv.slice(2);
  assert.ok(mode === "index" || mode === "aggregation" || mode === "validation",
    "Benchmark-Modus muss index, aggregation oder validation sein.");
  const { DATABASE_URL, MONGODB_URI, BENCH_BONUS_REPORT } = process.env;
  assert.ok(MONGODB_URI, "Setze MONGODB_URI für den Benchmark.");
  const { sizes, repeats } = benchmarkSettings(process.env);
  const startedAt = new Date().toISOString();
  const filename = `benchmark-${mode}-results`;
  const reportPath = BENCH_BONUS_REPORT ?? (existsSync(`${filename}.json`)
    ? `${filename}-${startedAt.replace(/[:.]/g, "-")}.json`
    : `${filename}.json`);
  assert.ok(!existsSync(reportPath), `Bericht existiert bereits: ${reportPath}`);

  const database = `bike_bench_${randomUUID().replaceAll("-", "")}`;
  const cleanups: (() => Promise<void>)[] = [];
  const hooks = { after: (cleanup: () => Promise<void>) => { cleanups.push(cleanup); } };
  const environment = { node: process.version, cpu: cpus()[0]?.model, parallelism: availableParallelism() };
  const base = { mode, startedAt, sizes, repeats, environment };

  try {
    const mongo = await benchmarkMongo(hooks, MONGODB_URI, database);
    if (mode === "index") {
      const results = [];
      for (const count of sizes) {
        console.log(`MongoDB-Indexvergleich · ${count} Fahrräder`);
        results.push(await compareIndexes(mongo, count, repeats));
      }
      console.table(results.map(({ bikes, returned, withoutIndex, withIndex }) => ({
        bikes, returned, withoutMs: withoutIndex.medianMs.toFixed(2), withMs: withIndex.medianMs.toFixed(2),
        scannedWithout: withoutIndex.plan.documentsExamined, scannedWith: withIndex.plan.documentsExamined,
        indexUsed: withIndex.plan.indexesUsed.includes(sortedFindIndex.name),
      })));
      await writeFile(reportPath, JSON.stringify({
        ...base, database: mongo.info,
        query: { filter: { bikeType: "Electric" }, projection: ["assetTag", "modelName", "acquiredOn"],
          sort: { acquiredOn: 1, assetTag: 1 } },
        addedIndex: sortedFindIndex, results,
      }, null, 2) + "\n", { flag: "wx" });
    } else if (mode === "aggregation") {
      assert.ok(DATABASE_URL, "Setze DATABASE_URL für den Aggregationsvergleich.");
      const postgres = await benchmarkPostgres(hooks, DATABASE_URL, database);
      const results = [];
      for (const count of sizes) {
        console.log(`Aggregationsvergleich · ${count} Fahrräder`);
        results.push(await compareAggregation(postgres, mongo, count, repeats));
      }
      console.table(results.map(({ bikes, stations, postgres, mongo }) => ({
        bikes, stations: stations.length, postgresMs: postgres.medianMs.toFixed(2), mongoMs: mongo.medianMs.toFixed(2),
      })));
      await writeFile(reportPath, JSON.stringify({
        ...base, databases: { PostgreSQL: postgres.info, MongoDB: mongo.info },
        query: "Fahrräder und Wartungen pro Station zählen", results,
      }, null, 2) + "\n", { flag: "wx" });
    } else {
      await mongo.setBikeValidation(true);
      const checks = await mongo.verifyBikeValidation();
      console.log(`Schema-Prüfung bestanden. ${checks.rejected.length} ungültige Writes mit Code 121 abgewiesen.`);
      console.table(checks.rejected);
      const results = [];
      for (const [sizeIndex, count] of sizes.entries()) {
        console.log(`MongoDB-Schema-Validierung · ${count} Fahrräder`);
        results.push(await compareValidation(mongo, count, repeats, sizeIndex));
      }
      console.table(results.map(({ bikes, jobs, withoutValidation, withValidation }) => ({
        bikes, jobs, withoutMs: withoutValidation.medianMs.toFixed(2), withMs: withValidation.medianMs.toFixed(2),
      })));
      await writeFile(reportPath, JSON.stringify({
        ...base, database: mongo.info, validationLevels: { without: "off", with: "strict" },
        validationAction: "error", checks, results,
      }, null, 2) + "\n", { flag: "wx" });
    }
    console.log(`Messbericht: ${reportPath}`);
  } finally {
    const outcomes = await Promise.allSettled(cleanups.reverse().map((cleanup) => cleanup()));
    for (const outcome of outcomes) {
      if (outcome.status === "rejected") {
        console.error("Benchmark-Datenbank konnte nicht entfernt werden:", database, outcome.reason);
        process.exitCode = 1;
      }
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
