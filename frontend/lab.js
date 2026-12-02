const el = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("de-AT");
const time = new Intl.NumberFormat("de-AT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat("de-AT", { dateStyle: "medium", timeZone: "UTC" });
let selected = null;
let editable = false;
let next = null;
let listRequest = 0;
let detailRequest = 0;
let latestReport = null;
let poll;

async function api(url, method = "GET", data) {
  const response = await fetch(url, {
    method,
    ...(data ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function status(id, message, error = false) {
  const output = el(id);
  output.textContent = message;
  output.classList.toggle("error", error);
}

function text(tag, value, className) {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  return element;
}

function showBike(bike) {
  selected = bike?._id ?? null;
  editable = true;
  el("bike-editor").hidden = false;
  el("editor-title").textContent = bike ? "Fahrraddetails" : "Neues Fahrrad";
  el("model-name").value = bike?.modelName ?? "";
  el("bike-type").value = bike?.bikeType ?? "City";
  el("available").checked = bike?.availableForRent ?? true;
  el("delete-bike").hidden = !bike;
  for (const row of el("bike-list").querySelectorAll(".bike-row")) {
    row.setAttribute("aria-current", String(row.dataset.id === selected));
  }
  const details = el("bike-details");
  details.replaceChildren();
  if (bike) {
    details.append(text("p", bike.assetTag, "asset"),
      text("p", bike.station.name + " · " + bike.station.address),
      text("p", "Anschaffung " + date.format(new Date(bike.acquiredOn))));
    for (const job of bike.maintenanceJobs) {
      const entry = text("article", "", "job");
      entry.append(text("strong", job.serviceType),
        text("p", date.format(new Date(job.servicedAt)) + " · " + job.mechanic.displayName),
        text("p", job.notes));
      details.append(entry);
    }
  }
}

async function selectBike(id) {
  const request = ++detailRequest;
  try {
    const bike = await api("/api/bikes/" + id);
    if (request !== detailRequest) return;
    showBike(bike);
    status("inventory-status", "");
  } catch (error) {
    if (request === detailRequest) status("inventory-status", error.message, true);
  }
}

async function loadBikes(more = false) {
  const currentRequest = ++listRequest;
  const query = new URLSearchParams();
  if (el("type-filter").value) query.set("type", el("type-filter").value);
  if (more && next) query.set("after", next);
  el("more-bikes").disabled = true;
  try {
    const page = await api("/api/bikes?" + query);
    if (currentRequest !== listRequest) return;
    next = page.next;
    const list = el("bike-list");
    if (!more) list.replaceChildren();
    for (const bike of page.bikes) {
      const button = text("button", "", "bike-row");
      button.type = "button";
      button.dataset.id = bike._id;
      button.setAttribute("aria-current", String(bike._id === selected));
      button.append(text("strong", bike.modelName), text("small",
        [bike.bikeType, bike.station.name, bike.availableForRent ? "Verfügbar" : "Nicht verfügbar"].join(" · ")));
      button.addEventListener("click", () => selectBike(bike._id));
      list.append(button);
    }
    if (!more && page.bikes.length === 0) list.append(text("p", "Keine Fahrräder in dieser Ansicht.", "status"));
    el("more-bikes").hidden = !next;
  } catch (error) {
    if (currentRequest === listRequest) status("inventory-status", error.message, true);
  } finally {
    if (currentRequest === listRequest) el("more-bikes").disabled = false;
  }
}

el("type-filter").addEventListener("change", () => loadBikes());
el("more-bikes").addEventListener("click", () => loadBikes(true));
el("new-bike").addEventListener("click", () => {
  detailRequest++;
  showBike(null);
  status("inventory-status", "Station und drei Beispielwartungen werden automatisch ergänzt.");
  el("model-name").focus();
});
el("bike-editor").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!editable) return;
  const submit = event.submitter;
  submit.disabled = true;
  try {
    const bike = await api(selected ? "/api/bikes/" + selected : "/api/bikes", selected ? "PATCH" : "POST", {
      modelName: el("model-name").value, bikeType: el("bike-type").value, availableForRent: el("available").checked,
    });
    detailRequest++;
    showBike(bike);
    status("inventory-status", "Fahrrad gespeichert.");
    await loadBikes();
  } catch (error) {
    status("inventory-status", error.message, true);
  } finally {
    submit.disabled = false;
  }
});
el("delete-bike").addEventListener("click", async () => {
  if (!selected || !confirm("Dieses Fahrrad mit seinen Wartungen löschen?")) return;
  const id = selected;
  el("delete-bike").disabled = true;
  try {
    await api("/api/bikes/" + id, "DELETE");
    if (selected === id) {
      selected = null;
      editable = false;
      el("bike-editor").hidden = true;
      el("editor-title").textContent = "Fahrraddetails";
      el("bike-details").replaceChildren();
    }
    status("inventory-status", "Fahrrad gelöscht.");
    await loadBikes();
  } catch (error) {
    status("inventory-status", error.message, true);
  } finally {
    el("delete-bike").disabled = false;
  }
});

const benchmarkModes = el("benchmark-mode");
const modeLabel = (mode) => [...benchmarkModes.options].find((option) => option.value === mode)?.textContent;
const crudOps = ["write", "find-all", "find-filtered", "find-projected", "find-sorted",
  "update-filtered", "update-all", "delete-filtered"];
const backendLabels = { postgres: "PostgreSQL", mongo: "MongoDB" };
let profile;
let rendered = "";

function k6Metrics(report) {
  return report.results.metrics ?? Object.fromEntries(
    report.results.results.metrics.map((metric) => [metric.name, metric]),
  );
}

function formatTime(ms, suffix = "ms") {
  return Number.isFinite(ms) ? time.format(ms) + " " + suffix : "–";
}

function k6Latency(stats) {
  return formatTime(stats?.med) + " / " + formatTime(stats?.["p(95)"] ?? stats?.p95);
}

function reportRows({ mode, reports }) {
  const report = reports.main;
  if (mode === "crud") return report.summary.flatMap((row) => [
    [row.bikes, row.operation, "PostgreSQL", formatTime(row.postgresMedianMs)],
    [row.bikes, row.operation, "MongoDB", formatTime(row.mongoMedianMs)],
  ]);
  if (mode === "k6-crud") {
    const metrics = k6Metrics(report);
    return report.configuration.sizes.flatMap((size) => crudOps.flatMap((operation) =>
      Object.entries(backendLabels).map(([key, label]) => [size, operation, label,
        k6Latency(metrics["db_" + key + "_" + size + "_" + operation.replaceAll("-", "_") + "_ms"]?.values)])));
  }
  if (mode === "k6-read") {
    return Object.entries(backendLabels).flatMap(([key, label]) => {
      const current = reports[key];
      const metrics = k6Metrics(current);
      const size = current.configuration.loadSize;
      const requests = metrics.http_reqs?.values;
      const rate = requests?.rate ?? requests?.count / current.results.config?.duration;
      return [
        [size, "HTTP-Latenz", label, k6Latency(metrics.http_req_duration?.values)],
        [size, "DB-Latenz", label, k6Latency(metrics.db_detail_ms?.values)],
        [size, "Durchsatz", label, formatTime(rate, "Anfragen/s")],
      ];
    });
  }
  if (mode === "referencing" || mode === "cloud") return report.summary.map((row) => [
    row.bikes, row.operation, mode === "cloud" ? row.location + " · " + row.backend : row.backend,
    formatTime(row.medianMs),
  ]);
  return report.results.flatMap((row) => {
    if (mode === "index") return [
      [row.bikes, "Find mit Sortierung", "Ohne Zusatzindex", formatTime(row.withoutIndex.medianMs)],
      [row.bikes, "Find mit Sortierung", "Mit Zusatzindex", formatTime(row.withIndex.medianMs)],
      [row.bikes, "Untersuchte Dokumente", "Ohne Zusatzindex", number.format(row.withoutIndex.plan.documentsExamined)],
      [row.bikes, "Untersuchte Dokumente", "Mit Zusatzindex", number.format(row.withIndex.plan.documentsExamined)],
    ];
    if (mode === "validation") return [
      [row.bikes, "Write", "Ohne Validierung", formatTime(row.withoutValidation.medianMs)],
      [row.bikes, "Write", "Mit Validierung", formatTime(row.withValidation.medianMs)],
    ];
    return [
      [row.bikes, "Statistik je Station", "PostgreSQL", formatTime(row.postgres.medianMs)],
      [row.bikes, "Statistik je Station", "MongoDB", formatTime(row.mongo.medianMs)],
    ];
  });
}

function comparisonTable(run) {
  const section = document.createElement("section");
  section.append(text("h3", modeLabel(run.mode)));
  const group = new Map();
  const columns = new Set();
  for (const [size, operation, variant, value] of reportRows(run)) {
    const key = size + ":" + operation;
    if (!group.has(key)) group.set(key, { size, operation, variants: new Map() });
    group.get(key).variants.set(variant, value);
    columns.add(variant);
  }
  if (run.mode.startsWith("k6-")) section.append(text("p", "Latenz als Median / p95.", "status"));
  const wrap = text("div", "", "table-wrap");
  const table = document.createElement("table");
  const header = table.createTHead().insertRow();
  header.append(...["Fahrräder", "Messwert", ...columns].map((column) => text("th", column)));
  const body = table.createTBody();
  for (const { size, operation, variants } of group.values()) {
    body.insertRow().append(...[number.format(size), operation,
      ...[...columns].map((column) => variants.get(column) ?? "–")].map((value) => text("td", value)));
  }
  wrap.append(table);
  section.append(wrap);
  return section;
}

function showProfile() {
  if (!profile) return;
  const { settings, load, unavailable } = profile;
  const selectedMode = benchmarkModes.value;
  const parts = [];
  if (selectedMode !== "k6-read") {
    parts.push(settings.sizes.map((size) => number.format(size)).join(" / ") + " Fahrräder · "
      + settings.repeats + " Wiederholungen");
  }
  if (selectedMode === "k6-read" || (selectedMode === "all" && !unavailable["k6-read"])) {
    parts.push("k6-Leselast: " + number.format(load.size) + " Fahrräder · " + load.vus
      + " virtuelle Nutzer · " + load.duration + " je Backend");
  }
  status("benchmark-profile", parts.join(" | "));
}

benchmarkModes.addEventListener("change", showProfile);

async function refreshBenchmark() {
  clearTimeout(poll);
  try {
    const { job, unavailable, settings, load } = await api("/api/benchmark");
    profile = { unavailable, settings, load };
    for (const option of benchmarkModes.options) {
      option.disabled = Boolean(unavailable[option.value]);
      option.title = unavailable[option.value] ?? "";
    }
    if (benchmarkModes.selectedOptions[0]?.disabled) benchmarkModes.value = "all";
    showProfile();
    el("run-benchmark").disabled = job?.status === "running";
    if (!job) {
      const reasons = [...new Set(Object.values(unavailable))];
      status("benchmark-status", reasons.length ? "Weitere Varianten: " + reasons.join(" ") : "");
      return;
    }
    const completed = job.runs.filter((run) => run.status === "done");
    const running = job.runs.find((run) => run.status === "running");
    const labels = { pending: "Wartet", running: "Läuft", done: "Fertig", error: "Fehler", skipped: "Übersprungen" };
    el("benchmark-queue").replaceChildren(...job.runs.map((run) => text("li",
      modeLabel(run.mode) + " · " + labels[run.status] + (run.error ? " · " + run.error : ""))));
    const key = job.startedAt + ":" + completed.length;
    if (key !== rendered) {
      el("benchmark-tables").replaceChildren(...completed.map(comparisonTable));
      rendered = key;
    }
    latestReport = completed.length ? job : null;
    el("benchmark-result").hidden = completed.length === 0;
    el("download-report").disabled = job.status === "running";
    if (job.status === "running") {
      status("benchmark-status", running ? modeLabel(running.mode) + " läuft …" : "Benchmark startet …");
      poll = setTimeout(refreshBenchmark, 1000);
    } else {
      const errors = job.runs.filter((run) => run.status === "error").length;
      const skipped = job.runs.filter((run) => run.status === "skipped").length;
      status("benchmark-status", completed.length + " abgeschlossen"
        + (errors ? " · " + errors + " fehlgeschlagen" : "")
        + (skipped ? " · " + skipped + " übersprungen" : ""), errors > 0);
    }
  } catch (error) {
    status("benchmark-status", error.message, true);
    el("run-benchmark").disabled = false;
  }
}

el("benchmark-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  el("run-benchmark").disabled = true;
  try {
    await api("/api/benchmark", "POST", { mode: benchmarkModes.value });
    el("benchmark-result").hidden = true;
    latestReport = null;
    await refreshBenchmark();
  } catch (error) {
    status("benchmark-status", error.message, true);
    el("run-benchmark").disabled = false;
  }
});
el("download-report").addEventListener("click", () => {
  if (!latestReport) return;
  const { mode, startedAt, runs } = latestReport;
  const report = mode === "all" ? latestReport : runs[0].reports.main ?? runs[0].reports;
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "fahrradlab-" + mode + "-" + startedAt.replace(/[:.]/g, "-") + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
for (const tab of document.querySelectorAll(".tab")) {
  tab.addEventListener("click", () => {
    for (const other of document.querySelectorAll(".tab")) {
      const active = tab === other;
      other.setAttribute("aria-pressed", String(active));
      el(other.dataset.view).hidden = !active;
    }
    if (tab.dataset.view === "benchmarks") void refreshBenchmark();
  });
}

void loadBikes();
