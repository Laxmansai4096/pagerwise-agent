const $ = (selector) => document.querySelector(selector);
const TOKEN_KEY = "pagerwise.accessToken";
const TENANT_KEY = "pagerwise.tenantId";

let postmortemIdempotencyKey = null;
let allIncidents = [];
let selectedDetailIncident = null;

const SCENARIOS = {
  "checkout-redis": {
    id: "INC-2894",
    service: "checkout-api",
    severity: "SEV-2",
    title: "Checkout API latency spike after deploy",
    headline: "p95 latency at 4.8s",
    detail: "5xx error rate rising. RedisConnectionError: max clients reached on pool checkout-prod.",
    errorRate: "12.4% <small>&uarr; 9.8%</small>",
    deploy: "v2.8.14 <small>&middot; 22m ago</small>",
    alert: "Checkout API p95 latency is 4.8s with Redis pool exhaustion and connection timeouts after recent deploy. Log: RedisConnectionError: max clients reached.",
  },
  "orders-postgres": {
    id: "INC-2895",
    service: "orders-db",
    severity: "SEV-1",
    title: "Orders DB lock contention blocking checkout writes",
    headline: "504 timeouts across order creation",
    detail: "FATAL: remaining connection slots are reserved; relation orders waiting on AccessExclusiveLock.",
    errorRate: "24.1% <small>&uarr; 24.0%</small>",
    deploy: "mig-2025.06 <small>&middot; 9m ago</small>",
    alert: "Order creation returning 504 timeouts. Log: FATAL: remaining connection slots are reserved; relation orders waiting on AccessExclusiveLock.",
  },
  "search-oom": {
    id: "INC-2896",
    service: "search-worker",
    severity: "SEV-3",
    title: "Search index lag and worker crash loop",
    headline: "Consumer lag climbing past 45k docs",
    detail: "Container search-worker OOMKilled (exit code 137) during bulk catalog reindex.",
    errorRate: "6.2% <small>&uarr; 5.9%</small>",
    deploy: "reindex-job <small>&middot; 35m ago</small>",
    alert: "Search results are stale and consumer lag is growing after bulk reindex job. Log: container search-worker OOMKilled exit code 137.",
  },
  "auth-tls": {
    id: "INC-2897",
    service: "auth-gateway",
    severity: "SEV-1",
    title: "Auth gateway 502 handshake spike after canary",
    headline: "18% Bad Gateway on token validation",
    detail: "SSL: CERTIFICATE_VERIFY_FAILED unable to get local issuer certificate on upstream mTLS.",
    errorRate: "18.0% <small>&uarr; 17.9%</small>",
    deploy: "v4.12.1-canary <small>&middot; 6m ago</small>",
    alert: "Canary rollout triggered 502 Bad Gateway errors on auth-gateway. Log: SSL CERTIFICATE_VERIFY_FAILED unable to get local issuer certificate.",
  },
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatInlineMarkdown(text) {
  return escapeHtml(text)
    .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

function markdownToHtml(value) {
  const lines = String(value ?? "").split(/\r?\n/);
  const html = [];
  let inCode = false;
  let inList = false;

  const closeList = () => {
    if (inList) {
      html.push("</ul>");
      inList = false;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("```")) {
      closeList();
      if (!inCode) {
        inCode = true;
        html.push("<pre><code>");
      } else {
        inCode = false;
        html.push("</code></pre>");
      }
      continue;
    }
    if (inCode) {
      html.push(`${escapeHtml(rawLine)}\n`);
      continue;
    }
    if (/^###\s+/.test(trimmed)) {
      closeList();
      html.push(`<h4>${formatInlineMarkdown(trimmed.replace(/^###\s+/, ""))}</h4>`);
    } else if (/^##\s+/.test(trimmed)) {
      closeList();
      html.push(`<h3>${formatInlineMarkdown(trimmed.replace(/^##\s+/, ""))}</h3>`);
    } else if (/^[-*]\s+/.test(trimmed)) {
      if (!inList) {
        html.push('<ul class="md-list">');
        inList = true;
      }
      html.push(`<li>${formatInlineMarkdown(trimmed.replace(/^[-*]\s+/, ""))}</li>`);
    } else if (/^\d+\.\s+/.test(trimmed)) {
      closeList();
      const [, num, body] = trimmed.match(/^(\d+)\.\s+(.*)$/);
      html.push(`<div class="md-line"><b>${num}.</b> ${formatInlineMarkdown(body)}</div>`);
    } else if (!trimmed) {
      closeList();
      html.push('<div class="md-gap"></div>');
    } else {
      closeList();
      html.push(`<p class="md-p">${formatInlineMarkdown(rawLine)}</p>`);
    }
  }
  closeList();
  if (inCode) html.push("</code></pre>");
  return html.join("");
}

function tenantId() {
  return sessionStorage.getItem(TENANT_KEY) || "demo-acme";
}

function requestHeaders(input = {}) {
  const headers = new Headers(input);
  headers.set("X-Tenant-ID", tenantId());
  const token = sessionStorage.getItem(TOKEN_KEY);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return headers;
}

async function api(url, options = {}) {
  const response = await fetch(url, { ...options, headers: requestHeaders(options.headers) });
  if (response.status === 401) {
    const dialog = $("#access-dialog");
    if (!dialog.open) dialog.showModal();
    throw new Error("Workspace authentication required. Enter its tenant ID and token.");
  }
  if (!response.ok) {
    let message = "Request failed";
    try {
      message = (await response.json()).detail || message;
    } catch {
      // Keep generic message if response body is not JSON.
    }
    throw new Error(message);
  }
  return response.json();
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  window.setTimeout(() => toast.classList.remove("show"), 3400);
}

function relativeDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "recently";
  const ageHours = (Date.now() - date.getTime()) / 3600000;
  return ageHours < 24
    ? `${Math.max(1, Math.floor(ageHours))}h ago`
    : date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function applyScenario(key) {
  const scenario = SCENARIOS[key];
  if (!scenario) return;
  $("#active-severity").textContent = scenario.severity;
  $("#active-title").textContent = scenario.title;
  $("#active-subtitle").innerHTML = `${escapeHtml(scenario.id)} <span>&middot;</span> ${escapeHtml(scenario.service)} <span>&middot;</span> Synthetic live alert`;
  $("#active-stat").innerHTML = `${escapeHtml(scenario.id)} <small id="active-stat-sub">synthetic alert</small>`;
  $("#summary-headline").textContent = scenario.headline;
  $("#summary-detail").textContent = scenario.detail;
  $("#meta-service").textContent = scenario.service;
  $("#meta-error-rate").innerHTML = scenario.errorRate;
  $("#meta-deploy").innerHTML = scenario.deploy;
  $("#service-input").value = scenario.service;
  $("#alert-input").value = scenario.alert;
}

function openIncidentDetail(incident) {
  selectedDetailIncident = incident;
  $("#detail-eyebrow").textContent = `${incident.id} · ${incident.severity}`;
  $("#detail-title").textContent = incident.title;
  $("#detail-meta").textContent = `${incident.service} · Runbook ${incident.runbook || "Unassigned"} · ${incident.source}`;
  $("#detail-body").innerHTML = `
    <div class="detail-block"><b>Symptoms</b><p>${escapeHtml(incident.symptoms)}</p></div>
    <div class="detail-block"><b>Root cause</b><p>${escapeHtml(incident.root_cause)}</p></div>
    <div class="detail-block"><b>Resolution</b><p>${escapeHtml(incident.resolution)}</p></div>
    <div class="detail-block good"><b>What worked</b><p>${escapeHtml(incident.worked)}</p></div>
    <div class="detail-block warn"><b>What failed</b><p>${escapeHtml(incident.failed || "None recorded")}</p></div>
  `;
  $("#incident-dialog").showModal();
}

function renderIncidents(items) {
  const query = ($("#incident-filter")?.value || "").trim().toLowerCase();
  const filtered = query
    ? items.filter((item) =>
        `${item.id} ${item.title} ${item.service} ${item.runbook} ${item.symptoms} ${item.root_cause}`
          .toLowerCase()
          .includes(query)
      )
    : items;

  $("#incident-count").textContent = String(items.length).padStart(2, "0");
  $("#memory-stat").innerHTML = `${String(items.length).padStart(2, "0")} <small>incident records</small>`;

  const container = $("#incident-list");
  container.innerHTML = filtered.map((incident) => {
    const detail = incident.root_cause || incident.symptoms || "";
    return `<button class="incident-row incident-row-button" type="button" data-incident-id="${escapeHtml(incident.id)}">
      <div class="incident-mark">&#9671;</div>
      <div class="incident-main">
        <b>${escapeHtml(incident.title)}</b>
        <p>${escapeHtml(detail.slice(0, 150))}${detail.length > 150 ? "…" : ""}</p>
        <div class="incident-tags">
          <span class="tag">${escapeHtml(incident.id)}</span>
          <span class="tag">${escapeHtml(incident.service)}</span>
          <span class="tag sev">${escapeHtml(incident.severity)}</span>
          ${incident.runbook ? `<span class="tag rb">${escapeHtml(incident.runbook)}</span>` : ""}
        </div>
      </div>
      <div class="incident-date">${relativeDate(incident.timestamp)}</div>
    </button>`;
  }).join("") || '<div class="loading-row">No matching incidents found for this filter.</div>';

  container.querySelectorAll("[data-incident-id]").forEach((button) => {
    button.addEventListener("click", () => {
      const found = allIncidents.find((x) => x.id === button.dataset.incidentId);
      if (found) openIncidentDetail(found);
    });
  });
}

function renderRunbooks(runbooks) {
  $("#runbook-stat").innerHTML = `${String(runbooks.length).padStart(2, "0")} <small>with outcomes</small>`;
  $("#runbook-list").innerHTML = runbooks.map((rb) => {
    const worked = rb.worked_notes[0] || "No recorded successful step yet.";
    const failed = rb.failed_notes[0] || "No failed mitigation flagged.";
    return `<div class="runbook-card">
      <div class="runbook-head">
        <b>${escapeHtml(rb.runbook)}</b>
        <span class="tag">${rb.incident_count} incident${rb.incident_count === 1 ? "" : "s"}</span>
      </div>
      <div class="runbook-services">${escapeHtml(rb.services.join(" · "))}</div>
      <div class="runbook-note good"><span>WORKED</span>${escapeHtml(worked)}</div>
      <div class="runbook-note warn"><span>AVOID</span>${escapeHtml(failed)}</div>
    </div>`;
  }).join("") || '<div class="loading-row">No runbooks recorded yet.</div>';
}

function renderLessons(data) {
  $("#lessons-source").textContent = `${data.source} · ${data.incident_count} incidents · ${data.reflect_ms}ms${data.cache_hit ? " (cached)" : ""}`;
  $("#lessons-body").innerHTML = markdownToHtml(data.lessons_text);
}

function renderEvidence(memories, backend) {
  $("#evidence-count").textContent = memories.length;
  $("#memory-source-label").textContent = backend === "hindsight"
    ? "Retrieved from the tenant's Hindsight bank"
    : backend === "local demo"
      ? "Local synthetic incident store; not Hindsight"
      : "Historical memory was disabled for this comparison";

  if (!memories.length) {
    $("#evidence-list").innerHTML = `<div class="empty-evidence">
      <div class="empty-glyph">&#8981;</div><b>No incident memories retrieved</b>
      <span>Do not apply a historical fix without matching evidence.</span></div>`;
    return;
  }

  $("#evidence-list").innerHTML = memories.map((memory, index) => {
    const text = memory.text || "";
    const incident = text.match(/Incident ID:\s*(INC-[A-Z0-9-]+)/);
    const title = text.match(/Title:\s*([^\n]+)/);
    const heading = memory.id || incident?.[1] || `Memory ${index + 1}`;
    const subheading = title?.[1] || "Retrieved incident";
    return `<div class="evidence-item">
      <div class="evidence-item-top">
        <b>${escapeHtml(heading)} &middot; ${escapeHtml(subheading)}</b>
        <span class="match-score">${Math.round((memory.relevance || 0) * 100)}% MATCH</span>
      </div>
      <p>${escapeHtml(text.slice(0, 420))}${text.length > 420 ? "…" : ""}</p>
      <span class="source-pill">${escapeHtml(memory.type || "incident")} &middot; ${escapeHtml(memory.relevance_kind || "term overlap")} &middot; ${escapeHtml(memory.source || backend)}</span>
    </div>`;
  }).join("");
}

function renderAnalysis(result, baseline = null) {
  const panel = $("#analysis-result");
  panel.classList.remove("hidden");
  const timings = result.timings_ms || { recall: 0, llm: 0, total: 0 };
  const dlpTag = result.redacted_count
    ? ` · <span class="dlp-badge">DLP redacted ${result.redacted_count} secret${result.redacted_count === 1 ? "" : "s"}</span>`
    : "";

  const evidenceResult = `
    <section class="comparison-column">
      <div class="compare-label">WITH INCIDENT MEMORY</div>
      ${markdownToHtml(result.answer)}
      <div class="analysis-foot">${escapeHtml(result.memory_backend)} &middot; ${result.memories.length} memories &middot; ${escapeHtml(result.confidence)} confidence</div>
    </section>`;
  const baselineResult = baseline ? `
    <section class="comparison-column baseline-column">
      <div class="compare-label">WITHOUT MEMORY</div>
      ${markdownToHtml(baseline.answer)}
      <div class="analysis-foot">No incident evidence supplied &middot; ${escapeHtml(baseline.model)}</div>
    </section>` : "";

  panel.innerHTML = `<h3>&#10035; ${baseline ? "Memory comparison" : "Recommended next steps"}</h3>
    <div class="compare-grid ${baseline ? "has-baseline" : ""}">${evidenceResult}${baselineResult}</div>
    <div class="analysis-foot gateway-foot">${escapeHtml(result.model)} &middot; ${result.recall_cache_hit ? "Recall cache hit" : `Recall ${timings.recall}ms`} &middot; ${result.llm_cache_hit ? "Answer cache hit" : `LLM ${timings.llm}ms · Est. $${Number(result.estimated_cost_usd).toFixed(6)}`}${dlpTag}</div>`;
}

async function loadWorkspace() {
  try {
    const [status, incidents, runbooks, lessons] = await Promise.all([
      api("/api/status"),
      api("/api/incidents"),
      api("/api/runbooks"),
      api("/api/lessons"),
    ]);
    allIncidents = incidents;
    renderIncidents(incidents);
    renderRunbooks(runbooks);
    renderLessons(lessons);

    const memoryState = status.memory_backend === "hindsight"
      ? (status.hindsight_sdk_installed ? status.memory_health : "SDK missing")
      : "Local demo";
    $("#side-memory").textContent = memoryState;
    $("#side-llm").textContent = status.llm_backend === "local evidence mode" ? "Local mode" : "Gateway ready";
    $("#side-cache").textContent = `${status.cache_ttl_seconds}s TTL`;
    $("#model-label").textContent = status.llm_backend;
    $("#cache-window").textContent = `${status.cache_ttl_seconds} seconds`;
    $("#memory-source-label").textContent = status.memory_backend === "hindsight"
      ? `Hindsight ${memoryState}`
      : "Local demo data; configure Hindsight for persistent memory";
    $("#workspace-name-text").textContent = tenantId();
    $("#access-button").textContent = `${tenantId()} workspace`;
    if (status.memory_backend === "hindsight") $("#seed-demo").classList.remove("hidden");
    await updateCache();
  } catch (error) {
    showToast(error.message);
  }
}

async function updateCache() {
  try {
    const stats = await api("/api/cache");
    const total = stats.hits + stats.misses;
    const rate = total ? Math.round((stats.hits / total) * 100) : 0;
    $("#cache-rate").textContent = `${rate}% · ${stats.hits} hits`;
    $("#savings-stat").textContent = `$${Number(stats.estimated_cost_avoided_usd).toFixed(4)}`;
  } catch {
    // Ignore transient errors while auth dialog handles unauthorized state.
  }
}

async function requestAnalysis(useMemory, compare = false) {
  const service = $("#service-input").value.trim();
  const alert = $("#alert-input").value.trim();
  if (service.length < 2 || alert.length < 8) {
    showToast("Enter a service name and a few alert details first.");
    return;
  }

  const analyzeBtn = $("#analyze-button");
  const compareBtn = $("#compare-button");
  analyzeBtn.disabled = true;
  compareBtn.disabled = true;
  analyzeBtn.textContent = compare ? "Comparing responses…" : "Searching incident memory…";
  $("#analysis-meta").textContent = compare
    ? "Comparing evidence-backed and stateless responses…"
    : "Recalling related incidents and building a grounded plan…";
  $("#confidence").textContent = "WORKING";
  $("#recall-state").textContent = useMemory ? "SEARCHING" : "SKIPPED";
  $("#reason-state").textContent = "WAITING";

  try {
    const payload = { service, alert, use_memory: useMemory };
    const result = await api("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    let baseline = null;
    if (compare) {
      baseline = await api("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, use_memory: false }),
      });
    }
    renderEvidence(result.memories, result.memory_backend);
    renderAnalysis(result, baseline);
    $("#analysis-meta").textContent = `${result.memories.length} memories · ${result.model}`;
    $("#confidence").textContent = `${result.confidence.toUpperCase()} CONFIDENCE`;
    $("#recall-state").textContent = useMemory ? "COMPLETE" : "SKIPPED";
    $("#reason-state").textContent = "GROUNDED";
    $("#recall-state").classList.toggle("done", useMemory);
    $("#reason-state").classList.add("done");
    const dlpMsg = result.redacted_count ? ` (${result.redacted_count} secret redacted)` : "";
    showToast((compare ? "Memory comparison complete" : "Investigation complete") + dlpMsg);
    await updateCache();
  } catch (error) {
    $("#analysis-meta").textContent = "Investigation could not complete";
    showToast(error.message);
  } finally {
    analyzeBtn.disabled = false;
    compareBtn.disabled = false;
    analyzeBtn.innerHTML = '<span class="button-sparkle">&#10035;</span> Investigate with memory <span>&rarr;</span>';
  }
}

$("#analyze-button").addEventListener("click", () => requestAnalysis(true));
$("#compare-button").addEventListener("click", () => requestAnalysis(true, true));
$("#scenario-select").addEventListener("change", (event) => applyScenario(event.target.value));
$("#incident-filter").addEventListener("input", () => renderIncidents(allIncidents));
$("#refresh-lessons").addEventListener("click", async () => {
  const button = $("#refresh-lessons");
  button.disabled = true;
  try {
    const data = await api("/api/lessons");
    renderLessons(data);
    showToast(`Lessons refreshed (${data.source})`);
  } catch (error) {
    showToast(error.message);
  } finally {
    button.disabled = false;
  }
});

document.querySelectorAll(".suggestion").forEach((button) => {
  button.addEventListener("click", () => {
    if (button.dataset.service) $("#service-input").value = button.dataset.service;
    $("#alert-input").value = button.dataset.query;
    requestAnalysis(true);
  });
});

$("#new-incident").addEventListener("click", () => {
  $("#active-severity").textContent = "NEW";
  $("#active-title").textContent = "New incident investigation";
  $("#active-subtitle").innerHTML = "UNASSIGNED <span>&middot;</span> custom alert <span>&middot;</span> Ready for input";
  $("#summary-headline").textContent = "Paste an alert or error log below";
  $("#summary-detail").textContent = "Pagerwise will redact sensitive tokens, recall matching incidents, and propose safe checks.";
  $("#service-input").value = "";
  $("#alert-input").value = "";
  $("#analysis-result").classList.add("hidden");
  $("#service-input").focus();
});

const postmortemDialog = $("#postmortem-dialog");
function openPostmortemModal(prefillFromActive) {
  const form = $("#postmortem-form");
  postmortemIdempotencyKey = null;
  if (prefillFromActive) {
    form.elements.service.value = $("#service-input").value.trim() || "checkout-api";
    form.elements.symptoms.value = $("#alert-input").value.trim() || form.elements.symptoms.value;
    form.elements.title.value = $("#active-title").textContent || form.elements.title.value;
  }
  postmortemDialog.showModal();
}

$("#postmortem-button").addEventListener("click", () => openPostmortemModal(false));
$("#resolve-button").addEventListener("click", () => {
  showToast("Capture the resolution as a postmortem to teach Pagerwise.");
  openPostmortemModal(true);
});

$("#postmortem-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('[type="submit"]');
  postmortemIdempotencyKey ||= crypto.randomUUID();
  submit.disabled = true;
  try {
    const response = await api("/api/postmortem", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": postmortemIdempotencyKey,
      },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    postmortemDialog.close();
    postmortemIdempotencyKey = null;
    await loadWorkspace();
    $("#analysis-meta").textContent = `${response.id} retained · memory cache cleared`;
    $("#retain-state").textContent = "RETAINED";
    $("#retain-state").classList.add("done");
    const dlpMsg = response.redacted_count ? ` (${response.redacted_count} secrets redacted)` : "";
    showToast(`${response.id} retained in ${response.memory_backend} memory${dlpMsg}`);
  } catch (error) {
    showToast(error.message);
  } finally {
    submit.disabled = false;
  }
});

$("#seed-demo").addEventListener("click", async () => {
  const button = $("#seed-demo");
  button.disabled = true;
  button.textContent = "Retaining synthetic samples…";
  try {
    const response = await api("/api/seed", { method: "POST" });
    showToast(response.message);
    button.classList.add("hidden");
    await loadWorkspace();
  } catch (error) {
    showToast(error.message);
    button.disabled = false;
    button.textContent = "+ Load synthetic sample memories";
  }
});

$("#detail-investigate").addEventListener("click", () => {
  if (!selectedDetailIncident) return;
  $("#service-input").value = selectedDetailIncident.service;
  $("#alert-input").value = selectedDetailIncident.symptoms;
  $("#active-title").textContent = selectedDetailIncident.title;
  $("#active-severity").textContent = selectedDetailIncident.severity;
  $("#active-subtitle").innerHTML = `${escapeHtml(selectedDetailIncident.id)} <span>&middot;</span> ${escapeHtml(selectedDetailIncident.service)} <span>&middot;</span> Loaded from history`;
  $("#incident-dialog").close();
  requestAnalysis(true);
});

$("#help-button").addEventListener("click", () => $("#help-dialog").showModal());

const accessDialog = $("#access-dialog");
$("#access-button").addEventListener("click", () => {
  const form = $("#access-form");
  form.elements.tenant.value = tenantId();
  form.elements.token.value = sessionStorage.getItem(TOKEN_KEY) || "";
  accessDialog.showModal();
});
$("#access-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const tenant = form.elements.tenant.value.trim();
  const token = form.elements.token.value;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,63}$/.test(tenant)) {
    showToast("Tenant ID must be 2–64 letters, numbers, underscores, or hyphens.");
    return;
  }
  sessionStorage.setItem(TENANT_KEY, tenant);
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
  accessDialog.close();
  loadWorkspace();
});

document.querySelectorAll(".close-dialog").forEach((button) => {
  button.addEventListener("click", () => button.closest("dialog").close());
});

$("#today-label").textContent = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
}).format(new Date()).toUpperCase();

loadWorkspace();
window.setInterval(updateCache, 15000);
