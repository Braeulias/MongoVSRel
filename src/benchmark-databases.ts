import { readFile } from "node:fs/promises";
import { MongoClient, type Document } from "mongodb";
import { Client, Pool } from "pg";
import { setBikeValidation, verifyBikeValidation } from "./bike-validation.js";
import type { SeedData } from "./generator.js";
import { insertMongoSeed, type BikeDocument } from "./mongo.js";
import { insertPostgresSeed } from "./postgres.js";

export type ReadMode = "all" | "filtered" | "projected" | "sorted";

export interface BikeProjection {
  assetTag: string;
  modelName: string;
  acquiredOn: string;
}

export interface BikeDetails extends BikeProjection {
  bikeType: string;
  availableForRent: boolean;
  station: { name: string; address: string; capacity: number };
  maintenanceJobs: {
    servicedAt: Date | string;
    serviceType: string;
    notes: string;
    mechanic: { displayName: string };
  }[];
}

export interface FixtureState {
  bikes: number;
  jobs: number;
  electric: number;
  available: number;
  electricAvailable: number;
}

export interface StationSummary {
  station: string;
  bikes: number;
  jobs: number;
}

export interface CrudBenchmarkDatabase {
  name: "PostgreSQL" | "MongoDB" | "MongoDB (Referenzen)";
  info: { version: string; indexes: string[]; writeAcknowledgment: string };
  reset(): Promise<void>;
  insert(runId: string, data: SeedData): Promise<void>;
  prepareReads(): Promise<void>;
  read(mode: ReadMode): Promise<BikeProjection[] | BikeDetails[]>;
  update(filtered: boolean): Promise<number>;
  restoreAvailability(): Promise<void>;
  deleteFiltered(): Promise<number>;
  state(): Promise<FixtureState>;
}

interface SortedFindPlan {
  stages: string[];
  indexesUsed: string[];
  documentsExamined: number;
  keysExamined: number;
  returned: number;
}

export const sortedFindIndex = {
  name: "bike_type_acquired_on_asset_tag",
  keys: { bikeType: 1, acquiredOn: 1, assetTag: 1 },
} as const;

interface MongoBenchmarkDatabase extends BenchmarkDatabase {
  name: "MongoDB";
  sortedFind(): Promise<BikeProjection[]>;
  setSortedFindIndex(enabled: boolean): Promise<void>;
  explainSortedFind(): Promise<SortedFindPlan>;
  setBikeValidation(enabled: boolean): Promise<void>;
  verifyBikeValidation(): ReturnType<typeof verifyBikeValidation>;
}

export interface BenchmarkDatabase extends CrudBenchmarkDatabase {
  name: "PostgreSQL" | "MongoDB";
  readBike(assetTag: string): Promise<BikeDetails | null>;
  stationSummary(): Promise<StationSummary[]>;
}

export interface BenchmarkHooks {
  after(cleanup: () => Promise<void>): void;
}

const bikeType = "Electric";
const pgStationName = "left(s.name, -35)";
const pgProjection = `b.asset_tag AS "assetTag", b.model_name AS "modelName",
                      to_char(b.acquired_on, 'YYYY-MM-DD') AS "acquiredOn"`;

const pgDetails = (where: string) => `
  SELECT ${pgProjection}, b.bike_type AS "bikeType", b.available_for_rent AS "availableForRent",
         json_build_object('name', ${pgStationName}, 'address', s.address,
                           'capacity', s.capacity) AS station,
         json_agg(json_build_object(
           'servicedAt', to_char(j.serviced_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'serviceType', j.service_type, 'notes', j.notes, 'mechanic',
           json_build_object('displayName', concat(m.first_name, ' ', m.last_name))
         ) ORDER BY j.serviced_at) AS "maintenanceJobs"
  FROM bikes b
  JOIN rental_stations s USING (station_id)
  JOIN maintenance_jobs j USING (bike_id)
  JOIN mechanics m USING (mechanic_id)
  ${where}
  GROUP BY b.bike_id, s.station_id`;

export async function benchmarkPostgres(
  hooks: BenchmarkHooks, connectionString: string, database: string, readConnections = 0,
  useSchema = false,
): Promise<BenchmarkDatabase> {
  const admin = new Client({ connectionString, connectionTimeoutMillis: 5_000 });
  const url = new URL(connectionString);
  url.pathname = `/${database}`;
  url.searchParams.delete("dbname");
  url.searchParams.delete("database");
  const client = new Client({ connectionString: useSchema ? connectionString : url.href, connectionTimeoutMillis: 5_000 });
  const readPool = readConnections > 0
    ? new Pool({ connectionString: url.href, connectionTimeoutMillis: 5_000, max: readConnections })
    : undefined;

  let created = false;
  let connecting = false;
  hooks.after(async () => {
    if (useSchema) {
      try {
        if (created) await client.query(`DROP SCHEMA "${database}" CASCADE`);
      } finally {
        if (connecting) await client.end();
      }
      return;
    }
    try {
      try {
        try {
          await readPool?.end();
        } finally {
          if (connecting) await client.end();
        }
      } finally {
        if (created) await admin.query(`DROP DATABASE "${database}"`);
      }
    } finally {
      await admin.end();
    }
  });

  if (useSchema) {
    connecting = true;
    await client.connect();
    await client.query(`CREATE SCHEMA "${database}"`);
    created = true;
    await client.query(`SET search_path TO "${database}"`);
  } else {
    await admin.connect();
    await admin.query(`CREATE DATABASE "${database}"`);
    created = true;
    connecting = true;
    await client.connect();
  }
  await client.query(await readFile(new URL("../bicycle_rental_schema.sql", import.meta.url), "utf8"));
  await client.query("CREATE INDEX maintenance_jobs_bike_id_idx ON maintenance_jobs (bike_id)");
  await client.query("CREATE INDEX bikes_replaces_bike_id_idx ON bikes (replaces_bike_id)");

  const { rows: [settings] } = await client.query<{
    version: string; sync: string; fsync: string;
  }>(`SELECT current_setting('server_version') AS version,
             current_setting('synchronous_commit') AS sync,
             current_setting('fsync') AS fsync`);
  const { rows: indexRows } = await client.query<{ indexdef: string }>(
    "SELECT indexdef FROM pg_indexes WHERE schemaname = current_schema() ORDER BY indexname",
  );

  return {
    name: "PostgreSQL",
    info: {
      version: settings.version,
      writeAcknowledgment: `synchronous_commit=${settings.sync}, fsync=${settings.fsync}`,
      indexes: indexRows.map(({ indexdef }) => indexdef),
    },
    async reset() {
      await client.query("TRUNCATE maintenance_jobs, bikes, mechanics, rental_stations RESTART IDENTITY");
    },
    insert: (runId, data) => insertPostgresSeed(client, runId, data),
    async prepareReads() {
      await client.query("ANALYZE bikes, rental_stations, mechanics, maintenance_jobs");
    },
    async read(mode) {
      if (mode === "projected" || mode === "sorted") {
        const order = mode === "sorted" ? 'ORDER BY b.acquired_on, b.asset_tag COLLATE "C"' : "";
        const result = await client.query<BikeProjection>(
          `SELECT ${pgProjection} FROM bikes b WHERE b.bike_type = $1 ${order}`, [bikeType],
        );
        return result.rows;
      }

      const where = mode === "filtered" ? "WHERE b.bike_type = $1" : "";
      const result = await client.query<BikeDetails>(
        pgDetails(where), mode === "filtered" ? [bikeType] : [],
      );
      return result.rows;
    },
    async readBike(assetTag) {
      const { rows } = await (readPool ?? client).query<BikeDetails>(
        pgDetails("WHERE b.asset_tag = $1"), [assetTag],
      );
      return rows[0] ?? null;
    },
    async stationSummary() {
      const { rows } = await client.query<StationSummary>(
        `SELECT ${pgStationName} AS station, count(DISTINCT b.bike_id)::int AS bikes,
                count(j.job_id)::int AS jobs
         FROM rental_stations s
         JOIN bikes b USING (station_id)
         LEFT JOIN maintenance_jobs j USING (bike_id)
         GROUP BY s.station_id
         ORDER BY ${pgStationName} COLLATE "C"`,
      );
      return rows;
    },
    async update(filtered) {
      const where = filtered ? "WHERE bike_type = $1" : "";
      const result = await client.query(
        `UPDATE bikes SET available_for_rent = false ${where}`, filtered ? [bikeType] : [],
      );
      return result.rowCount ?? 0;
    },
    async restoreAvailability() {
      await client.query(`UPDATE bikes
        SET available_for_rent = (right(asset_tag, 6)::int - 1) % 10 <> 0
        WHERE available_for_rent IS DISTINCT FROM ((right(asset_tag, 6)::int - 1) % 10 <> 0)`);
    },
    async deleteFiltered() {
      const result = await client.query("DELETE FROM bikes WHERE bike_type = $1", [bikeType]);
      return result.rowCount ?? 0;
    },
    async state() {
      const { rows: [state] } = await client.query<FixtureState>(
        `SELECT count(*)::int AS bikes, (SELECT count(*)::int FROM maintenance_jobs) AS jobs,
                count(*) FILTER (WHERE bike_type = $1)::int AS electric,
                count(*) FILTER (WHERE available_for_rent)::int AS available,
                count(*) FILTER (WHERE bike_type = $1 AND available_for_rent)::int AS "electricAvailable"
         FROM bikes`, [bikeType],
      );
      return state;
    },
  };
}

export async function openBenchmarkMongo<Bike extends Document>(
  hooks: BenchmarkHooks, uri: string, database: string, readConnections = 0,
) {
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 5_000,
    ...(readConnections > 0 ? { maxPoolSize: readConnections } : {}),
  });
  const db = client.db(database, { writeConcern: { w: 1 }, readPreference: "primary" });
  let created = false;
  hooks.after(async () => {
    try {
      if (created) await db.dropDatabase();
    } finally {
      await client.close();
    }
  });

  await client.connect();
  if (await db.listCollections({}, { nameOnly: true }).hasNext()) {
    throw new Error(`Benchmark-Datenbank existiert bereits: ${database}`);
  }
  const bikes = await db.createCollection<Bike>("bikes");
  created = true;
  await bikes.createIndex({ runId: 1 });
  const { version } = await db.command({ buildInfo: 1 });
  const indexes = (await bikes.indexes()).map(({ key }) => JSON.stringify(key));
  return { db, bikes, info: { version: String(version), writeAcknowledgment: "w=1", indexes } };
}

export const restoreMongoAvailability = [{
  $set: { availableForRent: {
    $ne: [{ $mod: [{ $subtract: [{ $toInt: { $substrBytes: ["$assetTag", 33, 6] } }, 1] }, 10] }, 0],
  } },
}];

export async function benchmarkMongo(
  hooks: BenchmarkHooks, uri: string, database: string, readConnections = 0,
): Promise<MongoBenchmarkDatabase> {
  const { db, bikes, info } = await openBenchmarkMongo<BikeDocument>(hooks, uri, database, readConnections);
  const electric = { bikeType } as const;
  const projection = { _id: 0, assetTag: 1, modelName: 1, acquiredOn: 1 };
  const detailProjection = { _id: 0, runId: 0, "station.key": 0, "maintenanceJobs.mechanic.key": 0 };
  const sortedCursor = () => bikes.find<BikeProjection>(electric, { projection })
    .sort({ acquiredOn: 1, assetTag: 1 }).collation({ locale: "simple" });
  const sortedFind = () => sortedCursor().toArray();

  return {
    name: "MongoDB",
    info,
    async reset() {
      await bikes.deleteMany({});
    },
    insert: (runId, data) => insertMongoSeed(db, runId, data),
    async prepareReads() {},
    async read(mode) {
      if (mode === "sorted") return sortedFind();
      if (mode === "projected") return bikes.find<BikeProjection>(electric, { projection }).toArray();

      return bikes.find<BikeDetails>(mode === "all" ? {} : electric, {
        projection: detailProjection,
      }).toArray();
    },
    readBike: (assetTag) => bikes.findOne<BikeDetails>({ _id: assetTag }, { projection: detailProjection }),
    stationSummary: () => bikes.aggregate<StationSummary>([
      { $group: {
        _id: "$station.key",
        station: { $first: "$station.name" },
        bikes: { $sum: 1 },
        jobs: { $sum: { $size: "$maintenanceJobs" } },
      } },
      { $project: { _id: 0, station: 1, bikes: 1, jobs: 1 } },
      { $sort: { station: 1 } },
    ], { collation: { locale: "simple" } }).toArray(),
    sortedFind,
    setBikeValidation: (enabled) => setBikeValidation(db, enabled),
    verifyBikeValidation: () => verifyBikeValidation(db),
    async setSortedFindIndex(enabled) {
      if (enabled) await bikes.createIndex(sortedFindIndex.keys, { name: sortedFindIndex.name });
      else await bikes.dropIndex(sortedFindIndex.name);
    },
    async explainSortedFind() {
      const { queryPlanner, executionStats } = await sortedCursor().explain("executionStats");
      const stages = new Set<string>();
      const indexesUsed = new Set<string>();
      function collect(node: unknown) {
        if (!node || typeof node !== "object") return;
        const plan = node as Record<string, unknown>;
        if (typeof plan.stage === "string") stages.add(plan.stage);
        if (typeof plan.indexName === "string") indexesUsed.add(plan.indexName);
        for (const child of Object.values(plan)) collect(child);
      }
      collect(queryPlanner.winningPlan);
      return {
        stages: [...stages], indexesUsed: [...indexesUsed],
        documentsExamined: executionStats.totalDocsExamined,
        keysExamined: executionStats.totalKeysExamined,
        returned: executionStats.nReturned,
      };
    },
    async update(filtered) {
      const result = await bikes.updateMany(filtered ? electric : {}, { $set: { availableForRent: false } });
      return result.matchedCount;
    },
    async restoreAvailability() {
      await bikes.updateMany({}, restoreMongoAvailability);
    },
    async deleteFiltered() {
      return (await bikes.deleteMany(electric)).deletedCount;
    },
    async state() {
      const isElectric = { $eq: ["$bikeType", bikeType] };
      const [state] = await bikes.aggregate<FixtureState>([
        { $group: {
          _id: null,
          bikes: { $sum: 1 },
          jobs: { $sum: { $size: "$maintenanceJobs" } },
          electric: { $sum: { $cond: [isElectric, 1, 0] } },
          available: { $sum: { $cond: ["$availableForRent", 1, 0] } },
          electricAvailable: { $sum: { $cond: [{ $and: [isElectric, "$availableForRent"] }, 1, 0] } },
        } },
        { $unset: "_id" },
      ]).toArray();
      return state ?? { bikes: 0, jobs: 0, electric: 0, available: 0, electricAvailable: 0 };
    },
  };
}
