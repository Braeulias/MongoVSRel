import type { Document } from "mongodb";
import {
  openBenchmarkMongo, restoreMongoAvailability,
  type BenchmarkHooks, type BikeDetails, type BikeProjection, type CrudBenchmarkDatabase, type FixtureState,
} from "./benchmark-databases.js";
import { batches, bikeAssetTag, bikesPerBatch } from "./seed-batches.js";

type ReferencedBike = BikeProjection & {
  _id: string;
  runId: string;
  bikeType: string;
  availableForRent: boolean;
  stationId: string;
};

interface ReferencedJob {
  _id: string;
  bikeId: string;
  mechanicId: string;
  servicedAt: Date;
  serviceType: string;
  notes: string;
}

export async function benchmarkMongoReferences(hooks: BenchmarkHooks, uri: string, database: string): Promise<CrudBenchmarkDatabase> {
  const { db, bikes, info } = await openBenchmarkMongo<ReferencedBike>(hooks, uri, database);
  const stations = await db.createCollection<{ _id: string; name: string; address: string; capacity: number }>("stations");
  const mechanics = await db.createCollection<{ _id: string; displayName: string }>("mechanics");
  const jobs = await db.createCollection<ReferencedJob>("maintenanceJobs");
  await jobs.createIndex({ bikeId: 1 });
  const electric = { bikeType: "Electric" };
  const projection = { _id: 0, assetTag: 1, modelName: 1, acquiredOn: 1 };

  return {
    name: "MongoDB (Referenzen)",
    info: { ...info, indexes: [
      ...info.indexes.map((key) => `bikes ${key}`),
      ...["stations", "mechanics", "maintenanceJobs"].map((collection) => `${collection} {"_id":1}`),
      'maintenanceJobs {"bikeId":1}',
    ] },
    async reset() {
      for (const collection of [jobs, bikes, stations, mechanics]) await collection.deleteMany({});
    },
    async insert(runId, data) {
      const key = (id: number) => bikeAssetTag(runId, id);
      await stations.insertMany(data.stations.map(({ key: id, ...station }) => ({ _id: key(id), ...station })));
      await mechanics.insertMany(data.mechanics.map(({ key: id, firstName, lastName }) => ({
        _id: key(id), displayName: `${firstName} ${lastName}`,
      })));
      for (const batch of batches(data.cases, bikesPerBatch)) {
        await bikes.insertMany(batch.map(({ bike }) => ({
          _id: key(bike.key), runId, assetTag: key(bike.key), modelName: bike.modelName,
          bikeType: bike.type, acquiredOn: bike.acquiredOn,
          availableForRent: bike.availableForRent, stationId: key(bike.stationKey),
        })));
        await jobs.insertMany(batch.flatMap(({ jobs: maintenance }) => maintenance.map((job) => ({
          _id: key(job.key), bikeId: key(job.bikeKey), mechanicId: key(job.mechanicKey),
          servicedAt: new Date(job.servicedAt), serviceType: job.serviceType, notes: job.notes,
        }))));
      }
    },
    async prepareReads() {},
    async read(mode) {
      if (mode === "projected" || mode === "sorted") {
        const cursor = bikes.find<BikeProjection>(electric, { projection });
        if (mode === "sorted") cursor.sort({ acquiredOn: 1, assetTag: 1 }).collation({ locale: "simple" });
        return cursor.toArray();
      }
      const pipeline: Document[] = mode === "filtered" ? [{ $match: electric }] : [];
      pipeline.push(
        { $lookup: { from: "stations", localField: "stationId", foreignField: "_id", as: "station" } },
        { $unwind: "$station" },
        { $lookup: {
          from: "maintenanceJobs", localField: "_id", foreignField: "bikeId", as: "maintenanceJobs",
          pipeline: [
            { $sort: { servicedAt: 1 } },
            { $lookup: { from: "mechanics", localField: "mechanicId", foreignField: "_id", as: "mechanic" } },
            { $unwind: "$mechanic" },
            { $project: { _id: 0, servicedAt: 1, serviceType: 1, notes: 1, "mechanic.displayName": 1 } },
          ],
        } },
        { $project: { ...projection, bikeType: 1, availableForRent: 1,
          "station.name": 1, "station.address": 1, "station.capacity": 1, maintenanceJobs: 1 } },
      );
      return bikes.aggregate<BikeDetails>(pipeline).toArray();
    },
    async update(filtered) {
      return (await bikes.updateMany(filtered ? electric : {}, { $set: { availableForRent: false } })).matchedCount;
    },
    async restoreAvailability() {
      await bikes.updateMany({}, restoreMongoAvailability);
    },
    async deleteFiltered() {
      const ids = await bikes.find<{ _id: string }>(electric, { projection: { _id: 1 } }).toArray();
      let deleted = 0;
      for (const batch of batches(ids, bikesPerBatch)) {
        const filter = { $in: batch.map(({ _id }) => _id) };
        await jobs.deleteMany({ bikeId: filter });
        deleted += (await bikes.deleteMany({ _id: filter })).deletedCount;
      }
      return deleted;
    },
    async state() {
      const isElectric = { $eq: ["$bikeType", "Electric"] };
      const [[counts], jobCount] = await Promise.all([
        bikes.aggregate<Omit<FixtureState, "jobs">>([
          { $group: {
            _id: null, bikes: { $sum: 1 }, electric: { $sum: { $cond: [isElectric, 1, 0] } },
            available: { $sum: { $cond: ["$availableForRent", 1, 0] } },
            electricAvailable: { $sum: { $cond: [{ $and: [isElectric, "$availableForRent"] }, 1, 0] } },
          } },
          { $unset: "_id" },
        ]).toArray(),
        jobs.countDocuments({}),
      ]);
      return { ...(counts ?? { bikes: 0, electric: 0, available: 0, electricAvailable: 0 }), jobs: jobCount };
    },
  };
}
