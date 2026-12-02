# Fahrradverleih

## Start

Voraussetzungen sind Node.js mit npm (getestet mit Node.js 24) und [Docker Compose](https://docs.docker.com/compose/install/).

Lege im Projektordner eine `.env` an. Wenn die Datei bereits besteht, verwende das vorhandene Passwort.

```dotenv
POSTGRES_PASSWORD=DEIN_PASSWORT
```

```bash
npm ci
docker compose up -d --wait postgres mongo
docker compose ps
```

PostgreSQL lädt beim ersten Start das Schema automatisch. Die Daten bleiben in Docker-Volumes gespeichert. `docker compose stop` hält die Dienste an.

Setze die Verbindungen im selben Terminal. Ersetze `DEIN_PASSWORT` durch den Wert aus `.env`.

```bash
export DATABASE_URL='postgresql://bicycle_seed:DEIN_PASSWORT@127.0.0.1:5433/bicycle_rental'
export MONGODB_URI='mongodb://127.0.0.1:27017/bicycle_rental'
```

## Fahrradlab im Browser

```bash
npm run lab
```

Öffne [http://127.0.0.1:8080](http://127.0.0.1:8080). **Fahrräder** ist die manuelle CRUD-Demo am MongoDB-Bestand. Dort siehst du auch die eingebettete Station und die Wartungen eines Fahrrads. Für einen Beispielbestand führe den [MongoDB-Seed](#testdaten-erzeugen-und-prüfen) aus.

Unter **Benchmarks** wählst du einen vollständigen Lauf oder **Alle verfügbaren Benchmarks**. Die Standardgrößen und Wiederholungen entsprechen den Terminalbefehlen. k6 muss im `PATH` liegen, für Cloud müssen beide Cloud-URLs gesetzt sein. Der Sammellauf startet die Varianten nacheinander und zeigt die Werte pro Größe und Operation nebeneinander an. Der JSON-Download enthält die vollständigen Berichte.

## Schritt 3 – CRUD-Laufzeiten vergleichen

| Befehl | Was gemessen wird | Standardbericht |
| --- | --- | --- |
| `npm run benchmark` | PostgreSQL und eingebettetes MongoDB-Modell mit Node.js | `benchmark-results.json` |
| `npm run benchmark:k6` | Dieselben CRUD-Operationen mit k6 | `k6-results.json` |
| `BENCH_MODE=read npm run benchmark:k6` | Fahrraddetails unter paralleler Last | `k6-results-postgres.json`, `k6-results-mongo.json` |
| `npm run benchmark:index` | Sortierte MongoDB-Abfrage mit und ohne Zusatzindex | `benchmark-index-results.json` |
| `npm run benchmark:aggregation` | Fahrräder und Wartungen je Station in PostgreSQL und MongoDB | `benchmark-aggregation-results.json` |
| `npm run benchmark:validation` | MongoDB-Writes mit und ohne JSON Schema. Prüft auch abgewiesene Writes. | `benchmark-validation-results.json` |
| `npm run benchmark:referencing` | Alle CRUD-Operationen mit PostgreSQL sowie eingebettetem und referenziertem MongoDB-Modell | `benchmark-referencing-results.json` |
| `npm run benchmark:cloud` | Dieselben CRUD-Operationen auf lokalen und Cloud-Datenbanken | `benchmark-cloud-results.json` |

Die CRUD-Suite misst Write, vier Finds (ohne Filter, mit Filter, mit Filter und Projektion, mit Filter, Projektion und Sortierung), Updates mit und ohne Filter sowie einen gefilterten Delete. Standardmäßig laufen **100, 1.000 und 100.000 Fahrräder mit drei Wiederholungen**. Die Benchmarks erzeugen ihre Daten selbst in temporären Datenbanken. Einrichtung, Zurücksetzen und Ergebnisprüfung liegen außerhalb der Messzeit.

Kurzer Test mit 10 Fahrrädern und einer Wiederholung:

```bash
BENCH_SIZES=10 BENCH_REPEATS=1 BENCH_REPORT=/tmp/fahrradlab-smoke.json npm run benchmark
```

Für die k6-Befehle installiere [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) und prüfe es mit `k6 version`. Eine lokale Binärdatei in `node_modules/.bin/k6` kannst du mit `npm exec --no -- k6 version` prüfen. Der parallele Lesemodus verwendet standardmäßig **20 virtuelle Nutzer, 20 Sekunden pro Backend und 1.000 Fahrräder**. Das lässt sich mit `BENCH_LOAD_VUS`, `BENCH_LOAD_DURATION` und `BENCH_LOAD_SIZE` ändern.

Die Berichtsnamen lassen sich über `BENCH_REPORT` (Node.js), `BENCH_K6_REPORT` (k6-Basisname ohne Endung), `BENCH_BONUS_REPORT` (Index, Aggregation, Validierung) und `BENCH_EXTENSION_REPORT` (Referenzen, Cloud) ändern. Bonus-Läufe bekommen bei vorhandenen Standardberichten einen neuen Dateinamen mit Zeitstempel.

Gespeicherte Messungen: [CRUD](benchmarks/step-3.md), [Index](benchmarks/bonus-index.json), [Aggregation](benchmarks/bonus-aggregation.json), [Validierung](benchmarks/bonus-validation.json), [Referenzen](benchmarks/bonus-referencing.json).

### Cloud-Verbindungen

Für den Cloud-Vergleich brauchst du zusätzlich erreichbare Cloud-Instanzen. Der PostgreSQL-Benutzer braucht eine direkte Verbindung und Rechte für ein temporäres Schema. Der MongoDB-Benutzer braucht Rechte für eine temporäre Datenbank. Bei Atlas muss deine IP in der [Netzwerk-Zugriffsliste](https://www.mongodb.com/docs/atlas/connect-to-database-deployment/) stehen.

```bash
export CLOUD_DATABASE_URL='POSTGRESQL_CLOUD_URI'
export CLOUD_MONGODB_URI='MONGODB_CLOUD_URI'
npm run benchmark:cloud
```

Ersetze beide Platzhalter durch die Verbindungs-URLs deiner Anbieter. Der Cloud-Ablauf wurde mit einem zweiten lokalen Serverpaar geprüft. Für Cloud-Messwerte muss der Befehl gegen die tatsächlichen Cloud-Instanzen laufen.

## Testdaten erzeugen und prüfen

```bash
npm run seed -- 10                  # PostgreSQL
npm run seed -- 10 --backend mongo  # MongoDB
```

Der Seed ergänzt pro Lauf 10 bis 100.000 Fahrräder mit je drei Wartungen. Ersetze in den folgenden Befehlen `LAUF_ID` durch die Kennung aus der Ausgabe des jeweiligen 10er-Laufs.

```bash
docker compose exec -T postgres psql -U bicycle_seed -d bicycle_rental \
  -v ON_ERROR_STOP=1 -v run_id=LAUF_ID < verify_seed.sql
docker compose exec -T -e SEED_RUN_ID=LAUF_ID mongo \
  mongosh --quiet bicycle_rental --eval "$(cat verify_mongo.js)"
```

PostgreSQL speichert Stationen, Mechaniker, Fahrräder und Wartungen in vier Tabellen. In MongoDB enthält ein Fahrraddokument die Station und alle drei Wartungen samt Mechanikern.

<details>
<summary>Vollständiges MongoDB-Beispieldokument</summary>

```json
{
  "_id": "0123456789abcdef0123456789abcdef-000001",
  "runId": "0123456789abcdef0123456789abcdef",
  "assetTag": "0123456789abcdef0123456789abcdef-000001",
  "modelName": "Stadtrad Komfort",
  "bikeType": "City",
  "acquiredOn": "2023-01-01",
  "availableForRent": false,
  "station": { "key": 1, "name": "Hauptbahnhof", "address": "Am Hauptbahnhof 1, 1100 Wien", "capacity": 3 },
  "maintenanceJobs": [
    { "servicedAt": { "$date": "2023-01-31T00:00:00.000Z" }, "serviceType": "Erstinspektion", "notes": "Schrauben und Reifendruck geprüft.", "mechanic": { "key": 1, "displayName": "Anna Berger" } },
    { "servicedAt": { "$date": "2023-04-01T00:00:00.000Z" }, "serviceType": "Antriebspflege", "notes": "Kette gereinigt und Schaltung eingestellt.", "mechanic": { "key": 2, "displayName": "David Huber" } },
    { "servicedAt": { "$date": "2023-05-31T00:00:00.000Z" }, "serviceType": "Bremsenprüfung", "notes": "Bremsbeläge und Bremswirkung geprüft.", "mechanic": { "key": 3, "displayName": "Mira Wagner" } }
  ]
}
```

</details>
