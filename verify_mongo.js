const runId = process.env.SEED_RUN_ID;
if (!/^[0-9a-f]{32}$/.test(runId ?? "")) {
  throw new Error("Setze SEED_RUN_ID auf die ausgegebene Lauf-ID.");
}

const documents = db.bikes.find({ runId }).sort({ _id: 1 }).limit(11).toArray();
if (documents.length !== 10) {
  throw new Error(`Erwartet: 10 Fahrräder für ${runId}. Gefunden: ${db.bikes.countDocuments({ runId })}.`);
}

for (const bike of documents) {
  const station = bike.station;
  if (!Number.isInteger(station?.key) || typeof station.name !== "string" ||
      typeof station.address !== "string" || !Number.isInteger(station.capacity)) {
    throw new Error(`Station fehlt oder ist unvollständig: ${bike._id}`);
  }

  const jobs = bike.maintenanceJobs;
  if (!Array.isArray(jobs) || jobs.length !== 3 ||
      jobs.some((job) => !(job.servicedAt instanceof Date) ||
        !Number.isInteger(job.mechanic?.key) || typeof job.mechanic.displayName !== "string") ||
      new Set(jobs.map((job) => job.mechanic.key)).size !== 3) {
    throw new Error(`Ungültige Wartungen oder Mechaniker: ${bike._id}`);
  }
}

print(`Lauf ${runId}: 10 Fahrräder mit eingebetteter Station und je drei Wartungen bei drei verschiedenen Mechanikern.`);
print(EJSON.stringify(documents[0], null, 2));
