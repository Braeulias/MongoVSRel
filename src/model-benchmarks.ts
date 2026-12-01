import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { benchmarkMongo, benchmarkPostgres, type CrudBenchmarkDatabase } from "./benchmark-databases.js";
import { benchmarkSettings, median, operations, runCrudPair, type Sample } from "./benchmark-workload.js";
import { benchmarkMongoReferences } from "./mongo-references.js";

async function main() {
  const [mode] = process.argv.slice(2);
  assert.ok(mode === "referencing" || mode === "cloud", "Benchmark-Modus muss referencing oder cloud sein.");
  const { DATABASE_URL, MONGODB_URI, CLOUD_DATABASE_URL, CLOUD_MONGODB_URI, BENCH_EXTENSION_REPORT } = process.env;
  assert.ok(DATABASE_URL && MONGODB_URI, "Setze DATABASE_URL und MONGODB_URI.");
  if (mode === "cloud") {
    assert.ok(CLOUD_DATABASE_URL && CLOUD_MONGODB_URI, "Setze CLOUD_DATABASE_URL und CLOUD_MONGODB_URI.");
    assert.ok(CLOUD_DATABASE_URL !== DATABASE_URL && CLOUD_MONGODB_URI !== MONGODB_URI,
      "Gib für den Cloud-Vergleich separate Server-Verbindungen an.");
  }
  const { sizes, repeats } = benchmarkSettings(process.env);
  const startedAt = new Date().toISOString();
  const filename = `benchmark-${mode}-results`;
  const reportPath = BENCH_EXTENSION_REPORT ?? (existsSync(`${filename}.json`)
    ? `${filename}-${startedAt.replace(/[:.]/g, "-")}.json` : `${filename}.json`);
  assert.ok(!existsSync(reportPath), `Bericht existiert bereits: ${reportPath}`);

  const cleanups: (() => Promise<void>)[] = [];
  const hooks = { after: (cleanup: () => Promise<void>) => { cleanups.push(cleanup); } };
  const name = () => `bike_bench_${randomUUID().replaceAll("-", "")}`;
  type Group = { location: string; backends: CrudBenchmarkDatabase[] };
  const samples: (Sample & { location: string })[] = [];

  try {
    const groups: Group[] = [{
      location: "Lokal",
      backends: [
        await benchmarkPostgres(hooks, DATABASE_URL, name()),
        await benchmarkMongo(hooks, MONGODB_URI, name()),
      ],
    }];
    if (mode === "referencing") {
      groups[0].backends.push(await benchmarkMongoReferences(hooks, MONGODB_URI, name()));
    } else {
      groups.push({
        location: "Cloud",
        backends: [
          await benchmarkPostgres(hooks, CLOUD_DATABASE_URL!, name(), 0, true),
          await benchmarkMongo(hooks, CLOUD_MONGODB_URI!, name()),
        ],
      });
    }

    for (const [sizeIndex, bikes] of sizes.entries()) {
      for (let repetition = 1; repetition <= repeats; repetition++) {
        const order = repetition % 2 === 1 ? groups : [...groups].reverse();
        for (const { location, backends } of order) {
          const offset = (repetition + sizeIndex - 1) % backends.length;
          console.log(`${location} · ${bikes} Fahrräder · ${repetition}/${repeats}`);
          const rotated = [...backends.slice(offset), ...backends.slice(0, offset)];
          for (const sample of await runCrudPair(bikes, repetition, rotated)) {
            samples.push({ ...sample, location });
          }
        }
      }
    }

    const summary = sizes.flatMap((bikes) => operations.flatMap((operation) =>
      groups.flatMap(({ location, backends }) => backends.map(({ name: backend }) => {
        const matches = samples.filter((s) => s.bikes === bikes && s.operation === operation
          && s.location === location && s.backend === backend);
        assert.equal(matches.length, repeats);
        return { bikes, operation, backend, location, records: matches[0].records,
          medianMs: median(matches.map(({ ms }) => ms)) };
      })),
    ));
    console.table(summary.map(({ medianMs, ...row }) => ({ ...row, medianMs: medianMs.toFixed(2) })));
    await writeFile(reportPath, JSON.stringify({
      mode, startedAt, sizes, repeats, node: process.version,
      databases: groups.flatMap(({ location, backends }) =>
        backends.map(({ name: backend, info }) => ({ location, backend, ...info }))),
      summary, samples,
    }, null, 2) + "\n", { flag: "wx" });
    console.log(`Messbericht: ${reportPath}`);
  } finally {
    const outcomes = await Promise.allSettled(cleanups.map((cleanup) => cleanup()));
    for (const outcome of outcomes) {
      if (outcome.status === "rejected") {
        console.error("Temporäre Daten konnten nicht entfernt werden:", outcome.reason);
        process.exitCode = 1;
      }
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
