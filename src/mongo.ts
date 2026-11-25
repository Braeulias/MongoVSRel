import { MongoClient, type Db } from "mongodb";
import type { SeedData } from "./generator.js";
import { batches, bikeAssetTag, bikesPerBatch } from "./seed-batches.js";

export function* generateBikeDocuments(runId: string, data: SeedData) {
  const stations = new Map(data.stations.map((station) => [station.key, station]));
  const mechanics = new Map(data.mechanics.map(({ key, firstName, lastName }) => [
    key, { key, displayName: `${firstName} ${lastName}` },
  ]));

  for (const { bike, jobs } of data.cases) {
    const station = stations.get(bike.stationKey);
    if (!station) {
      throw new Error(`Station ${bike.stationKey} für Fahrrad ${bike.key} fehlt.`);
    }

    const assetTag = bikeAssetTag(runId, bike.key);
    yield {
      _id: assetTag,
      runId,
      assetTag,
      modelName: bike.modelName,
      bikeType: bike.type,
      acquiredOn: bike.acquiredOn,
      availableForRent: bike.availableForRent,
      station,
      maintenanceJobs: jobs.map(({ mechanicKey, servicedAt, serviceType, notes }) => {
        const mechanic = mechanics.get(mechanicKey);
        if (!mechanic) {
          throw new Error(`Mechaniker ${mechanicKey} für Fahrrad ${bike.key} fehlt.`);
        }
        return { servicedAt: new Date(servicedAt), serviceType, notes, mechanic };
      }),
    };
  }
}

export type BikeDocument = ReturnType<typeof generateBikeDocuments> extends Generator<infer Document>
  ? Document
  : never;

export async function saveMongoSeed(uri: string, runId: string, data: SeedData) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5_000 });
  try {
    await client.connect();
    const db = client.db();
    await db.collection("bikes").createIndex({ runId: 1 });
    await insertMongoSeed(db, runId, data);
  } finally {
    await client.close();
  }
}

export async function insertMongoSeed(db: Db, runId: string, data: SeedData) {
  const bikes = db.collection<BikeDocument>("bikes");
  for (const batch of batches(generateBikeDocuments(runId, data), bikesPerBatch)) {
    await bikes.insertMany(batch, { ordered: true, writeConcern: { w: 1 } });
  }
}
