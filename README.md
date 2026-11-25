# Fahrradverleih – PostgreSQL- und MongoDB-Seed

## Schnellstart – Datenbanken und Benchmark

### 1. Einmalig vorbereiten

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
```

Beim ersten Start lädt PostgreSQL das Schema automatisch. Der Benchmark erzeugt seine Testdaten selbst.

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

## PostgreSQL mit Docker starten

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

## Bestehende PostgreSQL-Instanz verwenden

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

## MongoDB mit Docker starten und befüllen

```bash
npm ci
docker compose up -d --wait mongo
env MONGODB_URI='mongodb://127.0.0.1:27017/bicycle_rental' npm run seed -- 10 --backend mongo
```

Der Compose-Dienst bindet MongoDB für lokale Tests an `127.0.0.1` und speichert die Daten in einem eigenen Volume. Der Pfad in `MONGODB_URI` wählt die Datenbank, hier `bicycle_rental`. Ohne Pfad verwendet der Treiber `test`. Für eine andere Instanz gib ihre Verbindungs-URI mit dem Namen der Zieldatenbank an. MongoDB legt die Collection `bikes` beim ersten Seed an.

### Einen Lauf prüfen

Ersetze `LAUF_ID` durch die ausgegebene Kennung. Der Befehl prüft genau diesen Lauf auf 10 Fahrräder mit eingebetteter Station und jeweils drei Wartungen bei drei unterschiedlichen Mechanikern. Er gibt das erste Dokument aus.

```bash
docker compose exec -T -e SEED_RUN_ID=LAUF_ID mongo \
  mongosh --quiet bicycle_rental --eval "$(cat verify_mongo.js)"
```

Scheitert ein Batch, beendet die CLI den Lauf mit Fehlercode und gibt die Lauf-ID aus. Erfolgreiche frühere Batches und einzelne erfolgreiche Einfügungen des fehlgeschlagenen Batches können erhalten bleiben. Identifiziere diese Dokumente in der Zieldatenbank über `db.bikes.find({ runId: "LAUF_ID" })`. Derselbe Filter zählt sie mit `countDocuments`.

### Beispieldokument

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
