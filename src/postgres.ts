import { Client, type QueryResultRow } from "pg";
import type { SeedData } from "./generator.js";
import { batches, bikeAssetTag, bikesPerBatch } from "./seed-batches.js";

type Value = string | number | boolean | null;

async function insert<Row extends QueryResultRow>(
  client: Client,
  target: string,
  rows: Value[][],
  returning = "",
) {
  const values: Value[] = [];
  const placeholders = rows.map((row) => {
    const parameters = row.map((value) => `$${values.push(value)}`);
    return `(${parameters.join(", ")})`;
  });
  return client.query<Row>(
    `INSERT INTO ${target} VALUES ${placeholders.join(", ")} ${returning}`,
    values,
  );
}

export async function saveSeed(connectionString: string, runId: string, data: SeedData) {
  const client = new Client({ connectionString });
  try {
    await client.connect();
    await insertPostgresSeed(client, runId, data);
  } finally {
    await client.end();
  }
}

export async function insertPostgresSeed(client: Client, runId: string, data: SeedData) {
  const assetTag = (bikeKey: number) => bikeAssetTag(runId, bikeKey);
  await client.query("BEGIN");
  try {
    const stations = data.stations.map((station) => ({
      ...station,
      name: `${station.name} [${runId}]`,
    }));
    const stationResult = await insert<{ station_id: number; name: string }>(
      client,
      "rental_stations (name, address, capacity)",
      stations.map(({ name, address, capacity }) => [name, address, capacity]),
      "RETURNING station_id, name",
    );
    const stationIdsByName = new Map(stationResult.rows.map((row) => [row.name, row.station_id]));
    const stationIds = new Map(stations.map(({ key, name }) => [key, stationIdsByName.get(name)!]));

    const mechanics = data.mechanics.map((mechanic) => ({
      ...mechanic,
      email: `mechanic-${mechanic.key}.${runId}@example.test`,
    }));
    const mechanicResult = await insert<{ mechanic_id: number; email: string }>(
      client,
      "mechanics (first_name, last_name, specialization, email)",
      mechanics.map(({ firstName, lastName, specialization, email }) => [
        firstName, lastName, specialization, email,
      ]),
      "RETURNING mechanic_id, email",
    );
    const mechanicIdsByEmail = new Map(mechanicResult.rows.map((row) => [row.email, row.mechanic_id]));
    const mechanicIds = new Map(mechanics.map(({ key, email }) => [key, mechanicIdsByEmail.get(email)!]));

    for (const batch of batches(data.cases, bikesPerBatch)) {
      const bikeResult = await insert<{ bike_id: number; asset_tag: string }>(
        client,
        `bikes (asset_tag, model_name, bike_type, acquired_on, available_for_rent,
                station_id, replaces_bike_id)`,
        batch.map(({ bike }) => [
          assetTag(bike.key), bike.modelName, bike.type, bike.acquiredOn,
          bike.availableForRent, stationIds.get(bike.stationKey)!, bike.replacesBikeKey,
        ]),
        "RETURNING bike_id, asset_tag",
      );
      const bikeIds = new Map(bikeResult.rows.map((row) => [row.asset_tag, row.bike_id]));
      await insert(
        client,
        "maintenance_jobs (bike_id, mechanic_id, serviced_at, service_type, notes)",
        batch.flatMap(({ jobs }) => jobs.map((job) => [
          bikeIds.get(assetTag(job.bikeKey))!, mechanicIds.get(job.mechanicKey)!,
          job.servicedAt, job.serviceType, job.notes,
        ])),
      );
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}
