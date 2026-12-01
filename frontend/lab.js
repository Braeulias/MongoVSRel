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

function reportRows(mode, report) {
  if (mode === "crud") return report.summary.flatMap((row) => [
    [row.bikes, row.operation, "PostgreSQL", row.postgresMedianMs],
    [row.bikes, row.operation, "MongoDB", row.mongoMedianMs],
  ]);
  if (mode === "referencing" || mode === "cloud") return report.summary.map((row) =>
    [row.bikes, row.operation, mode === "cloud" ? row.location + " · " + row.backend : row.backend, row.medianMs]);
  return report.results.flatMap((row) => {
    if (mode === "index") return [
      [row.bikes, "Find mit Sortierung", "Ohne Zusatzindex", row.withoutIndex.medianMs],
      [row.bikes, "Find mit Sortierung", "Mit Zusatzindex", row.withIndex.medianMs],
    ];
    if (mode === "validation") return [
      [row.bikes, "Write", "Ohne Validierung", row.withoutValidation.medianMs],
      [row.bikes, "Write", "Mit Validierung", row.withValidation.medianMs],
    ];
    return [
      [row.bikes, "Statistik je Station", "PostgreSQL", row.postgres.medianMs],
      [row.bikes, "Statistik je Station", "MongoDB", row.mongo.medianMs],
    ];
  });
}

async function refreshBenchmark() {
  clearTimeout(poll);
  try {
    const { job, postgres, cloud } = await api("/api/benchmark");
    for (const option of el("benchmark-mode").options) {
      option.disabled = option.value === "cloud" ? !cloud : ["crud", "aggregation", "referencing"].includes(option.value) && !postgres;
    }
    if (el("benchmark-mode").selectedOptions[0]?.disabled) el("benchmark-mode").value = "index";
    el("run-benchmark").disabled = job?.status === "running";
    if (!job) {
      status("benchmark-status", postgres ? "" : "MongoDB-Varianten sind verfügbar. Für PostgreSQL setze DATABASE_URL.");
      return;
    }
    if (job.status === "running") {
      status("benchmark-status", "Benchmark läuft …");
      poll = setTimeout(refreshBenchmark, 1000);
    } else if (job.status === "error") {
      status("benchmark-status", job.error, true);
    } else {
      latestReport = job;
      const rows = reportRows(job.mode, job.report).map(([bikes, op, backend, ms]) => {
        const row = document.createElement("tr");
        row.append(text("td", number.format(bikes)), text("td", op), text("td", backend), text("td", time.format(ms)));
        return row;
      });
      el("benchmark-rows").replaceChildren(...rows);
      el("benchmark-result").hidden = false;
      status("benchmark-status", "Benchmark abgeschlossen.");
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
    await api("/api/benchmark", "POST", {
      mode: el("benchmark-mode").value, size: Number(el("benchmark-size").value),
      repeats: Number(el("benchmark-repeats").value),
    });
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
  const url = URL.createObjectURL(new Blob([JSON.stringify(latestReport.report, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "fahrradlab-" + latestReport.mode + "-" + latestReport.startedAt.replace(/[:.]/g, "-") + ".json";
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
