import { check } from "k6";
import execution from "k6/execution";
import http from "k6/http";
import { Counter, Trend } from "k6/metrics";

const mode = __ENV.BIKE_BENCH_MODE;
const baseUrl = __ENV.BIKE_BENCH_URL;
const sizes = __ENV.BIKE_BENCH_SIZES.split(",").map(Number);
const repeats = Number(__ENV.BIKE_BENCH_REPEATS);
const operations = __ENV.BIKE_BENCH_OPERATIONS.split(",");
const backend = __ENV.BIKE_BENCH_BACKEND;
const loadSize = Number(__ENV.BIKE_BENCH_LOAD_SIZE);
const vus = Number(__ENV.BIKE_BENCH_VUS);
const duration = __ENV.BIKE_BENCH_DURATION;
const metricKeys = sizes.flatMap((size) => operations.flatMap((operation) =>
  ["postgres", "mongo"].map((database) => ({
    size, operation, database,
    name: `db_${database}_${size}_${operation.replace(/-/g, "_")}_ms`,
  })),
));
const trends = Object.fromEntries(metricKeys.map(({ name }) => [name, new Trend(name, true)]));
const completedPairs = new Counter("completed_crud_pairs");
const dbDetailTime = new Trend("db_detail_ms", true);

export const options = {
  systemTags: ["status", "method", "name", "check", "error", "error_code", "scenario", "expected_response"],
  summaryTrendStats: ["min", "med", "p(95)", "max", "count"],
  scenarios: mode === "crud" ? {
    crud: { executor: "shared-iterations", vus: 1, iterations: repeats, maxDuration: "45m" },
  } : {
    read: { executor: "constant-vus", vus, duration },
  },
  thresholds: {
    checks: ["rate==1"],
    http_req_failed: ["rate==0"],
    ...(mode === "crud"
      ? { completed_crud_pairs: [`count==${sizes.length * repeats}`] }
      : { http_reqs: ["count>0"] }),
  },
};

export default function () {
  if (mode === "crud") {
    const repetition = execution.scenario.iterationInTest + 1;
    for (const size of sizes) {
      const response = http.post(`${baseUrl}/crud/${size}/${repetition}`, null, {
        timeout: "15m", tags: { name: "CRUD-Matrix", size: String(size) },
      });
      if (!check(response, { "CRUD-Paar erfolgreich": (r) => r.status === 200 })) {
        execution.test.abort(`CRUD fehlgeschlagen: ${size}, Wiederholung ${repetition}, HTTP ${response.status}.`);
      }
      const samples = response.json();
      const expected = metricKeys.filter((key) => key.size === size);
      const verified = check(samples, {
        "Beide Backends und alle acht Laufzeiten vorhanden": (rows) =>
          Array.isArray(rows) && rows.length === expected.length &&
          expected.every((key) => rows.some((row) =>
            row.backend === (key.database === "postgres" ? "PostgreSQL" : "MongoDB") &&
            row.operation === key.operation && row.bikes === size && row.repetition === repetition &&
            Number.isFinite(row.ms) && row.ms >= 0 && Number.isInteger(row.records))),
      });
      if (!verified) execution.test.abort("Unvollständige CRUD-Messwerte.");
      for (const row of samples) {
        const database = row.backend === "PostgreSQL" ? "postgres" : "mongo";
        trends[`db_${database}_${size}_${row.operation.replace(/-/g, "_")}_ms`].add(row.ms);
      }
      completedPairs.add(1);
    }
    return;
  }

  const key = (execution.vu.idInTest - 1 + execution.vu.iterationInScenario * vus) % loadSize + 1;
  const response = http.get(`${baseUrl}/bike/${backend}/${key}`, { tags: { name: "Fahrraddetail", backend } });
  const result = response.status === 200 ? response.json() : null;
  if (check(result, {
    "Fahrraddetail mit drei unterschiedlichen Mechanikern": (value) =>
      value?.bike?.assetTag?.endsWith(`-${String(key).padStart(6, "0")}`) &&
      typeof value.bike.station?.name === "string" &&
      value.bike.maintenanceJobs?.length === 3 &&
      value.bike.maintenanceJobs.every((job) => typeof job.mechanic?.displayName === "string") &&
      new Set(value.bike.maintenanceJobs.map((job) => job.mechanic?.displayName)).size === 3 &&
      Number.isFinite(value.ms) && value.ms >= 0,
  })) {
    dbDetailTime.add(result.ms);
  }
}

export function handleSummary(data) {
  // The machine-readable summary exposes Go objects to JavaScript. Make their numbers plain values.
  if (!data.metrics) data = JSON.parse(JSON.stringify(data));
  const metrics = data.metrics ?? Object.fromEntries((data.results?.metrics ?? []).map((metric) => [metric.name, metric]));
  const values = (name) => metrics[name]?.values;
  const p95 = (metric) => metric?.["p(95)"] ?? metric?.p95;
  const format = (number) => Number.isFinite(number) ? number.toFixed(2) : "—";
  const lines = [];
  if (mode === "crud") {
    lines.push("Fahrräder | Operation | PostgreSQL med / p95 (ms) | MongoDB med / p95 (ms)");
    for (const size of sizes) {
      for (const operation of operations) {
        const suffix = `${size}_${operation.replace(/-/g, "_")}_ms`;
        const pg = values(`db_postgres_${suffix}`);
        const mongo = values(`db_mongo_${suffix}`);
        lines.push(`${size} | ${operation} | ${format(pg?.med)} / ${format(p95(pg))} | ${format(mongo?.med)} / ${format(p95(mongo))}`);
      }
    }
  } else {
    const requests = values("http_reqs")?.count ?? 0;
    const requestRate = values("http_reqs")?.rate ?? requests / data.config?.duration;
    lines.push(`${backend} · ${vus} VUs · ${duration} · ${loadSize} Fahrräder`,
      `HTTP-Anfragen: ${requests} (${format(requestRate)}/s)`,
      `HTTP p95: ${format(p95(values("http_req_duration")))} ms`,
      `DB p95: ${format(p95(values("db_detail_ms")))} ms`);
  }
  const checks = values("checks") ?? (data.results?.checks?.results ?? []).reduce(
    (totals, { passes, fails }) => ({ passes: totals.passes + passes, fails: totals.fails + fails }),
    { passes: 0, fails: 0 },
  );
  lines.push(`Checks: ${checks.passes} bestanden, ${checks.fails} fehlgeschlagen`,
    `Messbericht: ${__ENV.BIKE_BENCH_REPORT}`);

  return {
    stdout: `\n${lines.join("\n")}\n`,
    [__ENV.BIKE_BENCH_REPORT]: JSON.stringify({
      mode,
      configuration: mode === "crud" ? { sizes, repeats } : { backend, loadSize, vus, duration },
      environment: JSON.parse(__ENV.BIKE_BENCH_METADATA),
      results: data,
    }, null, 2) + "\n",
  };
}
