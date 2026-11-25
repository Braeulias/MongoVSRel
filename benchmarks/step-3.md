# Schritt 3 – CRUD-Messbericht

Die Tabelle zeigt die Mediane aus je drei Live-Wiederholungen mit PostgreSQL 17.12 (Debian 17.12-1.pgdg13+1) und MongoDB 8.0.38 in lokalen Docker-Testcontainern.

| Fahrräder | Operation | Betroffene oder gelesene Fahrräder | PostgreSQL (ms) | MongoDB (ms) |
| ---: | --- | ---: | ---: | ---: |
| 100 | Write | 100 | 28,46 | 10,86 |
| 100 | Find ohne Filter | 100 | 6,01 | 9,50 |
| 100 | Find mit Filter | 25 | 3,50 | 3,95 |
| 100 | Find mit Filter und Projektion | 25 | 1,14 | 2,59 |
| 100 | Find mit Filter, Projektion und Sortierung | 25 | 1,27 | 2,69 |
| 100 | Update mit Filter | 25 | 2,72 | 2,80 |
| 100 | Update ohne Filter | 100 | 3,53 | 3,07 |
| 100 | Delete mit Filter | 25 | 3,21 | 2,14 |
| 1 000 | Write | 1 000 | 196,13 | 51,52 |
| 1 000 | Find ohne Filter | 1 000 | 35,81 | 36,12 |
| 1 000 | Find mit Filter | 250 | 10,80 | 12,02 |
| 1 000 | Find mit Filter und Projektion | 250 | 1,59 | 7,04 |
| 1 000 | Find mit Filter, Projektion und Sortierung | 250 | 2,04 | 6,58 |
| 1 000 | Update mit Filter | 250 | 25,32 | 9,68 |
| 1 000 | Update ohne Filter | 1 000 | 27,45 | 18,57 |
| 1 000 | Delete mit Filter | 250 | 7,09 | 6,44 |
| 100 000 | Write | 100 000 | 21 942,14 | 9 832,97 |
| 100 000 | Find ohne Filter | 100 000 | 6 584,37 | 4 160,54 |
| 100 000 | Find mit Filter | 25 000 | 1 372,87 | 951,86 |
| 100 000 | Find mit Filter und Projektion | 25 000 | 86,51 | 438,06 |
| 100 000 | Find mit Filter, Projektion und Sortierung | 25 000 | 103,23 | 421,77 |
| 100 000 | Update mit Filter | 25 000 | 2 182,27 | 964,89 |
| 100 000 | Update ohne Filter | 100 000 | 5 775,65 | 4 439,54 |
| 100 000 | Delete mit Filter | 25 000 | 755,78 | 729,28 |

Die [Rohdaten](step-3.json) enthalten alle 144 Einzelmessungen sowie die Serverversionen, Indizes, Schreibbestätigungen und Angaben zur Laufzeitumgebung.
Die [README](../README.md#schritt-3--crud-laufzeiten-vergleichen) beschreibt die Testdaten und die Messgrenzen.
