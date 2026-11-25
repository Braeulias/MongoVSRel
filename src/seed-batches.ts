export const bikesPerBatch = 1_000;

export function bikeAssetTag(runId: string, bikeKey: number): string {
  return `${runId}-${String(bikeKey).padStart(6, "0")}`;
}

export function* batches<T>(items: Iterable<T>, size: number) {
  let batch: T[] = [];
  for (const item of items) {
    batch.push(item);
    if (batch.length === size) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length > 0) {
    yield batch;
  }
}
