BEGIN;

CREATE TYPE bike_type AS ENUM ('City', 'Trekking', 'Mountain', 'Electric');

CREATE TABLE rental_stations (
    station_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    address VARCHAR(200) NOT NULL,
    capacity INTEGER NOT NULL CHECK (capacity > 0)
);

CREATE TABLE mechanics (
    mechanic_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    first_name VARCHAR(60) NOT NULL,
    last_name VARCHAR(60) NOT NULL,
    specialization VARCHAR(80) NOT NULL,
    email VARCHAR(254) NOT NULL UNIQUE
);

CREATE TABLE bikes (
    bike_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    asset_tag VARCHAR(40) NOT NULL UNIQUE,
    model_name VARCHAR(100) NOT NULL,
    bike_type bike_type NOT NULL,
    acquired_on DATE NOT NULL,
    available_for_rent BOOLEAN NOT NULL DEFAULT TRUE,
    station_id INTEGER NOT NULL REFERENCES rental_stations (station_id) ON DELETE RESTRICT,
    replaces_bike_id INTEGER REFERENCES bikes (bike_id) ON DELETE SET NULL,
    CONSTRAINT bike_cannot_replace_itself CHECK (replaces_bike_id <> bike_id)
);

CREATE TABLE maintenance_jobs (
    job_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    bike_id INTEGER NOT NULL REFERENCES bikes (bike_id) ON DELETE CASCADE,
    mechanic_id INTEGER NOT NULL REFERENCES mechanics (mechanic_id) ON DELETE RESTRICT,
    serviced_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    service_type VARCHAR(80) NOT NULL CHECK (btrim(service_type) <> ''),
    notes TEXT NOT NULL CHECK (btrim(notes) <> '')
);

COMMIT;
