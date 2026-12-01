# Fahrradverleih – PostgreSQL und MongoDB vergleichen

Das Projekt speichert dieselben Fahrraddaten in PostgreSQL und MongoDB, vergleicht CRUD-Laufzeiten und bietet ein lokales Fahrradlab für die Arbeit im Browser.

- [Einrichtung und Docker-Start](#schnellstart--datenbanken-und-benchmark)
- [Alle Benchmark-Varianten und ihre Berichte](#alle-benchmark-varianten)
- [Fahrraddaten erzeugen und prüfen](#fahrraddaten-erzeugen-und-prüfen)
- [CRUD-Messmethode und k6](#schritt-3--crud-laufzeiten-vergleichen)
- [Bonus-Benchmarks einschließlich Cloud](#bonus-benchmarks)
- [Fahrradlab im Browser](#fahrradlab-im-browser)
- [Einstellungen und Fehlerbehebung](#einstellungen-und-fehlerbehebung)

## Schnellstart – Datenbanken und Benchmark

### 1. Einmalig vorbereiten

Installiere Node.js und npm sowie Docker mit dem Compose-Plugin. Die Live-Tests wurden mit Node.js 24 durchgeführt. Für die beiden k6-Varianten brauchst du zusätzlich den k6-Befehl. [Node.js herunterladen](https://nodejs.org/en/download) · [Docker Compose installieren](https://docs.docker.com/compose/install/)

Prüfe im Terminal, ob Node.js, npm, Docker und Compose verfügbar sind.

```bash
node --version
npm --version
docker version
docker compose version
```

Führe alle Befehle im Projektordner aus. Falls die Datei `.env` noch fehlt, lege sie dort an und ersetze `DEIN_PASSWORT` durch ein eigenes Passwort aus Buchstaben und Zahlen. Git ignoriert die Datei. Wenn `.env` bereits ein Passwort enthält, verwende dieses weiter.

```dotenv
POSTGRES_PASSWORD=DEIN_PASSWORT
```

```bash
npm ci
```

### 2. PostgreSQL und MongoDB starten

```bash
docker compose up -d --wait postgres mongo
docker compose ps postgres mongo
```

Beide Dienste sollten als `healthy` angezeigt werden. Die [Compose-Datei](compose.yaml) startet PostgreSQL 17 und MongoDB 8.0. Beim ersten Start lädt PostgreSQL `bicycle_rental_schema.sql` automatisch in ein neues Datenvolume. MongoDB legt die Datenbank beim ersten Schreibzugriff an. Die Benchmarks erzeugen ihre Testdaten selbst.

| Dienst | Adresse vom Host | Datenbank | Zugang |
| --- | --- | --- | --- |
| PostgreSQL | `127.0.0.1:5433` | `bicycle_rental` | `bicycle_seed`, Passwort aus `.env` |
| MongoDB | `127.0.0.1:27017` | `bicycle_rental` | Lokaler Testdienst ohne Anmeldung |

Compose liest `POSTGRES_PASSWORD` aus `.env`. Die npm-Befehle erhalten ihre Verbindungs-URLs über die im jeweiligen Beispiel angegebenen Variablen. `docker compose stop postgres mongo` hält beide Dienste an. Beim nächsten Start verwendet Compose dieselben Datenvolumes.

### 3. Einen Benchmark auswählen

Ersetze `DEIN_PASSWORT` in der PostgreSQL-URL durch den Wert von `POSTGRES_PASSWORD` aus `.env`. Kopiere jeweils den ganzen Befehlsblock. Das vorangestellte `env` gibt beide URLs nur an diesen Aufruf weiter.

#### A. Normaler CRUD-Benchmark

Die Node.js-Testsuite führt die acht CRUD-Operationen auf beiden Datenbanken nacheinander aus und prüft die Ergebnisse. Das ist der normale Lauf für Schritt 3.

```bash
env DATABASE_URL='postgresql://bicycle_seed:DEIN_PASSWORT@127.0.0.1:5433/bicycle_rental' \
    MONGODB_URI='mongodb://127.0.0.1:27017/bicycle_rental' \
    npm run benchmark
```

Der vollständige Lauf kann mehrere Minuten dauern. Die Ergebnisse erscheinen im Terminal und in `benchmark-results.json`.

#### B. Derselbe CRUD-Benchmark mit k6

Installiere zuerst [Grafana k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) und prüfe die Installation mit `k6 version`. Dieser Modus verwendet dieselben Datenbankoperationen und Prüfungen wie Variante A. k6 steuert die Wiederholungen und fasst die gemessenen DB-Laufzeiten zusammen.

Falls du k6 nur für dieses Projekt installierst, lege die ausführbare Datei nach `npm ci` in `node_modules/.bin/k6` und prüfe sie mit `npm exec --no -- k6 version`. Ein erneutes `npm ci` baut diesen Ordner neu auf.

```bash
env DATABASE_URL='postgresql://bicycle_seed:DEIN_PASSWORT@127.0.0.1:5433/bicycle_rental' \
    MONGODB_URI='mongodb://127.0.0.1:27017/bicycle_rental' \
    npm run benchmark:k6
```

Der Bericht heißt `k6-results.json`.

#### C. Paralleler Detailabruf mit k6

Dieser zusätzliche Lasttest simuliert standardmäßig **20 virtuelle Nutzer**, die gleichzeitig einzelne Fahrraddetails abfragen. Jedes Backend wird einzeln für 20 Sekunden mit denselben 1.000 Fahrrädern getestet. Im Messzeitraum werden nur Leseanfragen ausgeführt.

```bash
env DATABASE_URL='postgresql://bicycle_seed:DEIN_PASSWORT@127.0.0.1:5433/bicycle_rental' \
    MONGODB_URI='mongodb://127.0.0.1:27017/bicycle_rental' \
    BENCH_MODE=read npm run benchmark:k6
```

Die Berichte heißen `k6-results-postgres.json` und `k6-results-mongo.json`.

## Alle Benchmark-Varianten

Die folgenden Befehle sind Kurzformen. Die verlinkten Abschnitte enthalten die vollständigen Aufrufe mit Verbindungs-URLs.

| Variante | npm-Aufruf | Voraussetzungen | Standardbericht |
| --- | --- | --- | --- |
| [CRUD mit Node.js](#a-normaler-crud-benchmark) | `npm run benchmark` | PostgreSQL und MongoDB | `benchmark-results.json` |
| [CRUD mit k6](#b-derselbe-crud-benchmark-mit-k6) | `npm run benchmark:k6` | PostgreSQL, MongoDB und k6 | `k6-results.json` |
| [Paralleler Detailabruf mit k6](#c-paralleler-detailabruf-mit-k6) | `BENCH_MODE=read npm run benchmark:k6` | PostgreSQL, MongoDB und k6 | `k6-results-postgres.json`, `k6-results-mongo.json` |
| [MongoDB-Indexvergleich](#mongodb-indexvergleich) | `npm run benchmark:index` | MongoDB | `benchmark-index-results.json` |
| [Aggregation](#postgresql--und-mongodb-aggregation) | `npm run benchmark:aggregation` | PostgreSQL und MongoDB | `benchmark-aggregation-results.json` |
| [JSON-Schema-Validierung](#mongodb-json-schema-validierung) | `npm run benchmark:validation` | MongoDB | `benchmark-validation-results.json` |
| [MongoDB-Referenzmodell](#mongodb-mit-referenzen) | `npm run benchmark:referencing` | PostgreSQL und MongoDB | `benchmark-referencing-results.json` |
| [Lokal und Cloud](#lokale-datenbanken-mit-cloud-instanzen-vergleichen) | `npm run benchmark:cloud` | Lokale und Cloud-Instanzen beider Datenbanken | `benchmark-cloud-results.json` |

Die Benchmarks verwenden eigene temporäre Datenbanken mit zufälligem Namen. Der Cloud-Vergleich verwendet auf Cloud-PostgreSQL ein temporäres Schema. Du kannst einen Benchmark unmittelbar nach dem Docker-Start ausführen.

## Fahrraddaten erzeugen und prüfen

Der Seed ist für den Datenbestand, den du direkt in der Datenbank oder im Fahrradlab bearbeiten willst. Jede Ausführung ergänzt **10 bis 100.000 Fahrräder**, je drei Wartungen und eine neue Lauf-ID. Verwende die ausgegebene ID, um genau die Daten eines Seed-Laufs zu finden.

### PostgreSQL mit Docker starten und befüllen

Verwende die `.env` aus dem [Schnellstart](#schnellstart--datenbanken-und-benchmark).

Starte PostgreSQL. Beim ersten Start lädt Docker das Schema automatisch in das neue Datenvolume.

```bash
docker compose up -d --wait postgres
```

Verwende für den Seed dasselbe Passwort wie in `.env`. Führe `npm ci` aus, falls die Abhängigkeiten noch fehlen.

```bash
env DATABASE_URL='postgresql://bicycle_seed:DEIN_PASSWORT@127.0.0.1:5433/bicycle_rental' npm run seed -- 10
```

Mit `docker compose stop postgres` hältst du PostgreSQL an. Beim nächsten Start verwendet Docker dasselbe Volume.

`LAUF_ID` ist die Kennung aus der Seed-Ausgabe. Für 10 Fahrräder soll der Prüfbericht `10 | 30 | 0` anzeigen.

```bash
docker compose exec -T postgres psql -U bicycle_seed -d bicycle_rental \
  -v ON_ERROR_STOP=1 -v run_id=LAUF_ID < verify_seed.sql
```

### Bestehende PostgreSQL-Instanz verwenden

Installiere die Abhängigkeiten mit `npm install`. Setze `DATABASE_URL` im Terminal auf die Verbindungs-URL deiner PostgreSQL-Testdatenbank. Das Format ist `postgresql://BENUTZER:PASSWORT@HOST:5432/DATENBANK`.

```bash
export DATABASE_URL='postgresql://BENUTZER:PASSWORT@HOST:5432/DATENBANK'

# Bei Bedarf das Schema einmalig in einer leeren Testdatenbank anlegen.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f bicycle_rental_schema.sql

npm run seed -- 10
npm run seed -- 100
npm run seed -- 1000
npm run seed -- 100000
```

Jeder Aufruf akzeptiert eine ganze Zahl von 10 bis 100000 und gibt nach dem Commit eine eindeutige Lauf-ID aus. Der Lauf ergänzt vier Stationen, fünf Mechaniker und pro Fahrrad drei Wartungen bei drei verschiedenen Mechanikern. Der Generator liefert für dieselbe Anzahl dieselben Daten und logischen Schlüssel. Die Lauf-ID macht Asset-Tags, Stationsnamen und E-Mail-Adressen beim Speichern eindeutig.

Setze für die SQL-Prüfung `LAUF_ID` auf die ausgegebene Kennung. Für einen Lauf mit 10 Fahrrädern soll das Ergebnis `10 | 30 | 0` lauten.

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v run_id=LAUF_ID -f verify_seed.sql
```

### MongoDB mit Docker starten und befüllen

```bash
npm ci
docker compose up -d --wait mongo
env MONGODB_URI='mongodb://127.0.0.1:27017/bicycle_rental' npm run seed -- 10 --backend mongo
```

Der Compose-Dienst bindet MongoDB für lokale Tests an `127.0.0.1` und speichert die Daten in einem eigenen Volume. Der Pfad in `MONGODB_URI` wählt die Datenbank, hier `bicycle_rental`. Ohne Pfad verwendet der Treiber `test`. Für eine andere Instanz gib ihre Verbindungs-URI mit dem Namen der Zieldatenbank an. MongoDB legt die Collection `bikes` beim ersten Seed an.

#### Einen MongoDB-Lauf prüfen

Ersetze `LAUF_ID` durch die ausgegebene Kennung. Der Befehl prüft genau diesen Lauf auf 10 Fahrräder mit eingebetteter Station und jeweils drei Wartungen bei drei unterschiedlichen Mechanikern. Er gibt das erste Dokument aus.

```bash
docker compose exec -T -e SEED_RUN_ID=LAUF_ID mongo \
  mongosh --quiet bicycle_rental --eval "$(cat verify_mongo.js)"
```

Scheitert ein Batch, beendet die CLI den Lauf mit Fehlercode und gibt die Lauf-ID aus. Erfolgreiche frühere Batches und einzelne erfolgreiche Einfügungen des fehlgeschlagenen Batches können erhalten bleiben. Identifiziere diese Dokumente in der Zieldatenbank über `db.bikes.find({ runId: "LAUF_ID" })`. Derselbe Filter zählt sie mit `countDocuments`.

### Datenmodell und Beispieldokument

PostgreSQL speichert Stationen in `rental_stations`, Mechaniker in `mechanics`, Fahrräder in `bikes` und Wartungen in `maintenance_jobs`. Die Wartungstabelle verbindet Fahrräder und Mechaniker in einer n:m-Beziehung. Das MongoDB-Standardmodell speichert pro Fahrrad ein Dokument in `bikes`.

Die Station und die drei Wartungen sind direkt im Fahrraddokument enthalten. `acquiredOn` ist ein Kalenderdatum als String im Format `YYYY-MM-DD`. `servicedAt` ist ein BSON Date, hier als Extended JSON dargestellt.

```json
{
  "_id": "0123456789abcdef0123456789abcdef-000001",
  "runId": "0123456789abcdef0123456789abcdef",
  "assetTag": "0123456789abcdef0123456789abcdef-000001",
  "modelName": "Stadtrad Komfort",
  "bikeType": "City",
  "acquiredOn": "2023-01-01",
  "availableForRent": false,
  "station": {
    "key": 1,
    "name": "Hauptbahnhof",
    "address": "Am Hauptbahnhof 1, 1100 Wien",
    "capacity": 3
  },
  "maintenanceJobs": [
    {
      "servicedAt": { "$date": "2023-01-31T00:00:00.000Z" },
      "serviceType": "Erstinspektion",
      "notes": "Schrauben und Reifendruck geprüft.",
      "mechanic": { "key": 1, "displayName": "Anna Berger" }
    },
    {
      "servicedAt": { "$date": "2023-04-01T00:00:00.000Z" },
      "serviceType": "Antriebspflege",
      "notes": "Kette gereinigt und Schaltung eingestellt.",
      "mechanic": { "key": 2, "displayName": "David Huber" }
    },
    {
      "servicedAt": { "$date": "2023-05-31T00:00:00.000Z" },
      "serviceType": "Bremsenprüfung",
      "notes": "Bremsbeläge und Bremswirkung geprüft.",
      "mechanic": { "key": 3, "displayName": "Mira Wagner" }
    }
  ]
}
```

## Schritt 3 – CRUD-Laufzeiten vergleichen

Die Startbefehle stehen im [Schnellstart](#schnellstart--datenbanken-und-benchmark). Bei eigenen Datenbankservern braucht der PostgreSQL-Benutzer `CREATEDB` und MongoDB die Rechte zum Anlegen und Entfernen der Testdatenbank. Die Suite legt auf beiden Servern eine eigene Datenbank mit zufälligem Namen an, verwendet ausschließlich diese für den Benchmark und entfernt sie beim regulären Testende. Die Datenbanken aus den Verbindungs-URLs bleiben für die bestehenden Seeds verfügbar.

| Operation | Gleiche Aufgabe für beide Datenbanken |
| --- | --- |
| Write | Fahrräder samt Stationen, Mechanikern und Wartungen aus demselben Generator speichern. |
| Find ohne Filter | Alle Fahrraddetails mit Station und Wartungen abrufen. |
| Find mit Filter | Dieselben Details für Fahrräder vom Typ `Electric` abrufen. |
| Find mit Filter und Projektion | Für `Electric` nur Asset-Tag, Modellname und Anschaffungsdatum abrufen. |
| Find mit Filter, Projektion und Sortierung | Dieselbe Projektion nach Anschaffungsdatum und Asset-Tag aufsteigend sortieren. |
| Update mit Filter | Alle `Electric`-Fahrräder als unverfügbar markieren. |
| Update ohne Filter | Alle Fahrräder als unverfügbar markieren. |
| Delete mit Filter | Alle `Electric`-Fahrräder samt Wartungen löschen. |

Standardmäßig testet Node.js für jede Operation 100, 1.000 und 100.000 Fahrräder mit je drei Wiederholungen. Die Reihenfolge der Backends wechselt. Die Suite vergleicht Find-Inhalte und Sortierung, prüft den Datenbestand nach Writes und Mutationen und stellt die ursprüngliche Verfügbarkeit zwischen den Updates und dem Delete wieder her. Die Update-Anzahl gibt die vom Filter erfassten Fahrräder an, einschließlich bereits unverfügbarer Fahrräder.

Die Zeitmessung umfasst beim Seed das Erzeugen der Datensätze während der Batch-Verarbeitung, das Senden der Batches und die Bestätigung des Backends. Bei Finds umfasst sie den vollständigen Abruf und das Dekodieren der Ergebnisse. Die Einrichtung der Verbindungen, Indizes, die PostgreSQL-Statistiken (`ANALYZE`), das Wiederherstellen der Testdaten und die Assertions laufen außerhalb der Messzeit. Die Suite leert die Testdaten vor jeder Wiederholung. Die Server-Caches bleiben zwischen den Messungen aktiv.

Die isolierte PostgreSQL-Testdatenbank erhält zusätzlich Indizes auf `maintenance_jobs(bike_id)` und `bikes(replaces_bike_id)`. Damit können der kaskadierende Delete der Wartungen und die Fremdschlüsselprüfung für ersetzte Fahrräder die zugehörigen Zeilen per Index suchen. MongoDB verwendet den `_id`-Index und den Seed-Index auf `runId`. PostgreSQL bestätigt den Commit der Transaktion, MongoDB bestätigt die Batches mit `w: 1`. Der Bericht hält die tatsächlich verwendeten Einstellungen und Indizes fest.

Die Ausgabe zeigt eine Vergleichstabelle in Millisekunden. Die Spalte `records` zählt Fahrräder. `benchmark-results.json` enthält alle Einzelmessungen, Mediane, Anzahlen, Datenbankversionen und Angaben zur Laufzeitumgebung. Der Pfad lässt sich mit `BENCH_REPORT` ändern. Ein kleiner Prüflauf verwendet `BENCH_SIZES=10 BENCH_REPEATS=1` zusätzlich zu den beiden Verbindungsvariablen.

Der vollständige Live-Lauf ist als [Vergleichstabelle](benchmarks/step-3.md) und als [JSON-Bericht](benchmarks/step-3.json) abgelegt.

### Wie k6 die Benchmarks ausführt

Der npm-Befehl kompiliert TypeScript und startet eine temporäre lokale HTTP-Schnittstelle. Das k6-Skript sendet Anfragen an diese Schnittstelle. Der Node.js-Code spricht über die vorhandenen Treiber mit PostgreSQL und MongoDB, misst die DB-Zeit und gibt sie an k6 zurück. Nach dem Test beendet der Befehl die Schnittstelle und entfernt die temporären Testdatenbanken.

**CRUD-Modus.** Pro Größe und Wiederholung fordert ein virtueller Nutzer die vollständige CRUD-Folge auf beiden Backends an. Es gelten dieselben Standardgrößen und Wiederholungen wie bei der Node.js-Testsuite. Die Tabelle zeigt den Median und p95 der DB-Zeiten pro Operation und Backend. Für einen schnellen Prüflauf ergänze `BENCH_SIZES=10 BENCH_REPEATS=1` im `env`-Befehl.

**Paralleler Lesemodus.** Jeder virtuelle Nutzer fragt wiederholt ein einzelnes Fahrrad anhand seines Schlüssels ab. Die Antwort enthält die Station und die drei Wartungen samt Mechanikern. Während ein Nutzer auf seine Antwort wartet, können andere Nutzer bereits weitere Anfragen senden. Beide Backends verwenden einen Verbindungspool mit bis zu 20 Verbindungen. Mit `BENCH_LOAD_SIZE`, `BENCH_LOAD_VUS` und `BENCH_LOAD_DURATION` änderst du Datenmenge, Nutzeranzahl und Dauer.

Im Lesemodus misst k6 die HTTP-Latenz vom Senden der Anfrage bis zum vollständigen Empfang der Antwort. Die separat gemessene DB-Latenz deckt den Aufruf des Datenbanktreibers bis zur Rückgabe des Fahrraddetails ab, einschließlich einer möglichen Wartezeit auf eine Verbindung. Der **Durchsatz** gibt Anfragen pro Sekunde an. **p95** zeigt die Zeit, innerhalb derer 95 % der gemessenen Anfragen abgeschlossen wurden. Mit `BENCH_K6_REPORT` kannst du den Basisnamen der k6-Berichte ohne Dateiendung festlegen.

## Bonus-Benchmarks

Die Bonus-Benchmarks erzeugen ihre Daten in temporären Datenbanken und verwenden eigene Berichte. Standardmäßig testen sie 100, 1.000 und 100.000 Fahrräder mit je drei Wiederholungen. Für einen kurzen Prüflauf ergänze `BENCH_SIZES=10 BENCH_REPEATS=1` beim jeweiligen `env`-Befehl. Bei weiteren Läufen erhalten die Standarddateinamen einen Zeitstempel. Mit `BENCH_BONUS_REPORT` lässt sich ein eigener Pfad wählen. Existiert die gewählte Datei bereits, bricht der Befehl ab.

### MongoDB-Indexvergleich

```bash
docker compose up -d --wait mongo
env MONGODB_URI='mongodb://127.0.0.1:27017/bicycle_rental' npm run benchmark:index
```

Der Benchmark verwendet die sortierte Find-Abfrage aus Schritt 3. Sie filtert nach `bikeType: "Electric"`, gibt Asset-Tag, Modellname und Anschaffungsdatum zurück und sortiert nach Anschaffungsdatum und Asset-Tag. Die erste Messung läuft mit den vorhandenen `_id`- und `runId`-Indizes. Für die zweite kommt der zusammengesetzte Index `{ bikeType: 1, acquiredOn: 1, assetTag: 1 }` hinzu. Abfrage und Testdaten sind in beiden Varianten gleich. Der Benchmark prüft Inhalt und Reihenfolge der Ergebnisse anhand des Generators.

`benchmark-index-results.json` enthält die Einzelmessungen, Mediane und den jeweils gewählten Query-Plan mit den untersuchten Dokumenten und Indexschlüsseln. Die Messung umfasst den vollständigen Ergebnisabruf. Indexaufbau, Aufwärmen, `explain` und Ergebnisprüfung erfolgen außerhalb der Messung. MongoDB wählt den Plan selbst.

### PostgreSQL- und MongoDB-Aggregation

```bash
docker compose up -d --wait postgres mongo
env DATABASE_URL='postgresql://bicycle_seed:DEIN_PASSWORT@127.0.0.1:5433/bicycle_rental' \
    MONGODB_URI='mongodb://127.0.0.1:27017/bicycle_rental' \
    npm run benchmark:aggregation
```

Die Abfrage zählt **Fahrräder und Wartungen pro Station**. MongoDB gruppiert nach dem eingebetteten Stationsschlüssel und summiert die Länge der Wartungsarrays. PostgreSQL verknüpft Stationen, Fahrräder und Wartungen und zählt die Fahrräder je Station mit `COUNT(DISTINCT ...)`. Der Benchmark prüft jede Ergebniszeile gegen die aus dem Generator berechneten Sollwerte und wechselt die Reihenfolge der Backends. Der vollständige Abruf der Stationstabelle wird gemessen. Seed, Aufwärmen und Prüfung erfolgen außerhalb der Messung.

`benchmark-aggregation-results.json` enthält die Stationsergebnisse und Laufzeiten.

Die Live-Messungen aus der Implementierung stehen in den Berichten zum [Indexvergleich](benchmarks/bonus-index.json) und zur [Aggregation](benchmarks/bonus-aggregation.json).

### MongoDB-JSON-Schema-Validierung

```bash
docker compose up -d --wait mongo
env MONGODB_URI='mongodb://127.0.0.1:27017/bicycle_rental' npm run benchmark:validation
```

Das Schema in [src/bike-validation.ts](src/bike-validation.ts) prüft in der temporären Collection `bikes` Pflichtfelder, Datentypen, Fahrradtypen, das Anschaffungsdatum im Format `YYYY-MM-DD` sowie die Struktur der Station und genau drei eingebettete Wartungen. Servicezeitpunkte müssen BSON Dates sein. Der Benchmark bestätigt, dass MongoDB ein gültiges Dokument speichert und sechs ungültige Inserts sowie ein ungültiges Update mit Fehlercode `121` abweist. Als Kontrolle akzeptiert MongoDB bei ausgeschalteter Validierung eines der zuvor abgewiesenen Dokumente.

Anschließend misst der Benchmark die Batch-Inserts mit demselben Datensatz und denselben Indizes bei `validationLevel: "off"` und `validationLevel: "strict"`. Die Reihenfolge wechselt. Das Leeren der Collection, das Umschalten und die Prüfung der Fahrrad- und Wartungsanzahl liegen außerhalb der Messzeit. `benchmark-validation-results.json` enthält die Prüfergebnisse, Einzelmessungen und Mediane. Der Validator wird in der temporären Testdatenbank eingerichtet und zusammen mit ihr entfernt. Die [Live-Messungen aus der Implementierung](benchmarks/bonus-validation.json) sind im Repository abgelegt.

### MongoDB mit Referenzen

Starte PostgreSQL und MongoDB wie im Schnellstart.

```bash
env DATABASE_URL='postgresql://bicycle_seed:DEIN_PASSWORT@127.0.0.1:5433/bicycle_rental' \
    MONGODB_URI='mongodb://127.0.0.1:27017/bicycle_rental' \
    npm run benchmark:referencing
```

In der Referenzvariante steht `stationId` im Fahrrad. Jede Wartung hat `bikeId` und `mechanicId`. Die vier Collections heißen `bikes`, `stations`, `mechanics` und `maintenanceJobs`. Ein Beispiel für die Verknüpfungen zeigt die folgende Darstellung.

```text
bikes._id                ← maintenanceJobs.bikeId
bikes.stationId          → stations._id
maintenanceJobs.mechanicId → mechanics._id
```

Detailabfragen setzen die Daten mit `$lookup` zusammen. Projektion, Sortierung und Verfügbarkeits-Updates arbeiten auf `bikes`. Beim gefilterten Delete werden die zugehörigen separaten Wartungen ebenfalls gelöscht. Der Benchmark führt alle acht CRUD-Operationen mit PostgreSQL, eingebettetem MongoDB-Modell und Referenzmodell aus und prüft die gleichen Ergebnisse. Die Laufzeiten stehen in `benchmark-referencing-results.json`. Der [Live-Bericht](benchmarks/bonus-referencing.json) enthält alle drei Größen und Wiederholungen.

### Lokale Datenbanken mit Cloud-Instanzen vergleichen

1. Stelle beide Cloud-Dienste bereit. Lege in Cloud-PostgreSQL eine Datenbank und einen Benutzer mit `CREATE`-Recht in dieser Datenbank an. Kopiere die direkte Verbindungs-URL mit den TLS-Einstellungen des Anbieters.
2. Lege in der Cloud-MongoDB einen Datenbankbenutzer mit Rechten für temporäre Datenbanken an. Bei Atlas erlaube die IP-Adresse des Rechners in der Netzwerk-Zugriffsliste und kopiere unter **Connect** die Treiber-URI. [Mit einem Atlas-Cluster verbinden](https://www.mongodb.com/docs/atlas/connect-to-database-deployment/)
3. Starte die lokalen Dienste wie im Schnellstart. Ersetze die Platzhalter in beiden Cloud-URLs durch die Verbindungsdaten deiner Anbieter.

```bash
env DATABASE_URL='postgresql://bicycle_seed:DEIN_PASSWORT@127.0.0.1:5433/bicycle_rental' \
    MONGODB_URI='mongodb://127.0.0.1:27017/bicycle_rental' \
    CLOUD_DATABASE_URL='POSTGRESQL_CLOUD_URI' \
    CLOUD_MONGODB_URI='MONGODB_CLOUD_URI' \
    npm run benchmark:cloud
```

Die Cloud-URLs zeigen auf separate Server. Für Cloud-PostgreSQL braucht der Benutzer das Recht, in der angegebenen Datenbank ein temporäres Schema anzulegen und zu entfernen. Verwende dafür eine direkte Verbindung mit dauerhaftem Session-Kontext. Für Cloud-MongoDB benötigt der Benutzer Rechte zum Anlegen, Beschreiben und Entfernen der temporären Benchmark-Datenbank. Bei Atlas gelten auch die Netzwerkeinstellungen des Projekts.

Der Befehl führt dieselbe geprüfte CRUD-Folge mit denselben Größen und Wiederholungen von demselben Rechner aus. Der Bericht `benchmark-cloud-results.json` vergleicht lokal und Cloud pro Backend. Die Zeiten umfassen auch den Übertragungsweg und können durch Region, Tarif und Serverlast beeinflusst werden. Beide neuen Befehle verwenden bei Bedarf einen Zeitstempel im Berichtsnamen. `BENCH_EXTENSION_REPORT` erlaubt einen eigenen, noch freien Pfad.

Für den ersten Verbindungscheck ergänze `BENCH_SIZES=10 BENCH_REPEATS=1` vor `npm run benchmark:cloud` im selben Befehlsblock. Der Ablauf wurde mit einem zweiten lokalen Serverpaar geprüft. Messwerte von einem tatsächlichen Cloud-Anbieter entstehen erst beim Lauf mit deinen Cloud-Verbindungen.

### Fahrradlab im Browser

```bash
docker compose up -d --wait postgres mongo
env DATABASE_URL='postgresql://bicycle_seed:DEIN_PASSWORT@127.0.0.1:5433/bicycle_rental' \
    MONGODB_URI='mongodb://127.0.0.1:27017/bicycle_rental' \
    npm run lab
```

Öffne [http://127.0.0.1:8080](http://127.0.0.1:8080). Der Server bindet an die lokale Loopback-Adresse. Mit `LAB_PORT` kannst du den Port ändern.

- **Fahrräder** zeigt den eingebetteten MongoDB-Bestand aus `MONGODB_URI`. Du kannst ein Fahrrad anlegen, Station und Wartungen lesen, Modellname, Typ und Verfügbarkeit bearbeiten oder ein Fahrrad nach Bestätigung löschen. Beim Anlegen werden Station und drei Beispielwartungen aus dem Generator ergänzt.
- **Benchmarks** bietet den CRUD-Vergleich, den Indexvergleich, Aggregation, Validierung, Referenzen und bei gesetzten Cloud-URLs den Cloud-Vergleich. Wähle Variante, Anzahl und Wiederholungen und starte den Lauf. Die Oberfläche zeigt Mediane und bietet den vollständigen JSON-Bericht zum Download an.

Mit ausschließlich `MONGODB_URI` sind der Fahrradbestand, der Indexvergleich und die JSON-Schema-Validierung verfügbar. Benchmark-Läufe aus dem Browser benutzen temporäre Datenbanken, auch wenn du gleichzeitig im Fahrradbestand arbeitest.

## Einstellungen und Fehlerbehebung

### Laufgrößen, Wiederholungen und Dateien

Die Befehle übernehmen diese optionalen Variablen aus dem jeweiligen `env`-Aufruf.

| Variable | Verwendung | Standard |
| --- | --- | --- |
| `BENCH_SIZES` | Kommagetrennte, eindeutige Fahrradanzahlen von 10 bis 100.000 für die CLI-Benchmarks | `100,1000,100000` |
| `BENCH_REPEATS` | Positive ganze Anzahl der Wiederholungen | `3` |
| `BENCH_MODE` | k6: `crud` oder `read` | `crud` |
| `BENCH_LOAD_SIZE` | Fahrradanzahl für den parallelen k6-Lesemodus | `1000` |
| `BENCH_LOAD_VUS` | Virtuelle Nutzer im k6-Lesemodus | `20` |
| `BENCH_LOAD_DURATION` | Dauer pro Backend im k6-Lesemodus, z. B. `30s` oder `1m` | `20s` |
| `BENCH_REPORT` | Dateipfad des Node.js-CRUD-Berichts | `benchmark-results.json` |
| `BENCH_K6_REPORT` | Basisname für k6-Berichte, ohne `.json` | `k6-results` |
| `BENCH_BONUS_REPORT` | Eigener, noch freier Berichtspfad für Index, Aggregation oder Validierung | Name laut Übersicht |
| `BENCH_EXTENSION_REPORT` | Eigener, noch freier Berichtspfad für Referenzen oder Cloud | Name laut Übersicht |
| `LAB_PORT` | HTTP-Port des lokalen Fahrradlabs | `8080` |

So startest du einen kurzen CRUD-Test und speicherst seinen Bericht getrennt im temporären Verzeichnis.

```bash
env DATABASE_URL='postgresql://bicycle_seed:DEIN_PASSWORT@127.0.0.1:5433/bicycle_rental' \
    MONGODB_URI='mongodb://127.0.0.1:27017/bicycle_rental' \
    BENCH_SIZES=10 BENCH_REPEATS=1 BENCH_REPORT=/tmp/fahrradlab-smoke.json \
    npm run benchmark
```

Die generierten Standardberichte im Projektordner werden von Git ignoriert. Für getrennte Node.js- oder k6-Messreihen setze jeweils einen eigenen Berichtsnamen. Die Bonus-Befehle wählen bei einem bereits vorhandenen Standardbericht automatisch einen neuen Namen mit Zeitstempel. Das Fahrradlab bietet seine Berichte direkt zum Download an.

### Häufige Startprobleme

| Meldung oder Zustand | Was du prüfst |
| --- | --- |
| `Setze DATABASE_URL und MONGODB_URI` | Führe den vollständigen `env … npm run …`-Befehl aus, damit der Prozess beide URLs erhält. |
| `ECONNREFUSED` oder Container fehlt | Prüfe `docker compose ps postgres mongo`. Der PostgreSQL-Port vom Host ist `5433`, der MongoDB-Port `27017`. |
| `password authentication failed` | Prüfe den Benutzer `bicycle_seed` und das Passwort des bestehenden PostgreSQL-Volumes. `.env` setzt das Initialpasswort beim ersten Start eines neuen Volumes. |
| `k6 wurde nicht gefunden` | Prüfe `k6 version` oder `npm exec --no -- k6 version` bei einer Projektinstallation. Lege eine lokale k6-Datei nach `npm ci` wieder in `node_modules/.bin/k6` ab. |
| Cloud-Verbindung oder Rechte fehlen | Prüfe die Cloud-URLs, die Netzwerkeinstellungen beim Anbieter und die Rechte für temporäre Datenbanken beziehungsweise Schemas. Beginne mit 10 Fahrrädern und einer Wiederholung. |

Die letzten Meldungen beider Docker-Dienste zeigt dieser Befehl.

```bash
docker compose logs --tail=80 postgres mongo
```
