import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoServerError, type Db, type Document } from "mongodb";
import { generateSeed } from "./generator.js";
import { generateBikeDocuments } from "./mongo.js";
import { bikeAssetTag } from "./seed-batches.js";

const assetTag = { bsonType: "string", pattern: "^[0-9a-f]{32}-[0-9]{6}$" };
const positiveInt = { bsonType: "int", minimum: 1 };
const text = { bsonType: "string", minLength: 1 };

const bikeSchema = {
  bsonType: "object",
  required: ["_id", "runId", "assetTag", "modelName", "bikeType", "acquiredOn",
    "availableForRent", "station", "maintenanceJobs"],
  additionalProperties: false,
  properties: {
    _id: assetTag,
    runId: { bsonType: "string", pattern: "^[0-9a-f]{32}$" },
    assetTag,
    modelName: text,
    bikeType: { enum: ["City", "Trekking", "Mountain", "Electric"] },
    acquiredOn: { bsonType: "string", pattern: "^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$" },
    availableForRent: { bsonType: "bool" },
    station: {
      bsonType: "object",
      required: ["key", "name", "address", "capacity"],
      additionalProperties: false,
      properties: { key: positiveInt, name: text, address: text, capacity: positiveInt },
    },
    maintenanceJobs: {
      bsonType: "array",
      minItems: 3,
      maxItems: 3,
      items: {
        bsonType: "object",
        required: ["servicedAt", "serviceType", "notes", "mechanic"],
        additionalProperties: false,
        properties: {
          servicedAt: { bsonType: "date" },
          serviceType: text,
          notes: text,
          mechanic: {
            bsonType: "object",
            required: ["key", "displayName"],
            additionalProperties: false,
            properties: { key: positiveInt, displayName: text },
          },
        },
      },
    },
  },
};

export async function setBikeValidation(db: Db, enabled: boolean) {
  await db.command({
    collMod: "bikes",
    validator: { $jsonSchema: bikeSchema },
    validationLevel: enabled ? "strict" : "off",
    validationAction: "error",
  });
}

export async function verifyBikeValidation(db: Db) {
  const bikes = db.collection<{ _id: string } & Document>("bikes");
  const runId = randomUUID().replaceAll("-", "");
  const first = generateBikeDocuments(runId, generateSeed(10)).next();
  assert.ok(!first.done);
  const sample = first.value;
  const validationError = (error: unknown) => error instanceof MongoServerError && error.code === 121;
  const valid = await bikes.insertOne(sample);
  assert.ok(valid.acknowledged);
  assert.equal(valid.insertedId, sample._id);
  assert.deepEqual(await bikes.findOne({ _id: sample._id }), sample);

  const { station, ...withoutStation } = sample;
  const [firstJob, ...remainingJobs] = sample.maintenanceJobs;
  const variants = [
    { name: "Station fehlt", document: withoutStation },
    { name: "Stationskapazität ist 0", document: { ...sample, station: { ...station, capacity: 0 } } },
    { name: "Servicezeitpunkt ist ein String", document: { ...sample, maintenanceJobs: [
      { ...firstJob, servicedAt: firstJob.servicedAt.toISOString() }, ...remainingJobs,
    ] } },
    { name: "Nur zwei Wartungen", document: { ...sample, maintenanceJobs: remainingJobs } },
    { name: "Ungültiger Fahrradtyp", document: { ...sample, bikeType: "Racing" } },
    { name: "Anschaffungsdatum hat falsches Format", document: { ...sample, acquiredOn: "01.01.2023" } },
  ];

  const rejected = [];
  for (const [index, { name, document }] of variants.entries()) {
    const tag = bikeAssetTag(runId, index + 2);
    await assert.rejects(bikes.insertOne({ ...document, _id: tag, assetTag: tag }), validationError, name);
    assert.equal(await bikes.findOne({ _id: tag }), null, name);
    rejected.push({ name, operation: "insert", code: 121 });
  }
  await assert.rejects(
    bikes.updateOne({ _id: sample._id }, { $set: { availableForRent: "yes" } }), validationError,
  );
  assert.deepEqual(await bikes.findOne({ _id: sample._id }), sample);
  rejected.push({ name: "Verfügbarkeit ist ein String", operation: "update", code: 121 });

  await setBikeValidation(db, false);
  const controlTag = bikeAssetTag(runId, 2);
  const control = await bikes.insertOne({ ...withoutStation, _id: controlTag, assetTag: controlTag });
  assert.ok(control.acknowledged);
  assert.equal(control.insertedId, controlTag);
  assert.equal(await bikes.countDocuments({ _id: controlTag, station: { $exists: false } }), 1);
  await bikes.deleteMany({ runId });
  assert.equal(await bikes.countDocuments({ runId }), 0);

  return { validInsertAccepted: true, rejected, invalidInsertAcceptedWithValidationOff: true };
}
