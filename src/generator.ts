export const MIN_BIKES = 10;
export const MAX_BIKES = 100_000;

const stationTemplates = [
  { name: "Hauptbahnhof", address: "Am Hauptbahnhof 1, 1100 Wien" },
  { name: "Praterstern", address: "Praterstern 1, 1020 Wien" },
  { name: "Westbahnhof", address: "Europaplatz 2, 1150 Wien" },
  { name: "Karlsplatz", address: "Karlsplatz 1, 1010 Wien" },
];

const mechanicTemplates = [
  { firstName: "Anna", lastName: "Berger", specialization: "Bremsen" },
  { firstName: "David", lastName: "Huber", specialization: "Antrieb" },
  { firstName: "Mira", lastName: "Wagner", specialization: "Laufräder" },
  { firstName: "Lukas", lastName: "Steiner", specialization: "Elektronik" },
  { firstName: "Sara", lastName: "Koller", specialization: "Inspektion" },
];

const bikeTemplates = [
  { type: "City", modelName: "Stadtrad Komfort" },
  { type: "Trekking", modelName: "Tourenrad Alpin" },
  { type: "Mountain", modelName: "Trailrad 29" },
  { type: "Electric", modelName: "E-Bike Donau" },
] as const;

const serviceTemplates = [
  { serviceType: "Erstinspektion", notes: "Schrauben und Reifendruck geprüft." },
  { serviceType: "Antriebspflege", notes: "Kette gereinigt und Schaltung eingestellt." },
  { serviceType: "Bremsenprüfung", notes: "Bremsbeläge und Bremswirkung geprüft." },
] as const;

const dayMs = 86_400_000;
const firstAcquisition = Date.UTC(2023, 0, 1);

export function isBikeCount(count: number): boolean {
  return Number.isInteger(count) && count >= MIN_BIKES && count <= MAX_BIKES;
}

function* generateCases(count: number) {
  for (let index = 0; index < count; index++) {
    const bikeKey = index + 1;
    const acquiredAt = firstAcquisition + (index % 365) * dayMs;
    yield {
      bike: {
        key: bikeKey,
        stationKey: index % stationTemplates.length + 1,
        ...bikeTemplates[(index + Math.floor(index / stationTemplates.length)) % bikeTemplates.length],
        acquiredOn: new Date(acquiredAt).toISOString().slice(0, 10),
        availableForRent: index % 10 !== 0,
        replacesBikeKey: null,
      },
      jobs: serviceTemplates.map((service, serviceIndex) => ({
        key: index * serviceTemplates.length + serviceIndex + 1,
        bikeKey,
        mechanicKey: (index + serviceIndex) % mechanicTemplates.length + 1,
        servicedAt: new Date(acquiredAt + (30 + serviceIndex * 60) * dayMs).toISOString(),
        ...service,
      })),
    };
  }
}

export function generateSeed(count: number) {
  if (!isBikeCount(count)) {
    throw new RangeError(`Die Fahrradanzahl muss ganzzahlig zwischen ${MIN_BIKES} und ${MAX_BIKES} liegen.`);
  }

  return {
    stations: stationTemplates.map((station, index) => ({
      key: index + 1,
      ...station,
      capacity: Math.ceil(count / stationTemplates.length),
    })),
    mechanics: mechanicTemplates.map((mechanic, index) => ({
      key: index + 1,
      ...mechanic,
    })),
    cases: generateCases(count),
  };
}

export type SeedData = ReturnType<typeof generateSeed>;
