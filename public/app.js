const kpiGrid = document.getElementById("kpi-grid");
const reportsBody = document.getElementById("reports-table-body");
const fmt = new Intl.NumberFormat("ru-RU");
let regionGeoJSON;
let activityMap;
let trendChart;
let picketMap;
let posterMap;
let apmMap;
let mailboxMap;
let smallMap;
let contactsMap;
let operationsMap;
let activityDashboardLayerGroups = null;
let operationsMapLayerGroups = null;
let operationsShiftFocusIndex = {};
let picketMarkersLayer;
let posterPreviewLayer;
let posterBuildingsLayer;
let apmMarkersLayer;
let mailboxPreviewLayer;
let mailboxBuildingsLayer;
let smallMarkersLayer;
let contactsPreviewLayer;
let selectedTaskDate = new Date().toISOString().slice(0, 10);
let taskCalendarOffset = 0;
let selectedPlanningDate = new Date().toISOString().slice(0, 10);
let planningCalendarOffset = 0;
let selectedPlanningCity = "all";
let latestShifts = [];
let latestReports = [];
let latestUsers = [];
let latestSupportMessages = [];
let supportChatSelectedThreadId = null;
let autoRefreshTimer;
let currentViewName = "dashboard";
let dashboardPeriod = "day";
let selectedDashboardCity = "all";
let latestDashboard = {};

// Reference city centers for aggregating activity index in Vologda region.
const DASHBOARD_ACTIVITY_CITY_POINTS = [
  { city: "Вытегра", lat: 61.01, lng: 36.45 },
  { city: "Кириллов", lat: 59.86, lng: 38.37 },
  { city: "Белозерск", lat: 60.03, lng: 37.8 },
  { city: "Череповец", lat: 59.13, lng: 37.91 },
  { city: "Вологда", lat: 59.22, lng: 39.89 },
  { city: "Сокол", lat: 59.46, lng: 40.12 },
  { city: "Грязовец", lat: 58.88, lng: 40.25 },
  { city: "Тотьма", lat: 59.97, lng: 42.76 },
  { city: "Никольск", lat: 59.53, lng: 45.46 },
  { city: "Великий Устюг", lat: 60.76, lng: 46.3 }
];

const DASHBOARD_PERIOD_STORAGE_KEY = "settings.dashboardPeriod";
const DASHBOARD_PERIOD_URL_PARAM = "period";
const DASHBOARD_CITY_STORAGE_KEY = "settings.dashboardCity";
const PLAN_TARGETS_STORAGE_KEY = "settings.planTargets";
const PLAN_PERIOD_STORAGE_KEY = "settings.planPeriod";
const PLAN_CITY_STORAGE_KEY = "settings.planCity";
const PLANNING_TASK_TYPES = [
  "picket",
  "poster_pasting",
  "apm_distribution",
  "mailbox_distribution",
  "small_tasks",
  "contacts_collection"
];
const DASHBOARD_PLAN_TASK_TYPES = [
  "picket",
  "apm_distribution",
  "poster_pasting",
  "small_tasks",
  "mailbox_distribution",
  "contacts_collection"
];
const APARTMENTS_PER_ENTRANCE_ESTIMATE = 18;
const BUILDINGS_OVERLAY_CACHE = new Map();
const VOLOGDA_FALLBACK_BOUNDS = [
  [58.0, 35.0],
  [61.8, 46.5]
];

const picketState = { points: [] };
const posterState = {
  zones: [],
  activeZoneIndex: 0,
  realStatsByZone: [],
  statsKeyByZone: [],
  pendingZoneStatRid: [],
  zoneStatNonce: 0
};
const apmState = { points: [] };
const mailboxState = {
  zones: [],
  activeZoneIndex: 0,
  realStatsByZone: [],
  statsKeyByZone: [],
  pendingZoneStatRid: [],
  zoneStatNonce: 0
};
const smallState = { points: [] };
const contactsState = {
  zones: [],
  activeZoneIndex: 0
};

function readWorkersInput(elementId) {
  const raw = Number(document.getElementById(elementId)?.value);
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 1;
}

function nearestDashboardCityName(lat, lng) {
  let nearest = DASHBOARD_ACTIVITY_CITY_POINTS[0];
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const city of DASHBOARD_ACTIVITY_CITY_POINTS) {
    const dLat = city.lat - Number(lat || 0);
    const dLng = city.lng - Number(lng || 0);
    const distanceSq = dLat * dLat + dLng * dLng;
    if (distanceSq < bestDistance) {
      bestDistance = distanceSq;
      nearest = city;
    }
  }
  return nearest?.city || "—";
}

function fitMapToVologda(mapInstance, padding = [10, 10]) {
  if (!mapInstance) return;
  mapInstance.fitBounds(VOLOGDA_FALLBACK_BOUNDS, { padding });
}

function dashboardCityForShift(shift) {
  const firstPoint = Array.isArray(shift?.points) ? shift.points[0] : null;
  if (!firstPoint) return "—";
  return nearestDashboardCityName(firstPoint.lat, firstPoint.lng);
}

function updateWorkerPointsTaskStats(statsElId, pointsLen, maxWorkers, nounPhrase) {
  const el = document.getElementById(statsElId);
  if (!el) return;
  if (pointsLen === 0) {
    el.textContent = `Отметьте на карте ${maxWorkers} точек — по одной на каждого исполнителя (${nounPhrase}).`;
    return;
  }
  if (pointsLen < maxWorkers) {
    el.textContent = `Точек: ${pointsLen} из ${maxWorkers}. Клик по карте добавляет следующую (${nounPhrase}).`;
    return;
  }
  el.textContent = `Готово: ${maxWorkers} точек (${nounPhrase}). Можно очистить и расставить заново.`;
}

function polygonsForShiftZoneDisplay(shift) {
  if (Array.isArray(shift.areaPolygons) && shift.areaPolygons.length > 0) {
    const list = shift.areaPolygons.filter((p) => Array.isArray(p) && p.length >= 3);
    if (list.length > 0) return list;
  }
  if (shift.areaPolygon?.length >= 3) return [shift.areaPolygon];
  return [];
}

function invalidateTaskBuilderMaps() {
  picketMap?.invalidateSize();
  posterMap?.invalidateSize();
  apmMap?.invalidateSize();
  mailboxMap?.invalidateSize();
  smallMap?.invalidateSize();
  contactsMap?.invalidateSize();
}

function setLoading(on) {
  const el = document.getElementById("global-loading");
  if (el) el.classList.toggle("hidden", !on);
}

function canModerate() {
  const role = getCurrentRole();
  return role === "admin" || role === "moderator";
}

function workerCellHtml(workerId) {
  const user = latestUsers.find((item) => item.id === workerId);
  if (user?.avatarUrl && user?.fullName) {
    return `<span class="activist-cell"><img src="${user.avatarUrl}" alt="" />${user.fullName}</span>`;
  }
  return workerId;
}

async function moderateReport(reportId, status) {
  const res = await fetch(`/api/reports/${reportId}/moderate`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status })
  });
  await res.json().catch(() => null);
  if (!res.ok) throw new Error("Не удалось выполнить модерацию");
  await loadData();
}

function shiftOfReport(shifts, report) {
  return shifts.find((shift) => shift.id === report.shiftId);
}

function cityFromAddress(address) {
  if (typeof address !== "string") return "—";
  const normalized = address.trim();
  if (!normalized) return "—";
  return normalized.split(",")[0].trim() || normalized;
}

function statusBadge(status) {
  if (status === "approved") return '<span class="badge approved">Зачтено</span>';
  if (status === "rejected") return '<span class="badge rejected">Отклонено</span>';
  return '<span class="badge pending">На модерации</span>';
}

function pct(part, total) {
  if (!total) return 0;
  return Math.min(100, Math.round((part / total) * 100));
}

function setBar(id, value) {
  const el = document.getElementById(id);
  if (el) el.style.width = `${value}%`;
}



function navigateToView(viewName) {
  if (typeof window.__showView === "function") window.__showView(viewName);
}

function applyDashboardAction(action) {
  if (!action) return;
  const [kind, param] = action.split(":");
  if (kind === "view") {
    navigateToView(param);
    return;
  }
  if (kind === "reports") {
    navigateToView("reports");
    const statusEl = document.getElementById("reports-status-filter");
    const typeEl = document.getElementById("reports-type-filter");
    if (statusEl) {
      if (param === "pending" || param === "approved" || param === "rejected") statusEl.value = param;
      else if (param === "all") statusEl.value = "all";
    }
    if (typeEl && param && param.startsWith("type-")) {
      typeEl.value = param.slice(5);
    }
    renderReportsView(latestShifts, latestReports);
    return;
  }
  if (kind === "checks") {
    navigateToView("checks");
    if (param === "suspicious") {
      const cb = document.getElementById("checks-queue-suspicious-only");
      if (cb instanceof HTMLInputElement) cb.checked = true;
      applyChecksQueueFilters();
    }
    return;
  }
  if (kind === "map") {
    navigateToView("map");
    if (param && param.startsWith("type-")) {
      const typeSel = document.getElementById("operations-map-type-filter");
      if (typeSel instanceof HTMLSelectElement) {
        typeSel.value = param.slice(5);
        localStorage.setItem("settings.operationsMapTypeFilter", typeSel.value);
        renderOperationsMap(latestShifts, latestReports);
      }
    }
    return;
  }
  if (kind === "planning") navigateToView("planning");
}

function applyChecksKpiAction(action) {
  if (action === "pending") {
    navigateToView("checks");
    return;
  }
  if (action === "rejected" || action === "approved") {
    navigateToView("reports");
    const statusEl = document.getElementById("reports-status-filter");
    if (statusEl instanceof HTMLSelectElement) statusEl.value = action;
    renderReportsView(latestShifts, latestReports);
    return;
  }
  if (action === "suspicious") {
    navigateToView("checks");
    const cb = document.getElementById("checks-queue-suspicious-only");
    if (cb instanceof HTMLInputElement) cb.checked = true;
    applyChecksQueueFilters();
  }
}


function showToast(message, kind = "info") {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.remove("toast-success", "toast-error", "toast-info");
  toast.classList.add(kind === "success" ? "toast-success" : kind === "error" ? "toast-error" : "toast-info");
  toast.classList.add("show");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toast.classList.remove("show"), 2800);
}

function setApiStatus(state) {
  const el = document.getElementById("api-status");
  if (!el) return;
  el.dataset.status = state;
  if (state === "ok") el.title = "Сервер отвечает";
  else if (state === "error") el.title = "Нет связи с API или ошибка загрузки";
  else el.title = "Загрузка…";
}

function syncSidebarRole(role) {
  const el = document.getElementById("sidebar-role-text");
  if (!el) return;
  const labels = {
    admin: "Администратор",
    moderator: "Модератор",
    operator: "Оператор",
    worker: "Исполнитель"
  };
  el.textContent = labels[role] || labels.admin;
}

function toLocalYMD(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getDashboardYMDRange() {
  const now = new Date();
  let end = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let start = new Date(end);
  if (dashboardPeriod === "week") {
    const day = end.getDay(); // 0=Sun, 1=Mon, ... 6=Sat
    const deltaToMonday = day === 0 ? 6 : day - 1;
    start.setDate(end.getDate() - deltaToMonday);
    end.setDate(start.getDate() + 6);
  } else if (dashboardPeriod === "month") {
    start = new Date(end.getFullYear(), end.getMonth(), 1);
    end = new Date(end.getFullYear(), end.getMonth() + 1, 0);
  }
  return { start: toLocalYMD(start), end: toLocalYMD(end) };
}

function parseDashboardPeriod(raw) {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (value === "day" || value === "week" || value === "month") return value;
  return null;
}

function readInitialDashboardPeriod() {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = parseDashboardPeriod(params.get(DASHBOARD_PERIOD_URL_PARAM));
  if (fromUrl) {
    localStorage.setItem(DASHBOARD_PERIOD_STORAGE_KEY, fromUrl);
    return fromUrl;
  }
  return parseDashboardPeriod(localStorage.getItem(DASHBOARD_PERIOD_STORAGE_KEY)) || "day";
}

function syncDashboardPeriodURL() {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set(DASHBOARD_PERIOD_URL_PARAM, dashboardPeriod);
    history.replaceState({}, "", url.toString());
  } catch (_err) {
    /* file:// или недоступный URL */
  }
}

function applyDashboardPeriodButtons() {
  document.querySelectorAll("[data-dash-period]").forEach((el) => {
    el.classList.toggle("active", el.getAttribute("data-dash-period") === dashboardPeriod);
  });
}

function setDashboardPeriod(next, options = {}) {
  const { redraw = true } = options;
  const p = parseDashboardPeriod(next) || "day";
  dashboardPeriod = p;
  localStorage.setItem(DASHBOARD_PERIOD_STORAGE_KEY, p);
  syncDashboardPeriodURL();
  applyDashboardPeriodButtons();
  if (redraw && (latestReports.length || latestShifts.length)) {
    renderDashboardPeriodViews(latestShifts, latestReports);
  }
}

function setupDashboardRegionFilter() {
  const select = document.getElementById("dash-region-select");
  if (!(select instanceof HTMLSelectElement)) return;
  const cities = DASHBOARD_ACTIVITY_CITY_POINTS.map((item) => item.city);
  select.innerHTML = [
    '<option value="all">Вся область</option>',
    ...cities.map((city) => `<option value="${escapeHtml(city)}">${escapeHtml(city)}</option>`)
  ].join("");
  const saved = localStorage.getItem(DASHBOARD_CITY_STORAGE_KEY);
  if (saved && (saved === "all" || cities.includes(saved))) {
    selectedDashboardCity = saved;
  } else {
    selectedDashboardCity = "all";
  }
  select.value = selectedDashboardCity;
  select.addEventListener("change", () => {
    selectedDashboardCity = select.value || "all";
    localStorage.setItem(DASHBOARD_CITY_STORAGE_KEY, selectedDashboardCity);
    if (latestReports.length || latestShifts.length) {
      renderDashboardPeriodViews(latestShifts, latestReports);
      requestAnimationFrame(() => {
        focusDashboardCityOnActivityMap();
      });
    }
  });
}

function focusDashboardCityOnActivityMap() {
  if (!activityMap) return;
  if (selectedDashboardCity === "all") {
    fitDashboardActivityMapToVisible();
    return;
  }
  const cityPoint = DASHBOARD_ACTIVITY_CITY_POINTS.find((item) => item.city === selectedDashboardCity);
  if (!cityPoint) {
    fitDashboardActivityMapToVisible();
    return;
  }
  // Hard focus on selected city with stable zoom.
  const targetZoom = Math.max(8, Math.min(activityMap.getZoom() || 8, 9));
  activityMap.setView([cityPoint.lat, cityPoint.lng], targetZoom, { animate: true });
}

function filterReportsForDashboard(reports) {
  const { start, end } = getDashboardYMDRange();
  return reports.filter((r) => {
    const d = r.createdAtISO.slice(0, 10);
    return d >= start && d <= end;
  });
}

function formatDashboardRangeLabel() {
  const { start, end } = getDashboardYMDRange();
  const parse = (ymd) => {
    const [y, m, d] = ymd.split("-").map(Number);
    return new Date(y, m - 1, d);
  };
  const a = parse(start).toLocaleDateString("ru-RU", { day: "2-digit", month: "short", year: "numeric" });
  const b = parse(end).toLocaleDateString("ru-RU", { day: "2-digit", month: "short", year: "numeric" });
  return start === end ? a : `${a} — ${b}`;
}

function dashboardPeriodHumanLabel() {
  if (dashboardPeriod === "day") return "сегодня";
  if (dashboardPeriod === "week") return "за 7 дней";
  if (dashboardPeriod === "month") return "за 30 дней";
  return "за выбранный период";
}

function syncActivityMapTexts() {
  const titleEl = document.querySelector(".activity-map-panel .dash-panel-title");
  const hintEl = document.querySelector(".activity-map-panel .activity-map-hint");
  const mapEl = document.getElementById("activity-map");
  if (titleEl) titleEl.textContent = "КАРТА АКТИВНОСТИ";
  if (hintEl) hintEl.textContent = "Индекс выполнения по точкам Вологодской области.";
  if (mapEl) mapEl.setAttribute("aria-label", `Карта активности ${dashboardPeriodHumanLabel()}`);
}

function reportIdCellHtml(reportId) {
  const idStr = String(reportId);
  const safe = idStr.replace(/"/g, "&quot;");
  const short = escapeHtml(idStr.slice(0, 8));
  return `<span class="report-id-short">${short}</span><button type="button" class="btn-id-copy" data-copy-report="${safe}" title="Копировать полный ID">⎘</button>`;
}

async function copyReportId(reportId) {
  try {
    await navigator.clipboard.writeText(reportId);
    showToast("ID скопирован в буфер", "success");
  } catch (_err) {
    showToast("Не удалось скопировать ID", "error");
  }
}

function getCurrentRole() {
  return localStorage.getItem("settings.role") || "admin";
}

function pickDefaultActorUserId() {
  const role = getCurrentRole();
  if (!latestUsers.length) {
    if (role === "worker") return "u-worker-1";
    if (role === "moderator") return "u-moderator-1";
    if (role === "operator") return "u-operator-1";
    return "u-admin-1";
  }
  const worker = latestUsers.find((u) => u.role === "worker");
  const mod = latestUsers.find((u) => u.role === "moderator");
  const op = latestUsers.find((u) => u.role === "operator");
  const admin = latestUsers.find((u) => u.role === "admin");
  if (role === "worker") return worker?.id || latestUsers[0].id;
  if (role === "moderator") return mod?.id || admin?.id || latestUsers[0].id;
  if (role === "operator") return op?.id || admin?.id || latestUsers[0].id;
  return admin?.id || latestUsers[0].id;
}

function getActorUserId() {
  const saved = localStorage.getItem("settings.actorUserId");
  if (saved && latestUsers.length && latestUsers.some((u) => u.id === saved)) return saved;
  return pickDefaultActorUserId();
}

function getActorUser() {
  const id = getActorUserId();
  return latestUsers.find((u) => u.id === id);
}

function updateSessionMeta() {
  const node = document.getElementById("session-meta");
  if (!node) return;
  const roleLabels = {
    admin: "Админ",
    moderator: "Модератор",
    operator: "Оператор",
    worker: "Исполнитель"
  };
  const actor = latestUsers.find((u) => u.id === getActorUserId());
  const actorBit = actor?.fullName ? ` · ${actor.fullName}` : "";
  node.textContent = `${roleLabels[getCurrentRole()] || "Пользователь"}${actorBit} · ${new Date().toLocaleString(
    "ru-RU"
  )}`;
}

function populateActorUserSelect() {
  const sel = document.getElementById("settings-actor-user");
  if (!(sel instanceof HTMLSelectElement)) return;
  sel.innerHTML = latestUsers
    .map(
      (u) =>
        `<option value="${u.id}">${escapeHtml(u.fullName)} — ${escapeHtml(roleLabelRu(u.role))}</option>`
    )
    .join("");
  const preferred = localStorage.getItem("settings.actorUserId");
  let next =
    preferred && latestUsers.some((u) => u.id === preferred) ? preferred : pickDefaultActorUserId();
  if (!latestUsers.some((u) => u.id === next)) next = latestUsers[0]?.id || pickDefaultActorUserId();
  sel.value = next;
  localStorage.setItem("settings.actorUserId", next);
}

function dashKpiSparkSvg(kind) {
  const d =
    kind === "down"
      ? "M1.5 3.5 L6 7 10.5 9.5 15 11 20.5 12.5"
      : kind === "flat"
        ? "M1.5 7.5 H20.5"
        : "M1.5 12 L6 9.5 10.5 7 15 4.5 20.5 2.5";
  return `<svg class="dash-kpi__spark" viewBox="0 0 22 14" width="48" height="22" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function buildDashboardKpiCards(dashReports, dashShifts) {
  const workers = new Set(dashReports.map((r) => r.workerId));
  const shiftById = Object.fromEntries(dashShifts.map((shift) => [shift.id, shift]));
  const byType = (taskType, approvedOnly = false) =>
    dashReports.filter((report) => {
      const shift = shiftById[report.shiftId];
      if (!shift || shift.taskType !== taskType) return false;
      if (!approvedOnly) return true;
      return report.status === "approved";
    });
  const picketsTotal = byType("picket").length;
  const apmApprovedUnits = byType("apm_distribution", true).reduce((acc, report) => acc + report.approvedUnits, 0);
  const posterTotal = byType("poster_pasting").length;
  const smallTotal = byType("small_tasks").length;
  const reportsTotal = dashReports.length;
  const pendingInRange = dashReports.filter((r) => r.status === "pending").length;
  const payoutHint =
    latestDashboard && typeof latestDashboard.totalPayout === "number"
      ? ` · выплаты ~${fmt.format(latestDashboard.totalPayout)} ₽`
      : "";
  const rows = [
    {
      title: "ВСЕГО АКТИВИСТОВ",
      value: fmt.format(workers.size),
      note: `уникальных за ${dashboardPeriodHumanLabel()}${payoutHint ? "" : ""}`,
      icon: "👥",
      tone: "green",
      spark: workers.size > 0 ? "up" : "flat",
      action: "view:users"
    },
    {
      title: "ВСЕГО ПИКЕТОВ",
      value: fmt.format(picketsTotal),
      note: `${fmt.format(reportsTotal)} отчётов · ${pendingInRange} на модерации`,
      icon: "⚑",
      tone: "blue",
      spark: picketsTotal > 0 ? "up" : "flat",
      action: "reports:type-picket"
    },
    {
      title: "РАЗДАНО АПМ",
      value: fmt.format(apmApprovedUnits),
      note: "зачтено единиц за период",
      icon: "🗂",
      tone: "purple",
      spark: apmApprovedUnits > 0 ? "up" : "flat",
      action: "reports:type-apm_distribution"
    },
    {
      title: "РАСКЛЕЙКА",
      value: fmt.format(posterTotal),
      note: "отчётов по расклейке",
      icon: "🗞",
      tone: "orange",
      spark: posterTotal > 0 ? "up" : "flat",
      action: "reports:type-poster_pasting"
    },
    {
      title: "МАЛЫЕ ДЕЛА",
      value: fmt.format(smallTotal),
      note: `${dashboardPeriodHumanLabel()}${payoutHint}`,
      icon: "🛠",
      tone: "teal",
      spark: smallTotal > 0 ? "up" : "flat",
      action: "reports:type-small_tasks"
    }
  ];
  return rows.map((row) => [
    row.title,
    row.value,
    row.note,
    row.icon,
    row.tone,
    row.spark,
    row.action
  ]);
}


function renderReportsSummary(reports) {
  const el = document.getElementById("reports-summary-kpis");
  if (!el) return;
  const pending = reports.filter((r) => r.status === "pending").length;
  const approved = reports.filter((r) => r.status === "approved").length;
  const rejected = reports.filter((r) => r.status === "rejected").length;
  const suspicious = reports.filter((r) => r.suspicious).length;
  const units = reports.reduce((acc, r) => acc + (r.status === "approved" ? Number(r.approvedUnits) || 0 : 0), 0);
  const items = [
    ["Всего отчётов", reports.length, "reports:all"],
    ["На модерации", pending, "reports:pending"],
    ["Зачтено", approved, "reports:approved"],
    ["Отклонено", rejected, "reports:rejected"],
    ["Подозрительных", suspicious, "checks:suspicious"],
    ["Единиц зачтено", fmt.format(units), "reports:approved"]
  ];
  el.innerHTML = items
    .map(
      ([label, val, action]) =>
        `<button type="button" class="tasks-kpi tasks-kpi--interactive" data-dash-action="${action}"><div class="label">${escapeHtml(
          label
        )}</div><div class="value">${fmt.format(val)}</div></button>`
    )
    .join("");
}


function renderDashboardPeriodViews(shifts, reports) {
  const dashReportsAll = filterReportsForDashboard(reports);
  const { start, end } = getDashboardYMDRange();
  const labelEl = document.getElementById("dash-period-label");
  if (labelEl) labelEl.value = formatDashboardRangeLabel();
  syncActivityMapTexts();

  const dashShiftsAll = shifts.filter((s) => {
    const d = (s.dateISO || "").slice(0, 10);
    return d >= start && d <= end;
  });
  const cityFilteredShifts =
    selectedDashboardCity === "all"
      ? dashShiftsAll
      : dashShiftsAll.filter((shift) => dashboardCityForShift(shift) === selectedDashboardCity);
  const cityShiftIds = new Set(cityFilteredShifts.map((shift) => shift.id));
  const dashReports =
    selectedDashboardCity === "all"
      ? dashReportsAll
      : dashReportsAll.filter((report) => cityShiftIds.has(report.shiftId));
  const dashShifts = cityFilteredShifts;

  const kpis = buildDashboardKpiCards(dashReports, dashShifts);
  kpiGrid.innerHTML = kpis
    .map(
      (item) => `
        <article class="dash-kpi dash-kpi--${item[4]} dash-kpi--interactive" data-dash-action="${item[6] || ""}" role="button" tabindex="0" title="Открыть подробности">
          <div class="dash-kpi__top">
            <div class="dash-kpi__icon" aria-hidden="true"><span class="dash-kpi__glyph">${item[3]}</span></div>
            <div class="dash-kpi__body">
              <div class="dash-kpi__label">${item[0]}</div>
              <div class="dash-kpi__value">${item[1]}</div>
            </div>
          </div>
          <div class="dash-kpi__foot">
            <span class="dash-kpi__note">${item[2]}</span>
            ${dashKpiSparkSvg(item[5])}
          </div>
        </article>
      `
    )
    .join("");

  const pointsById = {};
  dashShifts.forEach((shift) => shift.points.forEach((point) => (pointsById[point.id] = point)));

  const sortedReports = [...dashReports]
    .sort((a, b) => new Date(b.createdAtISO).getTime() - new Date(a.createdAtISO).getTime())
    .slice(0, 8);

  if (reportsBody) {
    reportsBody.innerHTML =
      sortedReports.length === 0
        ? '<tr><td colspan="5">За выбранный период отчётов нет. Смените период или создайте задания.</td></tr>'
        : sortedReports
            .map((report) => {
              const point = pointsById[report.pointId];
              const date = new Date(report.createdAtISO).toLocaleString("ru-RU");
              return `
                <tr class="dash-report-row dash-report-row--clickable" data-dash-action="reports:${report.status}" tabindex="0" role="button" title="Открыть в журнале отчётов">
                  <td>${workerCellHtml(report.workerId)}</td>
                  <td>${point ? point.address : report.pointId.slice(0, 8)}</td>
                  <td>${fmt.format(report.claimedUnits)}</td>
                  <td>${statusBadge(report.status)}</td>
                  <td>${date}</td>
                </tr>
              `;
            })
            .join("");
  }

  const shiftById = Object.fromEntries(dashShifts.map((shift) => [shift.id, shift]));
  const taskMetrics = {
    picket: { approvedFact: 0, plan: 0 },
    apm_distribution: { approvedFact: 0, plan: 0 },
    poster_pasting: { approvedFact: 0, plan: 0 },
    small_tasks: { approvedFact: 0, plan: 0 },
    mailbox_distribution: { approvedFact: 0, plan: 0 },
    contacts_collection: { approvedFact: 0, plan: 0 }
  };
  dashShifts.forEach((shift) => {
    if (taskMetrics[shift.taskType]) {
      taskMetrics[shift.taskType].plan += Number(shift.plannedUnits) || 0;
    }
  });
  dashReports.forEach((report) => {
    if (report.status !== "approved") return;
    const shift = shiftById[report.shiftId];
    if (!shift || !taskMetrics[shift.taskType]) return;
    const delta =
      shift.taskType === "apm_distribution" || shift.taskType === "mailbox_distribution"
        ? Number(report.approvedUnits) || 0
        : 1;
    taskMetrics[shift.taskType].approvedFact += delta;
  });
  const manualPlanByType = getPlanTargetsByDate(end, selectedDashboardCity)[dashboardPeriod] || {};
  DASHBOARD_PLAN_TASK_TYPES.forEach((type) => {
    const manualValue = sanitizePlanValue(manualPlanByType[type]);
    if (manualValue > 0 && taskMetrics[type]) {
      taskMetrics[type].plan = manualValue;
    }
  });
  const planDomIds = {
    picket: "pickets",
    apm_distribution: "apm",
    poster_pasting: "poster",
    small_tasks: "small",
    mailbox_distribution: "mailbox",
    contacts_collection: "contacts"
  };
  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };
  const sourceLabel = (type) => (sanitizePlanValue(manualPlanByType[type]) > 0 ? "ручной" : "из заданий");
  DASHBOARD_PLAN_TASK_TYPES.forEach((type) => {
    const slug = planDomIds[type];
    if (!slug) return;
    const m = taskMetrics[type];
    const percent = pct(m.approvedFact, m.plan || 1);
    setText(`plan-${slug}`, `${percent}%`);
    setBar(`bar-${slug}`, percent);
    setText(`plan-${slug}-meta`, `План: ${fmt.format(m.plan)} · факт: ${fmt.format(m.approvedFact)} (${sourceLabel(type)})`);
  });

  renderDashboardActivityMap(dashShifts, dashReports);
  renderDashboardOps(dashShifts, dashReports);
  renderTrendChartDynamic(dashReports, dashShifts, end);
}

function setupViewNavigation() {
  const menuItems = Array.from(document.querySelectorAll(".menu-item[data-view]"));
  const views = {
    dashboard: document.getElementById("view-dashboard"),
    map: document.getElementById("view-map"),
    tasks: document.getElementById("view-tasks"),
    planning: document.getElementById("view-planning"),
    users: document.getElementById("view-users"),
    checks: document.getElementById("view-checks"),
    reports: document.getElementById("view-reports"),
    messages: document.getElementById("view-messages"),
    "org-users": document.getElementById("view-org-users"),
    "org-roles": document.getElementById("view-org-roles"),
    "org-directories": document.getElementById("view-org-directories")
  };

  function showView(viewName) {
    currentViewName = viewName;
    Object.entries(views).forEach(([name, element]) => {
      element.classList.toggle("active", name === viewName);
    });
    menuItems.forEach((item) => {
      const active = item.dataset.view === viewName;
      item.classList.toggle("active", active);
      if (active) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    });

    if (viewName === "tasks") {
      const picketPanel = document.getElementById("task-panel-picket");
      if (picketPanel) {
        picketPanel.setAttribute("data-collapsible", "closed");
        const trigger = picketPanel.querySelector("[data-collapse-trigger]");
        if (trigger) trigger.setAttribute("aria-expanded", "false");
      }
      setTimeout(() => invalidateTaskBuilderMaps(), 50);
    }
    if (viewName === "map") {
      setTimeout(() => {
        if (operationsMap) {
          operationsMap.invalidateSize();
          fitOperationsMapVisible();
        }
      }, 50);
    }
    if (viewName === "dashboard") {
      setTimeout(() => {
        if (activityMap) activityMap.invalidateSize();
      }, 50);
    }
    if (viewName === "messages") {
      loadSupportMessages(false).catch(() => {});
    }
    if (viewName === "planning") {
      renderPlanningSummary();
    }
  }
  window.__showView = showView;

  menuItems.forEach((item) => {
    item.addEventListener("click", (event) => {
      event.preventDefault();
      showView(item.dataset.view);
    });
  });
}

function formatISODate(date) {
  return date.toISOString().slice(0, 10);
}

function renderTasksCalendar() {
  const strip = document.getElementById("tasks-calendar-strip");
  const base = new Date();
  base.setDate(base.getDate() + taskCalendarOffset);
  const days = Array.from({ length: 14 }, (_, idx) => {
    const d = new Date(base);
    d.setDate(base.getDate() + idx);
    return d;
  });
  strip.innerHTML = days
    .map((date) => {
      const iso = formatISODate(date);
      const label = date.toLocaleDateString("ru-RU", { weekday: "short" });
      const day = date.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
      return `<button type="button" class="cal-day ${iso === selectedTaskDate ? "active" : ""}" data-cal-date="${iso}">
        <span>${label}</span><strong>${day}</strong>
      </button>`;
    })
    .join("");

  const cap = document.getElementById("tasks-calendar-caption");
  if (cap) {
    const d = new Date(selectedTaskDate + "T12:00:00");
    cap.textContent = `Сводка считается для: ${d.toLocaleDateString("ru-RU", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric"
    })}`;
  }

  strip.querySelectorAll("[data-cal-date]").forEach((node) => {
    node.addEventListener("click", () => {
      selectedTaskDate = node.getAttribute("data-cal-date");
      renderTasksCalendar();
      renderTaskStats(latestShifts);
    });
  });
}

function renderTaskStats(shifts) {
  const selected = shifts.filter((shift) => (shift.dateISO || "").slice(0, 10) === selectedTaskDate);
  const active = selected.filter((shift) => shift.status === "published" || shift.status === "in_progress");
  const totalUnits = selected.reduce((acc, shift) => acc + shift.plannedUnits, 0);
  const projectedPayout = selected.reduce((acc, shift) => {
    if (shift.payModel === "fixed") return acc + shift.payValue;
    return acc + shift.payValue * shift.plannedUnits;
  }, 0);

  const kpis = [
    ["Смен на эту дату", selected.length],
    ["Со статусом «в работе»", active.length],
    ["План объёма (ед.)", fmt.format(totalUnits)],
    ["Оценка выплат (план)", `${fmt.format(projectedPayout)} ₽`]
  ];
  document.getElementById("tasks-kpis").innerHTML = kpis
    .map((item) => `<div class="tasks-kpi"><div class="label">${item[0]}</div><div class="value">${item[1]}</div></div>`)
    .join("");

  const bd = document.getElementById("tasks-kpis-breakdown");
  if (bd) {
    if (!selected.length) {
      bd.textContent =
        "На выбранную дату смен нет — это нормально. Календарь только для сводки; создайте задание ниже, и оно попадёт в систему и на карту независимо от выбранного дня.";
    } else {
      const byType = selected.reduce((acc, s) => {
        acc[s.taskType] = (acc[s.taskType] || 0) + 1;
        return acc;
      }, {});
      const parts = Object.entries(byType).map(([t, n]) => `${taskTypeLabel(t)}: ${n}`);
      bd.textContent = `По типам на эту дату: ${parts.join(" · ")}.`;
    }
  }
}

function getDeadlineISO(_inputId) {
  return new Date(`${selectedTaskDate}T12:00:00`).toISOString();
}

function toTaskDateTimeISO(timeValue, fallbackHour) {
  if (typeof timeValue !== "string" || !/^\d{2}:\d{2}$/.test(timeValue)) {
    return new Date(`${selectedTaskDate}T${String(fallbackHour).padStart(2, "0")}:00:00`).toISOString();
  }
  return new Date(`${selectedTaskDate}T${timeValue}:00`).toISOString();
}

function readTaskWorkTime(prefix, messageEl) {
  const startValue = document.getElementById(`${prefix}-time-start`)?.value || "";
  const endValue = document.getElementById(`${prefix}-time-end`)?.value || "";
  const startISO = toTaskDateTimeISO(startValue, 9);
  const endISO = toTaskDateTimeISO(endValue, 18);
  if (new Date(endISO).getTime() <= new Date(startISO).getTime()) {
    const msg = "Время окончания должно быть позже времени начала.";
    if (messageEl) messageEl.textContent = msg;
    showToast(msg, "error");
    return null;
  }
  return { startISO, endISO, startLabel: startValue, endLabel: endValue };
}

function renderDeadlineList(shifts, reports) {
  const progress = reports.reduce((acc, report) => {
    if (!acc[report.shiftId]) acc[report.shiftId] = { approved: 0, total: 0 };
    acc[report.shiftId].total += 1;
    if (report.status === "approved") acc[report.shiftId].approved += 1;
    return acc;
  }, {});
  const upcoming = [...shifts]
    .sort((a, b) => new Date(a.dateISO).getTime() - new Date(b.dateISO).getTime())
    .slice(0, 5);
  const now = Date.now();
  document.getElementById("deadline-list").innerHTML =
    upcoming.length === 0
      ? '<div class="deadline-item">Нет активных дедлайнов.</div>'
      : upcoming
          .map((shift) => {
            const item = progress[shift.id] || { approved: 0, total: 0 };
            const completion = item.total ? Math.round((item.approved / item.total) * 100) : 0;
            const hoursLeft = Math.round((new Date(shift.dateISO).getTime() - now) / 1000 / 3600);
            const isRisk = hoursLeft < 24 && completion < 60;
            return `<div class="deadline-item ${isRisk ? "risk" : ""}">
              <div class="title">${shift.title}</div>
              <div>${taskTypeLabel(shift.taskType)} · дедлайн ${new Date(shift.dateISO).toLocaleString("ru-RU")}</div>
              <div>Выполнение: ${completion}% · ${hoursLeft > 0 ? `осталось ${hoursLeft} ч` : "срок вышел"}</div>
            </div>`;
          })
          .join("");
}

function taskTypeLabel(type) {
  const labels = {
    picket: "Пикет",
    apm_distribution: "Раздача АПМ",
    mailbox_distribution: "Раскидка по подъездам",
    small_tasks: "Малые дела",
    poster_pasting: "Расклейка",
    contacts_collection: "Сбор контактов"
  };
  return labels[type] || type;
}

function renderDirectories() {
  const typesEl = document.getElementById("dir-task-types");
  const statusEl = document.getElementById("dir-report-statuses");
  if (!typesEl || !statusEl) return;
  const types = ["picket", "apm_distribution", "mailbox_distribution", "poster_pasting", "small_tasks", "contacts_collection"];
  typesEl.innerHTML = types.map((key) => `<div class="map-item">${taskTypeLabel(key)}</div>`).join("");
  statusEl.innerHTML = [
    ["pending", "На модерации"],
    ["approved", "Зачтено"],
    ["rejected", "Отклонено"]
  ]
    .map(([code, label]) => `<div class="map-item"><strong>${label}</strong> · код ${code}</div>`)
    .join("");
}

function renderOrgScreens() {
  const tbody = document.getElementById("org-users-body");
  if (tbody) {
    tbody.innerHTML = latestUsers.length
      ? latestUsers
          .map(
            (user) => `<tr>
        <td>${user.id}</td>
        <td>${user.fullName}</td>
        <td>${user.role}</td>
        <td>${user.city}</td>
        <td>${user.blocked ? '<span class="badge rejected">Заблокирован</span>' : '<span class="badge approved">Активен</span>'}</td>
      </tr>`
          )
          .join("")
      : '<tr><td colspan="5">Нет пользователей в ответе API.</td></tr>';
  }

  const rolesEl = document.getElementById("org-roles-body");
  if (rolesEl) {
    rolesEl.innerHTML = [
      ["Администратор", "полный доступ, справочники, пользователи"],
      ["Модератор", "очередь проверок, отчёты, агитаторы"],
      ["Оператор", "задания, карта, отчёты и поддержка (без разделов администрирования)"],
      ["Исполнитель", "задания, отчёты и чат поддержки с штабом"]
    ]
      .map(
        ([title, desc]) =>
          `<div class="setting-item"><span><strong>${title}</strong> — ${desc}</span></div>`
      )
      .join("");
  }
}

async function loadRegion() {
  const res = await fetch("/data/vologda-oblast.geojson");
  regionGeoJSON = await res.json();
}

function roleLabelRu(role) {
  const map = {
    worker: "Исполнитель",
    moderator: "Модератор",
    admin: "Администратор",
    operator: "Оператор"
  };
  return map[role] || role;
}

function telegramHref(handle) {
  const raw = String(handle || "").trim().replace(/^@/, "");
  if (!raw) return "";
  return `https://t.me/${encodeURIComponent(raw)}`;
}

function renderActivistsSummary(users, rating) {
  const el = document.getElementById("activists-summary-kpis");
  if (!el) return;
  const workers = users.filter((u) => u.role === "worker");
  const blocked = users.filter((u) => u.blocked).length;
  const items = [
    ["В базе", users.length],
    ["Исполнители", workers.length],
    ["В рейтинге", rating.length],
    ["Заблокировано", blocked]
  ];
  el.innerHTML = items
    .map(
      ([label, val]) =>
        `<button type="button" class="tasks-kpi activists-kpi tasks-kpi--interactive" data-dash-action="view:users"><div class="label">${escapeHtml(label)}</div><div class="value">${fmt.format(
          val
        )}</div></button>`
    )
    .join("");
}

function applyActivistsFilters() {
  const searchEl = document.getElementById("activists-search");
  const roleEl = document.getElementById("activists-role-filter");
  const emptyEl = document.getElementById("activists-empty-state");
  const q = (searchEl instanceof HTMLInputElement ? searchEl.value : "").trim().toLowerCase();
  const rf = roleEl instanceof HTMLSelectElement ? roleEl.value : "workers";
  let visible = 0;
  document.querySelectorAll(".activist-profile-card").forEach((card) => {
    const role = card.getAttribute("data-role") || "";
    const hay = (card.getAttribute("data-search") || "").toLowerCase();
    let roleOk = true;
    if (rf === "workers") roleOk = role === "worker";
    else if (rf === "staff") roleOk = role === "moderator" || role === "admin" || role === "operator";
    const searchOk = !q || hay.includes(q);
    const show = roleOk && searchOk;
    card.hidden = !show;
    if (show) visible += 1;
  });
  if (emptyEl) emptyEl.hidden = visible !== 0;
}

function focusActivistProfile(userId) {
  const searchEl = document.getElementById("activists-search");
  const roleEl = document.getElementById("activists-role-filter");
  if (searchEl instanceof HTMLInputElement) searchEl.value = "";
  if (roleEl instanceof HTMLSelectElement) roleEl.value = "all";
  applyActivistsFilters();
  const card = document.getElementById(`activist-profile-${userId}`);
  if (!card) return;
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  card.classList.add("activist-profile-highlight");
  window.setTimeout(() => card.classList.remove("activist-profile-highlight"), 1800);
}

function setupActivistsPanelControls() {
  const root = document.getElementById("view-users");
  if (!root || root.dataset.activistsBound === "1") return;
  root.dataset.activistsBound = "1";

  document.getElementById("activists-search")?.addEventListener("input", applyActivistsFilters);
  document.getElementById("activists-role-filter")?.addEventListener("change", applyActivistsFilters);

  document.getElementById("users-rating-body")?.addEventListener("click", (event) => {
    const tr = event.target.closest("tr[data-user-id]");
    if (!(tr instanceof HTMLElement)) return;
    const userId = tr.getAttribute("data-user-id");
    if (!userId) return;
    focusActivistProfile(userId);
  });

  document.getElementById("users-list")?.addEventListener("click", async (event) => {
    const btn = event.target.closest("[data-copy-phone]");
    if (!(btn instanceof HTMLButtonElement)) return;
    const phone = btn.getAttribute("data-copy-phone") || "";
    try {
      await navigator.clipboard.writeText(phone);
      showToast("Телефон скопирован в буфер", "success");
    } catch (_err) {
      showToast("Не удалось скопировать — скопируйте вручную", "error");
    }
  });
}

async function loadUsers() {
  const container = document.getElementById("users-list");
  const ratingBody = document.getElementById("users-rating-body");
  const [usersResponse, ratingResponse] = await Promise.all([fetch("/api/users"), fetch("/api/users/rating")]);
  const users = await usersResponse.json();
  latestUsers = users;
  const rating = await ratingResponse.json();

  const ratingByUserId = Object.fromEntries(rating.map((r) => [r.userId, r]));

  renderActivistsSummary(users, rating);

  ratingBody.innerHTML =
    rating.length === 0
      ? '<tr><td colspan="7">Пока нет данных для рейтинга (нет отчётов от исполнителей).</td></tr>'
      : rating
          .map((row, index) => {
            const medal = index === 0 ? "🥇 " : index === 1 ? "🥈 " : index === 2 ? "🥉 " : "";
            return `
          <tr class="activists-rating-row" data-user-id="${escapeHtml(row.userId)}" title="Показать карточку">
            <td>${medal}${index + 1}</td>
            <td>${escapeHtml(row.fullName)}</td>
            <td>${fmt.format(row.completedTasks)}</td>
            <td>${fmt.format(row.approvalRate)}%</td>
            <td>${fmt.format(row.totalApprovedUnits)}</td>
            <td>${fmt.format(row.earnings)} ₽</td>
            <td>${fmt.format(row.score)}</td>
          </tr>
        `;
          })
          .join("");

  container.innerHTML = users
    .map((user) => {
      const st = ratingByUserId[user.id];
      const roleHuman = roleLabelRu(user.role);
      const blockedBadge = user.blocked
        ? '<span class="activist-badge activist-badge-blocked">Заблокирован</span>'
        : '<span class="activist-badge activist-badge-ok">Доступ открыт</span>';
      const statsBlock =
        user.role === "worker" && st
          ? `<div class="activist-mini-stats" aria-label="Сводка по отчётам">
        <span>Зачтено задач: <strong>${fmt.format(st.completedTasks)}</strong></span>
        <span>Одобрений: <strong>${fmt.format(st.approvalRate)}%</strong></span>
        <span>Объём: <strong>${fmt.format(st.totalApprovedUnits)}</strong></span>
        <span>Выплаты: <strong>${fmt.format(st.earnings)} ₽</strong></span>
      </div>`
          : user.role === "worker"
            ? '<p class="activist-mini-stats-muted">Нет завершённой статистики по отчётам — исполнитель пока без зачтённых задач.</p>'
            : "";

      const tgLink = telegramHref(user.telegram);
      const searchHay = [user.fullName, user.city, user.address, user.phone, user.telegram, user.id, user.role]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      const phoneBtn =
        user.phone && user.phone.trim()
          ? `<button type="button" class="tool-btn activist-action-btn" data-copy-phone="${escapeHtml(user.phone)}">Копировать телефон</button>`
          : "";
      const tgBtn = tgLink
        ? `<a class="tool-btn activist-action-btn" href="${tgLink}" target="_blank" rel="noopener noreferrer">Открыть Telegram</a>`
        : "";
      const vkBtn = user.vkUrl
        ? `<a class="tool-btn activist-action-btn" href="${escapeHtml(user.vkUrl)}" target="_blank" rel="noopener noreferrer">VK</a>`
        : "";

      return `
      <article class="user-card activist-profile-card" id="activist-profile-${escapeHtml(user.id)}" data-user-id="${escapeHtml(
        user.id
      )}" data-role="${escapeHtml(user.role)}" data-search="${escapeHtml(searchHay)}">
        <div class="activist-card-head">
          <img class="user-avatar" src="${escapeHtml(user.avatarUrl)}" alt="" loading="lazy" />
          <div class="activist-card-heading">
            <h3 class="user-name">${escapeHtml(user.fullName)}</h3>
            <div class="activist-card-tags">
              <span class="activist-role-pill">${escapeHtml(roleHuman)}</span>
              ${blockedBadge}
              <span class="activist-rating-pill" title="Оценка в профиле">★ ${escapeHtml(String(user.rating))}</span>
            </div>
            <p class="activist-card-meta-line"><strong>Город:</strong> ${escapeHtml(user.city)}</p>
            ${statsBlock}
            <div class="activist-quick-actions">
              ${phoneBtn}
              ${tgBtn}
              ${vkBtn}
            </div>
          </div>
        </div>
        <details class="activist-details">
          <summary class="activist-details-summary">Фото документа и полный блок контактов</summary>
          <div class="activist-details-body">
            <img class="passport-photo" src="${escapeHtml(user.passportPhotoUrl)}" alt="" loading="lazy" />
            <dl class="activist-dl">
              <div class="activist-dl-row"><dt>ID</dt><dd><code>${escapeHtml(user.id)}</code></dd></div>
              <div class="activist-dl-row"><dt>Адрес</dt><dd>${escapeHtml(user.address)}</dd></div>
              <div class="activist-dl-row"><dt>Телефон</dt><dd>${escapeHtml(user.phone)}</dd></div>
              <div class="activist-dl-row"><dt>VK</dt><dd>${
                user.vkUrl
                  ? `<a href="${escapeHtml(user.vkUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(user.vkUrl)}</a>`
                  : "—"
              }</dd></div>
              <div class="activist-dl-row"><dt>Telegram</dt><dd>${escapeHtml(user.telegram)}</dd></div>
            </dl>
          </div>
        </details>
      </article>
    `;
    })
    .join("");

  setupActivistsPanelControls();
  applyActivistsFilters();
  populateActorUserSelect();
  updateSessionMeta();
  renderOrgScreens();
}

function renderChecksView(reports, shifts) {
  const pending = reports.filter((r) => r.status === "pending").length;
  const rejected = reports.filter((r) => r.status === "rejected").length;
  const approved = reports.filter((r) => r.status === "approved").length;
  const suspicious = reports.filter((r) => r.suspicious).length;
  const kpis = [
    ["На модерации", pending, "pending"],
    ["Отклонено", rejected, "rejected"],
    ["Одобрено", approved, "approved"],
    ["Подозрительных", suspicious, "suspicious"]
  ];
  document.getElementById("checks-kpis").innerHTML = kpis
    .map(
      (item) =>
        `<button type="button" class="tasks-kpi checks-kpi tasks-kpi--interactive" data-checks-action="${item[2]}"><div class="label">${escapeHtml(item[0])}</div><div class="value">${fmt.format(item[1])}</div></button>`
    )
    .join("");

  const risks = [];
  if (pending > 20) risks.push("Большая очередь модерации: добавьте модератора.");
  if (rejected > approved) risks.push("Высокая доля отклонений: проверьте качество инструктажа.");
  if (suspicious > 0) risks.push(`Есть ${suspicious} подозрительных отчётов: проверьте вручную.`);
  if (risks.length === 0) risks.push("Критичных рисков не обнаружено.");
  document.getElementById("checks-risks").innerHTML = risks
    .map((r) => `<div class="checks-risk-item">${escapeHtml(r)}</div>`)
    .join("");

  renderChecksQueue(shifts, reports);
}

function checksWorkerDisplayHtml(workerId) {
  const user = latestUsers.find((item) => item.id === workerId);
  if (user?.avatarUrl && user?.fullName) {
    return `<span class="activist-cell"><img src="${escapeHtml(user.avatarUrl)}" alt="" />${escapeHtml(user.fullName)}</span>`;
  }
  return escapeHtml(workerId);
}

function buildChecksWorkerTaskBuckets(workerId, shifts, reports) {
  const shiftById = Object.fromEntries(shifts.map((shift) => [shift.id, shift]));
  const reportsByShift = reports
    .filter((report) => report.workerId === workerId)
    .reduce((acc, report) => {
      if (!acc[report.shiftId]) acc[report.shiftId] = [];
      acc[report.shiftId].push(report);
      return acc;
    }, {});
  const active = [];
  const needReview = [];
  const problematic = [];
  const completed = [];
  Object.entries(reportsByShift).forEach(([shiftId, items]) => {
    const shift = shiftById[shiftId];
    if (!shift) return;
    const approvedUnits = items
      .filter((r) => r.status === "approved")
      .reduce((sum, r) => sum + (Number(r.approvedUnits) || 0), 0);
    const hasPending = items.some((r) => r.status === "pending");
    const hasRejected = items.some((r) => r.status === "rejected");
    const hasSuspicious = items.some((r) => r.suspicious);
    const done = (Number(shift.plannedUnits) || 0) > 0 && approvedUnits >= Number(shift.plannedUnits);
    const task = { title: shift.title, taskType: shift.taskType, approvedUnits, plannedUnits: Number(shift.plannedUnits) || 0 };
    if (hasRejected || hasSuspicious) problematic.push(task);
    else if (hasPending) needReview.push(task);
    else if (done) completed.push(task);
    else active.push(task);
  });
  return { active, needReview, problematic, completed };
}

function renderChecksWorkerTaskRows(list) {
  if (!list.length) return '<div class="checks-worker-empty">Нет задач</div>';
  return list
    .map(
      (task) => `<div class="checks-worker-task-row"><strong>${escapeHtml(task.title)}</strong><span>${escapeHtml(
        taskTypeLabel(task.taskType)
      )}</span><span>${fmt.format(task.approvedUnits)} / ${fmt.format(task.plannedUnits || 0)}</span></div>`
    )
    .join("");
}

function openChecksWorkerDialog(workerId) {
  const dialog = document.getElementById("checks-worker-dialog");
  const titleEl = document.getElementById("checks-worker-dialog-title");
  const contentEl = document.getElementById("checks-worker-dialog-content");
  if (!(dialog instanceof HTMLDialogElement) || !titleEl || !contentEl) return;
  const worker = latestUsers.find((u) => u.id === workerId);
  const workerName = worker?.fullName || workerId;
  const buckets = buildChecksWorkerTaskBuckets(workerId, latestShifts, latestReports);
  titleEl.textContent = `Задачи агитатора: ${workerName}`;
  contentEl.innerHTML = `<div class="checks-worker-section"><h4>Активные</h4>${renderChecksWorkerTaskRows(
    buckets.active
  )}</div><div class="checks-worker-section"><h4>Нужно проверить</h4>${renderChecksWorkerTaskRows(
    buckets.needReview
  )}</div><div class="checks-worker-section"><h4>Проблемные</h4>${renderChecksWorkerTaskRows(
    buckets.problematic
  )}</div><details class="checks-worker-completed"><summary>Завершенные (${fmt.format(
    buckets.completed.length
  )})</summary>${renderChecksWorkerTaskRows(buckets.completed)}</details>`;
  dialog.showModal();
}

function populateChecksQueueTypeFilter(pending, shiftById) {
  const typeSelect = document.getElementById("checks-queue-type-filter");
  if (!(typeSelect instanceof HTMLSelectElement)) return;
  const prev = typeSelect.value;
  const typesInQueue = [
    ...new Set(pending.map((r) => shiftById[r.shiftId]?.taskType).filter(Boolean))
  ].sort();
  typeSelect.innerHTML =
    `<option value="all">Все типы</option>` +
    typesInQueue.map((t) => `<option value="${t}">${escapeHtml(taskTypeLabel(t))}</option>`).join("");
  if ([...typeSelect.options].some((o) => o.value === prev)) typeSelect.value = prev;
  else typeSelect.value = "all";
}

function applyChecksQueueFilters() {
  const tbody = document.getElementById("checks-queue-body");
  const emptyFilter = document.getElementById("checks-queue-empty-filter");
  const meta = document.getElementById("checks-queue-meta");
  if (!tbody) return;

  const rows = tbody.querySelectorAll("tr.checks-queue-row");
  const total = rows.length;
  const searchEl = document.getElementById("checks-queue-search");
  const q = (searchEl instanceof HTMLInputElement ? searchEl.value : "").trim().toLowerCase();
  const typeSel = document.getElementById("checks-queue-type-filter");
  const typeFilter = typeSel instanceof HTMLSelectElement ? typeSel.value : "all";
  const suspEl = document.getElementById("checks-queue-suspicious-only");
  const suspiciousOnly = suspEl instanceof HTMLInputElement && suspEl.checked;

  let visible = 0;
  rows.forEach((tr) => {
    const hay = (tr.dataset.search || "").toLowerCase();
    const ttype = tr.dataset.taskType || "";
    const susp = tr.dataset.suspicious === "1";
    const searchOk = !q || hay.includes(q);
    const typeOk = typeFilter === "all" || ttype === typeFilter;
    const suspOk = !suspiciousOnly || susp;
    const show = searchOk && typeOk && suspOk;
    tr.hidden = !show;
    if (show) visible += 1;
  });

  if (emptyFilter) emptyFilter.hidden = total === 0 || visible > 0;

  if (meta) {
    if (total === 0) {
      meta.hidden = true;
      meta.textContent = "";
    } else {
      meta.hidden = false;
      const capNote = total >= 30 ? " Показаны первые 30 по времени подачи." : "";
      meta.textContent =
        visible === total
          ? `Строк в очереди: ${total}.${capNote}`
          : `Видно строк: ${visible} из ${total}.${capNote}`;
    }
  }
}

function setupChecksPanelControls() {
  const root = document.getElementById("view-checks");
  if (!root || root.dataset.checksControlsBound === "1") return;
  root.dataset.checksControlsBound = "1";
  document.getElementById("checks-queue-search")?.addEventListener("input", applyChecksQueueFilters);
  document.getElementById("checks-queue-type-filter")?.addEventListener("change", applyChecksQueueFilters);
  document.getElementById("checks-queue-suspicious-only")?.addEventListener("change", applyChecksQueueFilters);
  document.getElementById("checks-worker-dialog-close")?.addEventListener("click", () => {
    const dlg = document.getElementById("checks-worker-dialog");
    if (dlg instanceof HTMLDialogElement) dlg.close();
  });
  root.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-checks-worker]");
    if (!(btn instanceof HTMLElement)) return;
    const workerId = btn.getAttribute("data-checks-worker");
    if (workerId) openChecksWorkerDialog(workerId);
  });
}

function renderChecksQueue(shifts, reports) {
  const tbody = document.getElementById("checks-queue-body");
  if (!tbody) return;
  const shiftById = Object.fromEntries(shifts.map((shift) => [shift.id, shift]));
  const pending = [...reports]
    .filter((report) => report.status === "pending")
    .sort((a, b) => new Date(a.createdAtISO).getTime() - new Date(b.createdAtISO).getTime())
    .slice(0, 30);

  if (pending.length === 0) {
    tbody.innerHTML =
      '<tr class="checks-queue-empty-row" data-empty-queue="1"><td colspan="7">Очередь пуста — все отчёты обработаны или данных пока нет.</td></tr>';
    const typeSelect = document.getElementById("checks-queue-type-filter");
    if (typeSelect instanceof HTMLSelectElement) typeSelect.innerHTML = '<option value="all">Все типы</option>';
    const meta = document.getElementById("checks-queue-meta");
    if (meta) {
      meta.hidden = true;
      meta.textContent = "";
    }
    const emptyFilter = document.getElementById("checks-queue-empty-filter");
    if (emptyFilter) emptyFilter.hidden = true;
    setupChecksPanelControls();
    return;
  }

  tbody.innerHTML = pending
    .map((report) => {
      const shift = shiftById[report.shiftId];
      const taskKey = shift?.taskType || "";
      const user = latestUsers.find((item) => item.id === report.workerId);
      const parts = [
        report.id,
        report.workerId,
        user?.fullName || "",
        shift?.title || "",
        taskKey,
        taskTypeLabel(taskKey)
      ];
      const searchHaystack = parts.join(" ").trim().toLowerCase();
      const shiftTitle = shift?.title ? escapeHtml(shift.title) : "—";
      const suspiciousBadge = report.suspicious
        ? '<span class="checks-badge checks-badge--risk">Подозрительный</span>'
        : "";
      const typeLabel = taskKey ? escapeHtml(taskTypeLabel(taskKey)) : "—";
      const actions =
        canModerate()
          ? `<button type="button" class="btn-mini approve" data-moderate="approve" data-report-id="${report.id}">Зачесть</button>` +
            `<button type="button" class="btn-mini reject" data-moderate="reject" data-report-id="${report.id}">Отклонить</button>`
          : "";
      const taskListBtn = `<button type="button" class="btn-mini" data-checks-worker="${report.workerId}">Задачи</button>`;
      return `<tr class="checks-queue-row${report.suspicious ? " checks-queue-row--suspicious" : ""}" data-search="${escapeHtml(searchHaystack)}" data-task-type="${escapeHtml(taskKey)}" data-suspicious="${report.suspicious ? "1" : "0"}">
        <td>${reportIdCellHtml(report.id)}</td>
        <td>${checksWorkerDisplayHtml(report.workerId)}</td>
        <td><div class="checks-shift-cell"><span class="checks-shift-title">${shiftTitle}</span>${suspiciousBadge}</div></td>
        <td><span class="checks-task-type">${typeLabel}</span></td>
        <td>${fmt.format(report.claimedUnits)}</td>
        <td>${escapeHtml(new Date(report.createdAtISO).toLocaleString("ru-RU"))}</td>
        <td>${actions}${taskListBtn}</td>
      </tr>`;
    })
    .join("");

  populateChecksQueueTypeFilter(pending, shiftById);
  setupChecksPanelControls();
  applyChecksQueueFilters();
}

function renderDashboardOps(shifts, reports) {
  const approvedInRange = reports.filter((report) => report.status === "approved");
  const rejectedInRange = reports.filter((report) => report.status === "rejected");
  const suspiciousInRange = reports.filter((report) => report.suspicious);
  const totalApprovedUnitsInRange = approvedInRange.reduce((acc, report) => acc + (Number(report.approvedUnits) || 0), 0);

  const picketsInRange = reports.filter((report) => shiftOfReport(shifts, report)?.taskType === "picket").length;
  const apmApprovedInRange = reports
    .filter((report) => shiftOfReport(shifts, report)?.taskType === "apm_distribution" && report.status === "approved")
    .reduce((acc, report) => acc + (Number(report.approvedUnits) || 0), 0);
  const posterInRange = reports.filter((report) => shiftOfReport(shifts, report)?.taskType === "poster_pasting").length;
  const smallInRange = reports.filter((report) => shiftOfReport(shifts, report)?.taskType === "small_tasks").length;

  const checksInRange = approvedInRange.length + rejectedInRange.length;
  const incidentsInRange = suspiciousInRange.length + rejectedInRange.length;
  const periodHint = dashboardPeriodHumanLabel();
  const titleTop = document.getElementById("top-activists-title");
  if (titleTop) titleTop.textContent = `ТОП АКТИВИСТОВ (${dashboardPeriodHumanLabel().toUpperCase()})`;
  const mini = [
    ["Пикеты", fmt.format(picketsInRange || reports.length), periodHint, "blue", "reports:type-picket"],
    ["Раздано АПМ", fmt.format(apmApprovedInRange || totalApprovedUnitsInRange), "зачтено единиц", "purple", "reports:type-apm_distribution"],
    ["Расклейка", fmt.format(posterInRange), periodHint, "amber", "reports:type-poster_pasting"],
    ["Малые дела", fmt.format(smallInRange), periodHint, "teal", "reports:type-small_tasks"],
    ["Проверок", fmt.format(checksInRange), "решено модерацией", "cyan", "view:checks"],
    ["Нарушения", fmt.format(incidentsInRange), "риск / отказ", "red", "checks:suspicious"]
  ];
  const quickKpiStrip = document.getElementById("quick-kpi-strip");
  if (quickKpiStrip) {
    quickKpiStrip.innerHTML = mini
      .map(
        ([title, value, hint, tone, action]) => `
          <button type="button" class="dash-mini-card dash-mini-card--${tone} dash-mini-card--interactive" data-dash-action="${action || ""}">
            <div class="dash-mini-card__orb" aria-hidden="true"></div>
            <div class="dash-mini-card__main">
              <div class="dash-mini-card__label">${title}</div>
              <div class="dash-mini-card__value">${value}</div>
              <div class="dash-mini-card__hint">${hint}</div>
            </div>
          </button>`
      )
      .join("");
  }

  const workers = reports.reduce((acc, report) => {
    if (!acc[report.workerId]) acc[report.workerId] = { tasks: 0, volume: 0 };
    acc[report.workerId].tasks += 1;
    if (report.status === "approved") acc[report.workerId].volume += report.approvedUnits;
    return acc;
  }, {});
  const top = Object.entries(workers)
    .map(([workerId, data]) => ({
      workerId,
      tasks: data.tasks,
      volume: data.volume,
      rating: Math.min(5, Math.max(3, (data.volume / Math.max(data.tasks, 1)) * 0.08 + 3)).toFixed(1)
    }))
    .sort((a, b) => b.volume - a.volume)
    .slice(0, 5);
  document.getElementById("top-activists-body").innerHTML =
    top.length === 0
      ? '<tr><td colspan="5">Нет данных</td></tr>'
      : top
          .map(
            (row, index) => {
              const stars = "★".repeat(Math.max(1, Math.min(5, Math.round(Number(row.rating)))));
              return `<tr><td>${index + 1}</td><td>${workerCellHtml(row.workerId)}</td><td>${row.tasks}</td><td>${fmt.format(
                row.volume
              )}</td><td><span class="rating-stars">${stars}</span><span class="rating-value">${row.rating}</span></td></tr>`;
            }
          )
          .join("");

  const points = shifts.flatMap((shift) =>
    shift.points.map((point) => ({
      id: point.id,
      city: cityFromAddress(point.address)
    }))
  );
  const weak = points
    .map((point) => {
      const pointReports = reports.filter((report) => report.pointId === point.id);
      if (!pointReports.length) return null;
      const approved = pointReports.filter((report) => report.status === "approved").length;
      const score = Math.round((approved / pointReports.length) * 100);
      const issue = score < 40 ? "Мало активаторов" : score < 70 ? "Низкая активность" : "Нужна проверка качества";
      const lastTs = pointReports.reduce((max, report) => Math.max(max, new Date(report.createdAtISO).getTime()), 0);
      const lastActivity = lastTs ? new Date(lastTs).toLocaleString("ru-RU") : "—";
      return { city: point.city, score, issue, lastActivity };
    })
    .filter(Boolean)
    .sort((a, b) => a.score - b.score)
    .slice(0, 5);
  document.getElementById("weak-points-body").innerHTML =
    weak.length === 0
      ? '<tr><td colspan="4">Нет данных</td></tr>'
      : weak
          .map(
            (row) => {
              const scoreClass = row.score < 40 ? "score-critical" : row.score < 60 ? "score-warn" : "score-ok";
              return `<tr><td>${row.city}</td><td><span class="score-chip ${scoreClass}">${row.score}%</span></td><td>${row.issue}</td><td>${row.lastActivity}</td></tr>`;
            }
          )
          .join("");

  const incidents = [...reports]
    .filter((report) => report.status === "rejected" || report.suspicious)
    .sort((a, b) => new Date(b.createdAtISO).getTime() - new Date(a.createdAtISO).getTime())
    .slice(0, 6);
  document.getElementById("incidents-body").innerHTML =
    incidents.length === 0
      ? '<tr><td colspan="4">Нарушений нет</td></tr>'
      : incidents
          .map((report) => {
            const type = report.suspicious ? "Подозрение на фрод" : "Отклонён отчёт";
            const status = report.status === "rejected" ? "Новое" : "В работе";
            const statusClass = report.status === "rejected" ? "incident-badge incident-badge--new" : "incident-badge incident-badge--work";
            return `<tr><td>${workerCellHtml(report.workerId)}</td><td>${type}</td><td>${new Date(
              report.createdAtISO
            ).toLocaleString("ru-RU")}</td><td><span class="${statusClass}">${status}</span></td></tr>`;
          })
          .join("");
}

function renderReportsView(shifts, reports) {
  const statusFilter = document.getElementById("reports-status-filter").value;
  const dateFilter = document.getElementById("reports-date-filter").value;
  const typeFilter = document.getElementById("reports-type-filter").value;
  const searchRaw = (document.getElementById("reports-search")?.value || "").trim().toLowerCase();
  const highlightRejected = localStorage.getItem("settings.highlightRejected") !== "0";
  const shiftById = Object.fromEntries(shifts.map((shift) => [shift.id, shift]));
  const filtered = reports.filter((report) => {
    const shift = shiftById[report.shiftId];
    const statusOk = statusFilter === "all" || report.status === statusFilter;
    const dateOk = !dateFilter || report.createdAtISO.slice(0, 10) === dateFilter;
    const typeOk = typeFilter === "all" || (shift && shift.taskType === typeFilter);
    const haystack = [
      report.workerId,
      report.id,
      shift?.title || "",
      shift ? taskTypeLabel(shift.taskType) : ""
    ]
      .join(" ")
      .toLowerCase();
    const searchOk = !searchRaw || haystack.includes(searchRaw);
    return statusOk && dateOk && typeOk && searchOk;
  });
  document.getElementById("reports-full-body").innerHTML =
    filtered.length === 0
      ? '<tr><td colspan="8">Нет отчётов по выбранному фильтру.</td></tr>'
      : filtered
          .map((report) => {
            const shift = shiftById[report.shiftId];
            const rowClass = highlightRejected && report.status === "rejected" ? " class=\"row-rejected\"" : "";
            const actions =
              report.status === "pending" && canModerate()
                ? `<button type="button" class="btn-mini approve" data-moderate="approve" data-report-id="${report.id}">Зачесть</button>` +
                  `<button type="button" class="btn-mini reject" data-moderate="reject" data-report-id="${report.id}">Отклонить</button>`
                : "—";
            return `<tr${rowClass}>
              <td>${reportIdCellHtml(report.id)}</td>
              <td>${workerCellHtml(report.workerId)}</td>
              <td>${shift ? shift.title : "-"}</td>
              <td>${fmt.format(report.claimedUnits)}</td>
              <td>${fmt.format(report.approvedUnits)}</td>
              <td>${statusBadge(report.status)}</td>
              <td>${new Date(report.createdAtISO).toLocaleString("ru-RU")}</td>
              <td>${actions}</td>
            </tr>`;
          })
          .join("");
}

async function exportReportsPdf() {
  const jspdfNs = window.jspdf;
  if (!jspdfNs?.jsPDF) {
    showToast("PDF библиотека не загружена", "error");
    return;
  }
  const { jsPDF } = jspdfNs;
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const statusFilter = document.getElementById("reports-status-filter").value;
  const dateFilter = document.getElementById("reports-date-filter").value;
  const typeFilter = document.getElementById("reports-type-filter").value;
  const searchRaw = (document.getElementById("reports-search")?.value || "").trim().toLowerCase();
  const shiftById = Object.fromEntries(latestShifts.map((shift) => [shift.id, shift]));
  const rows = latestReports.filter((report) => {
    const shift = shiftById[report.shiftId];
    const statusOk = statusFilter === "all" || report.status === statusFilter;
    const dateOk = !dateFilter || report.createdAtISO.slice(0, 10) === dateFilter;
    const typeOk = typeFilter === "all" || (shift && shift.taskType === typeFilter);
    const haystack = [
      report.workerId,
      report.id,
      shift?.title || "",
      shift ? taskTypeLabel(shift.taskType) : ""
    ]
      .join(" ")
      .toLowerCase();
    const searchOk = !searchRaw || haystack.includes(searchRaw);
    return statusOk && dateOk && typeOk && searchOk;
  });

  const formatDateTime = (iso) => new Date(iso).toLocaleString("ru-RU");
  const statusLabel = (status) => {
    if (status === "approved") return "Зачтено";
    if (status === "rejected") return "Отклонено";
    return "На модерации";
  };
  const reportPayout = (report, shift) => {
    if (!shift) return 0;
    if (shift.payModel === "fixed") return shift.payValue;
    return report.approvedUnits * shift.payValue;
  };
  const normalizedRows = rows.map((report, index) => {
    const shift = shiftById[report.shiftId];
    return {
      idx: index + 1,
      reportId: report.id.slice(0, 8),
      worker: report.workerId,
      type: shift ? taskTypeLabel(shift.taskType) : "-",
      claimed: report.claimedUnits,
      approved: report.approvedUnits,
      status: statusLabel(report.status),
      payout: reportPayout(report, shift),
      createdAt: formatDateTime(report.createdAtISO)
    };
  });

  const totals = normalizedRows.reduce(
    (acc, row) => {
      acc.count += 1;
      acc.claimed += row.claimed;
      acc.approved += row.approved;
      acc.payout += row.payout;
      return acc;
    },
    { count: 0, claimed: 0, approved: 0, payout: 0 }
  );

  const pageWidth = 210;
  const pageHeight = 297;
  const margin = 12;
  const rowHeight = 6;
  const tableTop = 42;
  const tableBottom = 272;
  const columns = [
    { key: "idx", title: "№", width: 8, align: "center" },
    { key: "reportId", title: "ID", width: 18, align: "left" },
    { key: "worker", title: "Исполнитель", width: 28, align: "left" },
    { key: "type", title: "Тип", width: 28, align: "left" },
    { key: "claimed", title: "Заявл.", width: 15, align: "right" },
    { key: "approved", title: "Одобр.", width: 15, align: "right" },
    { key: "status", title: "Статус", width: 24, align: "left" },
    { key: "payout", title: "Выплата", width: 18, align: "right" },
    { key: "createdAt", title: "Время", width: 30, align: "left" }
  ];

  const drawHeader = (pageNo) => {
    doc.setFillColor(15, 118, 110);
    doc.roundedRect(margin, 10, 16, 10, 2, 2, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(12);
    doc.text("S", margin + 6.5, 17);
    doc.setTextColor(31, 42, 55);
    doc.setFontSize(13);
    doc.text("Полевой штаб CRM — Отчёты", margin + 20, 16);
    doc.setFontSize(9);
    doc.setTextColor(90, 102, 119);
    doc.text(
      `Фильтры: статус=${statusFilter}; дата=${dateFilter || "все"}; тип=${typeFilter}; поиск=${searchRaw || "—"}`,
      margin + 20,
      22
    );
    doc.text(`Страница ${pageNo}`, pageWidth - margin, 16, { align: "right" });
    doc.setDrawColor(220, 226, 235);
    doc.line(margin, 26, pageWidth - margin, 26);
  };

  const drawTableHeader = (y) => {
    let x = margin;
    doc.setFillColor(243, 246, 251);
    doc.rect(margin, y - 4, pageWidth - margin * 2, rowHeight + 2, "F");
    doc.setTextColor(45, 55, 72);
    doc.setFontSize(8);
    columns.forEach((col) => {
      doc.text(col.title, x + 1, y, { align: "left" });
      x += col.width;
    });
    doc.setDrawColor(220, 226, 235);
    doc.line(margin, y + 2, pageWidth - margin, y + 2);
  };

  const drawRow = (row, y, stripe) => {
    if (stripe) {
      doc.setFillColor(250, 251, 253);
      doc.rect(margin, y - 4, pageWidth - margin * 2, rowHeight, "F");
    }
    let x = margin;
    doc.setTextColor(31, 42, 55);
    doc.setFontSize(8);
    columns.forEach((col) => {
      const value = String(row[col.key] ?? "");
      const cellX = col.align === "right" ? x + col.width - 1 : col.align === "center" ? x + col.width / 2 : x + 1;
      doc.text(value, cellX, y, { align: col.align || "left", maxWidth: col.width - 2 });
      x += col.width;
    });
    doc.setDrawColor(236, 240, 245);
    doc.line(margin, y + 2, pageWidth - margin, y + 2);
  };

  let pageNo = 1;
  doc.setFont("helvetica", "normal");
  drawHeader(pageNo);
  drawTableHeader(tableTop);
  let y = tableTop + 8;

  normalizedRows.forEach((row, idx) => {
    if (y > tableBottom) {
      doc.addPage();
      pageNo += 1;
      drawHeader(pageNo);
      drawTableHeader(tableTop);
      y = tableTop + 8;
    }
    drawRow(row, y, idx % 2 === 1);
    y += rowHeight;
  });

  if (y > tableBottom - 18) {
    doc.addPage();
    pageNo += 1;
    drawHeader(pageNo);
    y = 38;
  }

  doc.setFillColor(240, 247, 250);
  doc.roundedRect(margin, y + 4, pageWidth - margin * 2, 16, 2, 2, "F");
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10);
  doc.text(
    `Итоги: отчётов ${totals.count} | заявлено ${fmt.format(totals.claimed)} | одобрено ${fmt.format(
      totals.approved
    )} | сумма выплат ${fmt.format(Math.round(totals.payout))} ₽`,
    margin + 2,
    y + 14
  );

  doc.save("reports-filtered.pdf");
  showToast("PDF выгружен", "success");
}

/** Применяет тему и подсказки из localStorage (экран настроек убран). */
function applyStoredUIPreferences() {
  const uiHints = localStorage.getItem("settings.uiHints") !== "0";
  const theme = localStorage.getItem("settings.theme") || "light";
  document.body.setAttribute("data-theme", theme);
  document.body.classList.toggle("ui-hints-off", !uiHints);
  const role = localStorage.getItem("settings.role") || "admin";
  syncSidebarRole(role);
  updateSessionMeta();
}

function applyRoleRestrictions(role) {
  const permissions = {
    admin: [
      "dashboard",
      "map",
      "tasks",
      "planning",
      "users",
      "checks",
      "reports",
      "messages",
      "org-users",
      "org-roles",
      "org-directories"
    ],
    moderator: ["dashboard", "map", "tasks", "planning", "users", "checks", "reports", "messages"],
    operator: ["dashboard", "map", "tasks", "planning", "reports", "messages"],
    worker: ["dashboard", "map", "tasks", "planning", "reports", "messages"]
  };
  const allowed = permissions[role] || permissions.admin;
  document.querySelectorAll(".menu-item[data-view]").forEach((item) => {
    const permitted = allowed.includes(item.dataset.view);
    item.classList.toggle("disabled", !permitted);
  });
  if (!allowed.includes(currentViewName) && window.__showView) {
    window.__showView(allowed[0]);
  }
  syncSidebarRole(role);
}

function sanitizePlanValue(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.floor(num);
}

function buildEmptyTypePlan() {
  return PLANNING_TASK_TYPES.reduce((acc, type) => {
    acc[type] = 0;
    return acc;
  }, {});
}

function buildEmptyPeriodPlan() {
  return { day: buildEmptyTypePlan(), week: buildEmptyTypePlan(), month: buildEmptyTypePlan() };
}

function normalizePeriodPlan(data) {
  return {
    day: PLANNING_TASK_TYPES.reduce((acc, type) => {
      acc[type] = sanitizePlanValue(data?.day?.[type]);
      return acc;
    }, {}),
    week: PLANNING_TASK_TYPES.reduce((acc, type) => {
      acc[type] = sanitizePlanValue(data?.week?.[type]);
      return acc;
    }, {}),
    month: PLANNING_TASK_TYPES.reduce((acc, type) => {
      acc[type] = sanitizePlanValue(data?.month?.[type]);
      return acc;
    }, {})
  };
}

function readPlanStoreByDate() {
  try {
    const raw = localStorage.getItem(PLAN_TARGETS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const normalizeDatePlanEntry = (entry) => {
      if (!entry || typeof entry !== "object") {
        return { all: buildEmptyPeriodPlan() };
      }
      if ("day" in entry || "week" in entry || "month" in entry) {
        return { all: normalizePeriodPlan(entry) };
      }
      const result = {};
      Object.entries(entry).forEach(([cityKey, cityData]) => {
        result[cityKey] = normalizePeriodPlan(cityData);
      });
      if (!result.all) result.all = buildEmptyPeriodPlan();
      return result;
    };
    if ("day" in parsed || "week" in parsed || "month" in parsed) {
      return { [selectedPlanningDate]: { all: normalizePeriodPlan(parsed) } };
    }
    return Object.entries(parsed).reduce((acc, [dateKey, dateData]) => {
      acc[dateKey] = normalizeDatePlanEntry(dateData);
      return acc;
    }, {});
  } catch (_error) {
    return {};
  }
}

function getPlanTargetsByDate(dateYmd, cityKey = "all") {
  const store = readPlanStoreByDate();
  const byCity = store[dateYmd];
  if (!byCity) return buildEmptyPeriodPlan();
  return byCity[cityKey] || byCity.all || buildEmptyPeriodPlan();
}

function readPlanTargets() {
  return getPlanTargetsByDate(selectedPlanningDate, selectedPlanningCity);
}

function renderPlanningSummary() {
  const targets = readPlanTargets();
  const selectedPeriod = document.getElementById("planning-period-select")?.value || "day";
  const summary = document.getElementById("planning-summary");
  if (summary) {
    const getAnchorDate = () => new Date(`${selectedPlanningDate}T12:00:00`);
    const rangeForPeriod = (period) => {
      const end = getAnchorDate();
      const start = new Date(end);
      if (period === "week") {
        const day = end.getDay(); // 0=Sun, 1=Mon, ... 6=Sat
        const deltaToMonday = day === 0 ? 6 : day - 1;
        start.setDate(end.getDate() - deltaToMonday);
        end.setDate(start.getDate() + 6);
      } else if (period === "month") {
        start.setDate(1);
        end.setMonth(start.getMonth() + 1, 0);
      }
      return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
    };
    const factForPeriodType = (period, taskType) => {
      const { start, end } = rangeForPeriod(period);
      const shiftById = Object.fromEntries(latestShifts.map((shift) => [shift.id, shift]));
      return latestReports.reduce((acc, report) => {
        if (report.status !== "approved") return acc;
        const reportDate = (report.createdAtISO || "").slice(0, 10);
        if (reportDate < start || reportDate > end) return acc;
        const shift = shiftById[report.shiftId];
        if (!shift || shift.taskType !== taskType) return acc;
        if (selectedPlanningCity !== "all" && dashboardCityForShift(shift) !== selectedPlanningCity) return acc;
        return acc + (taskType === "apm_distribution" ? Number(report.approvedUnits) || 0 : 1);
      }, 0);
    };
    const block = (periodName, periodKey, data) => {
      const facts = {
        picket: factForPeriodType(periodKey, "picket"),
        poster_pasting: factForPeriodType(periodKey, "poster_pasting"),
        apm_distribution: factForPeriodType(periodKey, "apm_distribution"),
        mailbox_distribution: factForPeriodType(periodKey, "mailbox_distribution"),
        small_tasks: factForPeriodType(periodKey, "small_tasks"),
        contacts_collection: factForPeriodType(periodKey, "contacts_collection")
      };
      const total = PLANNING_TASK_TYPES.reduce((sum, type) => sum + (data[type] || 0), 0);
      const factTotal = PLANNING_TASK_TYPES.reduce((sum, type) => sum + (facts[type] || 0), 0);
      const completion = pct(factTotal, total || 1);
      const active = selectedPeriod === periodKey ? " <strong>(выбран)</strong>" : "";
      const cityLabel = selectedPlanningCity === "all" ? "Вся область" : selectedPlanningCity;
      return `<div><strong>${periodName}:</strong> ` +
        `Пикеты ${fmt.format(data.picket || 0)}, ` +
        `Расклейка ${fmt.format(data.poster_pasting || 0)}, ` +
        `АПМ ${fmt.format(data.apm_distribution || 0)}, ` +
        `Раскидка ${fmt.format(data.mailbox_distribution || 0)}, ` +
        `Малые дела ${fmt.format(data.small_tasks || 0)}, ` +
        `Контакты ${fmt.format(data.contacts_collection || 0)} · ` +
        `итого план ${fmt.format(total)}, факт ${fmt.format(factTotal)}, выполнение ${completion}% · ${cityLabel}${active}</div>`;
    };
    summary.innerHTML = [
      block("День", "day", targets.day),
      block("Неделя", "week", targets.week),
      block("Месяц", "month", targets.month)
    ].join("");
  }
}

function setupPlanningForm() {
  const form = document.getElementById("planning-form");
  if (!form) return;
  const citySelect = document.getElementById("planning-city-select");
  const periodSelect = document.getElementById("planning-period-select");
  const inputByType = {
    picket: document.getElementById("plan-target-picket"),
    poster_pasting: document.getElementById("plan-target-poster"),
    apm_distribution: document.getElementById("plan-target-apm"),
    mailbox_distribution: document.getElementById("plan-target-mailbox"),
    small_tasks: document.getElementById("plan-target-small"),
    contacts_collection: document.getElementById("plan-target-contacts")
  };
  const status = document.getElementById("planning-status");
  if (!citySelect || !periodSelect || Object.values(inputByType).some((input) => !input)) return;

  if (citySelect instanceof HTMLSelectElement) {
    citySelect.innerHTML = [
      '<option value="all">Вся область</option>',
      ...DASHBOARD_ACTIVITY_CITY_POINTS.map((item) => `<option value="${escapeHtml(item.city)}">${escapeHtml(item.city)}</option>`)
    ].join("");
    const savedCity = localStorage.getItem(PLAN_CITY_STORAGE_KEY);
    if (savedCity && (savedCity === "all" || DASHBOARD_ACTIVITY_CITY_POINTS.some((item) => item.city === savedCity))) {
      selectedPlanningCity = savedCity;
    }
    citySelect.value = selectedPlanningCity;
  }

  const readTargetsForSelectedDate = () => {
    return getPlanTargetsByDate(selectedPlanningDate);
  };
  const saveTargetsForSelectedDate = (periodData) => {
    const store = readPlanStoreByDate();
    if (!store[selectedPlanningDate]) store[selectedPlanningDate] = { all: buildEmptyPeriodPlan() };
    store[selectedPlanningDate][selectedPlanningCity] = normalizePeriodPlan(periodData);
    localStorage.setItem(PLAN_TARGETS_STORAGE_KEY, JSON.stringify(store));
  };
  const renderPlanningCalendar = () => {
    const strip = document.getElementById("planning-calendar-strip");
    if (!strip) return;
    const base = new Date();
    base.setDate(base.getDate() + planningCalendarOffset);
    const days = Array.from({ length: 14 }, (_, idx) => {
      const d = new Date(base);
      d.setDate(base.getDate() + idx);
      return d;
    });
    strip.innerHTML = days
      .map((date) => {
        const iso = formatISODate(date);
        const label = date.toLocaleDateString("ru-RU", { weekday: "short" });
        const day = date.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
        return `<button type="button" class="cal-day ${iso === selectedPlanningDate ? "active" : ""}" data-planning-date="${iso}">
        <span>${label}</span><strong>${day}</strong>
      </button>`;
      })
      .join("");
    const cap = document.getElementById("planning-calendar-caption");
    if (cap) {
      const d = new Date(selectedPlanningDate + "T12:00:00");
      cap.textContent = `Планы на дату: ${d.toLocaleDateString("ru-RU", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric"
      })}`;
    }
    strip.querySelectorAll("[data-planning-date]").forEach((node) => {
      node.addEventListener("click", () => {
        selectedPlanningDate = node.getAttribute("data-planning-date");
        renderPlanningCalendar();
        loadPeriodToInputs();
        renderPlanningSummary();
        if (status) status.textContent = "Дата изменена.";
        renderDashboardPeriodViews(latestShifts, latestReports);
      });
    });
  };

  const loadPeriodToInputs = () => {
    const allTargets = readTargetsForSelectedDate();
    const period = periodSelect.value;
    const periodTargets = allTargets[period] || {};
    PLANNING_TASK_TYPES.forEach((type) => {
      inputByType[type].value = String(sanitizePlanValue(periodTargets[type]));
    });
  };

  const savedPeriod = localStorage.getItem(PLAN_PERIOD_STORAGE_KEY);
  if (savedPeriod === "day" || savedPeriod === "week" || savedPeriod === "month") {
    periodSelect.value = savedPeriod;
  }
  renderPlanningCalendar();
  loadPeriodToInputs();
  renderPlanningSummary();

  document.getElementById("planning-cal-prev")?.addEventListener("click", () => {
    planningCalendarOffset -= 7;
    renderPlanningCalendar();
  });
  document.getElementById("planning-cal-next")?.addEventListener("click", () => {
    planningCalendarOffset += 7;
    renderPlanningCalendar();
  });

  citySelect.addEventListener("change", () => {
    selectedPlanningCity = citySelect.value || "all";
    localStorage.setItem(PLAN_CITY_STORAGE_KEY, selectedPlanningCity);
    loadPeriodToInputs();
    renderPlanningSummary();
    if (status) status.textContent = `Город: ${citySelect.options[citySelect.selectedIndex]?.text || ""}`;
  });

  periodSelect.addEventListener("change", () => {
    localStorage.setItem(PLAN_PERIOD_STORAGE_KEY, periodSelect.value);
    loadPeriodToInputs();
    renderPlanningSummary();
    if (status) status.textContent = `Период: ${periodSelect.options[periodSelect.selectedIndex]?.text || ""}`;
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const allTargets = readTargetsForSelectedDate();
    const period = periodSelect.value;
    const nextByType = {};
    PLANNING_TASK_TYPES.forEach((type) => {
      nextByType[type] = sanitizePlanValue(inputByType[type].value);
      inputByType[type].value = String(nextByType[type]);
    });
    const next = {
      ...allTargets,
      [period]: nextByType
    };
    localStorage.setItem(PLAN_PERIOD_STORAGE_KEY, period);
    saveTargetsForSelectedDate(next);
    renderPlanningSummary();
    renderDashboardPeriodViews(latestShifts, latestReports);
    if (status) status.textContent = "Планы по выбранному периоду сохранены.";
    showToast("Планы обновлены", "success");
  });
}

function setupDraftPersistence() {
  const formIds = ["picket-form", "poster-form", "apm-form", "mailbox-form", "small-form", "contacts-form"];
  formIds.forEach((formId) => {
    const form = document.getElementById(formId);
    if (!form) return;
    const key = `draft.${formId}`;
    const raw = localStorage.getItem(key);
    if (raw) {
      const data = JSON.parse(raw);
      Object.entries(data).forEach(([field, value]) => {
        const input = form.querySelector(`#${field}`);
        if (input) input.value = value;
      });
    }
    form.addEventListener("input", () => {
      const data = {};
      form.querySelectorAll("input,select,textarea").forEach((el) => {
        if (el.id) data[el.id] = el.value;
      });
      localStorage.setItem(key, JSON.stringify(data));
    });
  });
}

function chartGridColor() {
  return document.body.getAttribute("data-theme") === "dark" ? "#2c3b55" : "#e4eaf2";
}

function chartTextColor() {
  return document.body.getAttribute("data-theme") === "dark" ? "#c9d5e8" : "#475569";
}

function initPicketMap() {
  picketMap = L.map("picket-map").setView([59.22, 39.89], 8);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap"
  }).addTo(picketMap);

  if (regionGeoJSON) {
    const regionLayer = L.geoJSON(regionGeoJSON, {
      style: { color: "#0f766e", weight: 2, fillColor: "#14b8a6", fillOpacity: 0.08 }
    }).addTo(picketMap);
    picketMap.fitBounds(regionLayer.getBounds(), { padding: [10, 10] });
  }
  picketMap.on("click", (event) => {
    const maxWorkers = getPicketMaxWorkers();
    if (picketState.points.length >= maxWorkers) {
      showToast(`Уже отмечено ${maxWorkers} точек (равно лимиту исполнителей). Увеличьте лимит или нажмите «Очистить точки».`, "error");
      return;
    }
    const point = { lat: Number(event.latlng.lat.toFixed(6)), lng: Number(event.latlng.lng.toFixed(6)) };
    picketState.points.push(point);
    redrawPicketMarkers();
  });
  updatePicketMarkersUi();
}

function getPosterMaxWorkers() {
  return readWorkersInput("poster-workers");
}

function resizePosterZonesArray(maxWorkers) {
  while (posterState.zones.length < maxWorkers) {
    posterState.zones.push([]);
    posterState.realStatsByZone.push(null);
    posterState.statsKeyByZone.push("");
    posterState.pendingZoneStatRid.push(0);
  }
  while (posterState.zones.length > maxWorkers) {
    posterState.zones.pop();
    posterState.realStatsByZone.pop();
    posterState.statsKeyByZone.pop();
    posterState.pendingZoneStatRid.pop();
  }
  if (posterState.activeZoneIndex >= maxWorkers) {
    posterState.activeZoneIndex = Math.max(0, maxWorkers - 1);
  }
}

function fallbackBuildingStatsFromPolygon(pts) {
  const areaKm2 = polygonAreaKm2(pts);
  const houses = Math.max(1, Math.round(areaKm2 * 220));
  const entrances = Math.max(1, Math.round(houses * 3.2));
  return { areaKm2, houses, entrances };
}

function syncPosterActiveZoneSelect(maxWorkers) {
  const sel = document.getElementById("poster-active-zone");
  if (!sel || !(sel instanceof HTMLSelectElement)) return;
  sel.innerHTML = "";
  for (let i = 0; i < maxWorkers; i += 1) {
    const opt = document.createElement("option");
    opt.value = String(i);
    const n = posterState.zones[i]?.length ?? 0;
    opt.textContent = `Зона ${i + 1} (${n} вершин)`;
    sel.appendChild(opt);
  }
  const idx = Math.min(Math.max(0, posterState.activeZoneIndex), maxWorkers - 1);
  posterState.activeZoneIndex = idx;
  sel.value = String(idx);
}

function updatePosterStatsText() {
  const el = document.getElementById("poster-stats");
  if (!el) return;
  const maxW = getPosterMaxWorkers();
  const zi = posterState.activeZoneIndex;
  const activePts = posterState.zones[zi] ?? [];

  const lines = [];
  lines.push(`Редактируется зона ${zi + 1} из ${maxW}. Выберите номер зоны ниже, чтобы менять другой контур.`);

  let readyZones = 0;
  for (let i = 0; i < maxW; i += 1) {
    const z = posterState.zones[i] ?? [];
    if (z.length >= 3) readyZones += 1;
  }
  lines.push(`Готово контуров: ${readyZones} из ${maxW} (у каждого минимум 3 вершины).`);

  if (activePts.length === 0) {
    lines.push("Кликайте по карте, чтобы добавить вершины контура этой зоны.");
  } else if (activePts.length < 3) {
    lines.push(`В текущей зоне вершин: ${activePts.length} (нужно минимум 3).`);
  } else {
    const fb = fallbackBuildingStatsFromPolygon(activePts);
    const rs = posterState.realStatsByZone[zi];
    if (rs && String(rs.source || "").toLowerCase() === "nashdom") {
      lines.push(
        `Текущая зона: ${fb.areaKm2.toFixed(2)} км² | дома: ${rs.houses} | подъезды: ${rs.entrances} | квартиры: ${rs.apartments} (NashDom)`
      );
    } else {
      lines.push(`Текущая зона: ${fb.areaKm2.toFixed(2)} км² | нет подтвержденных данных NashDom`);
    }
  }

  const totals = posterState.zones.reduce(
    (acc, z, i) => {
      if (z.length < 3) return acc;
      const rs = posterState.realStatsByZone[i];
      if (!rs || String(rs.source || "").toLowerCase() !== "nashdom") return acc;
      acc.entrances += Number(rs.entrances) || 0;
      acc.houses += Number(rs.houses) || 0;
      acc.apartments += Number(rs.apartments) || 0;
      return acc;
    },
    { houses: 0, entrances: 0, apartments: 0 }
  );
  if (readyZones === maxW && totals.houses > 0) {
    lines.push(
      `Итого по всем зонам: домов ${totals.houses}, подъездов ${totals.entrances}, квартир ${totals.apartments}.`
    );
  } else if (readyZones === maxW) {
    lines.push("Итого: нет подтвержденных данных NashDom по зонам.");
  }

  el.textContent = lines.join(" ");
}

function buildingPopupHtml(props) {
  const address = props?.address || "Адрес не определен";
  const entrances = Number(props?.entrances) || 0;
  const apartments = Number(props?.apartments) || 0;
  const levels = Number(props?.levels) || 0;
  const yearBuilt = Number(props?.yearBuilt) || 0;
  const source = String(props?.source || "osm");
  return `
    <div>
      <strong>${escapeHtml(address)}</strong><br />
      Подъездов: ${fmt.format(entrances)}<br />
      Квартир: ${fmt.format(apartments)}<br />
      ${levels ? `Этажей: ${fmt.format(levels)}<br />` : ""}
      ${yearBuilt ? `Год: ${fmt.format(yearBuilt)}<br />` : ""}
      Источник: ${escapeHtml(source)}
    </div>
  `;
}

async function fetchBuildingsForPolygon(polygon) {
  const key = JSON.stringify(polygon);
  if (BUILDINGS_OVERLAY_CACHE.has(key)) return BUILDINGS_OVERLAY_CACHE.get(key);
  const response = await fetch("/api/geo/buildings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ polygon })
  });
  if (!response.ok) return null;
  const data = await response.json();
  BUILDINGS_OVERLAY_CACHE.set(key, data);
  return data;
}

async function refreshPosterBuildingsOverlay() {
  if (!posterMap) return;
  if (posterBuildingsLayer) {
    posterBuildingsLayer.remove();
    posterBuildingsLayer = null;
  }
  const polygon = posterState.zones[posterState.activeZoneIndex] || [];
  if (!Array.isArray(polygon) || polygon.length < 3) return;
  const fc = await fetchBuildingsForPolygon(polygon).catch(() => null);
  if (!fc || !Array.isArray(fc.features) || !fc.features.length) return;
  posterBuildingsLayer = L.geoJSON(fc, {
    style: { color: "#64748b", weight: 1, fillColor: "#94a3b8", fillOpacity: 0.16 },
    onEachFeature: (feature, layer) => {
      layer.bindPopup(buildingPopupHtml(feature.properties || {}));
    }
  }).addTo(posterMap);
}

async function refreshPosterZoneStat(zoneIndex) {
  const pts = posterState.zones[zoneIndex];
  if (!pts || pts.length < 3) {
    posterState.realStatsByZone[zoneIndex] = null;
    posterState.statsKeyByZone[zoneIndex] = "";
    updatePosterStatsText();
    return;
  }
  const key = JSON.stringify(pts);
  if (posterState.statsKeyByZone[zoneIndex] === key && posterState.realStatsByZone[zoneIndex]) return;

  const rid = ++posterState.zoneStatNonce;
  posterState.pendingZoneStatRid[zoneIndex] = rid;

  try {
    const response = await fetch("/api/geo/building-stats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ polygon: pts })
    });
    const data = await response.json();
    if (posterState.pendingZoneStatRid[zoneIndex] !== rid) return;
    if (!response.ok) throw new Error(data.error || "OSM error");
    posterState.realStatsByZone[zoneIndex] = {
      houses: Number(data.houses) || 0,
      entrances: Number(data.entrances) || 0,
      apartments: Number(data.apartments) || 0,
      source: String(data.source || "nashdom")
    };
    posterState.statsKeyByZone[zoneIndex] = key;
  } catch (_error) {
    if (posterState.pendingZoneStatRid[zoneIndex] !== rid) return;
    posterState.realStatsByZone[zoneIndex] = null;
    posterState.statsKeyByZone[zoneIndex] = "";
  }
  updatePosterStatsText();
}

function redrawPosterZones() {
  if (!posterMap) return;
  const maxW = getPosterMaxWorkers();
  resizePosterZonesArray(maxW);
  if (posterPreviewLayer) posterPreviewLayer.remove();
  posterPreviewLayer = L.layerGroup();

  posterState.zones.forEach((zonePts, zi) => {
    const hue = (zi * 47) % 360;
    const stroke = `hsl(${hue} 75% 42%)`;
    const fill = `hsl(${hue} 70% 52%)`;
    zonePts.forEach((pt) => {
      L.circleMarker([pt.lat, pt.lng], {
        radius: 5,
        color: stroke,
        weight: 2,
        fillColor: fill,
        fillOpacity: 0.85
      }).addTo(posterPreviewLayer);
    });
    if (zonePts.length >= 3) {
      L.polygon(zonePts, {
        color: stroke,
        fillColor: fill,
        fillOpacity: 0.16,
        weight: 2
      }).addTo(posterPreviewLayer);
    }
  });

  posterPreviewLayer.addTo(posterMap);
  syncPosterActiveZoneSelect(maxW);
  updatePosterStatsText();

  posterState.zones.forEach((_z, i) => {
    void refreshPosterZoneStat(i);
  });
  void refreshPosterBuildingsOverlay();
}

function initPosterMap() {
  posterMap = L.map("poster-map").setView([59.22, 39.89], 8);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap"
  }).addTo(posterMap);
  if (regionGeoJSON) {
    const regionLayer = L.geoJSON(regionGeoJSON, {
      style: { color: "#0f766e", weight: 2, fillColor: "#14b8a6", fillOpacity: 0.08 }
    }).addTo(posterMap);
    posterMap.fitBounds(regionLayer.getBounds(), { padding: [10, 10] });
  }
  posterMap.on("click", (event) => {
    const maxW = getPosterMaxWorkers();
    resizePosterZonesArray(maxW);
    const point = { lat: Number(event.latlng.lat.toFixed(6)), lng: Number(event.latlng.lng.toFixed(6)) };
    posterState.zones[posterState.activeZoneIndex].push(point);
    redrawPosterZones();
  });
  resizePosterZonesArray(getPosterMaxWorkers());
  redrawPosterZones();
}

function redrawApmMarkers() {
  if (!apmMap) return;
  const maxWorkers = readWorkersInput("apm-workers");
  if (!apmMarkersLayer) apmMarkersLayer = L.layerGroup().addTo(apmMap);
  apmMarkersLayer.clearLayers();
  apmState.points.forEach((pt, idx) => {
    L.marker([pt.lat, pt.lng])
      .bindPopup(`Точка раздачи АПМ ${idx + 1} из ${maxWorkers}`)
      .addTo(apmMarkersLayer);
  });
  updateWorkerPointsTaskStats("apm-stats", apmState.points.length, maxWorkers, "раздача АПМ");
}

function initApmMap() {
  apmMap = L.map("apm-map").setView([59.22, 39.89], 8);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap"
  }).addTo(apmMap);
  if (regionGeoJSON) {
    const regionLayer = L.geoJSON(regionGeoJSON, {
      style: { color: "#0f766e", weight: 2, fillColor: "#14b8a6", fillOpacity: 0.08 }
    }).addTo(apmMap);
    apmMap.fitBounds(regionLayer.getBounds(), { padding: [10, 10] });
  }
  apmMap.on("click", (event) => {
    const maxWorkers = readWorkersInput("apm-workers");
    if (apmState.points.length >= maxWorkers) {
      showToast(
        `Уже отмечено ${maxWorkers} точек (по числу исполнителей). Увеличьте лимит или нажмите «Очистить точки».`,
        "error"
      );
      return;
    }
    apmState.points.push({
      lat: Number(event.latlng.lat.toFixed(6)),
      lng: Number(event.latlng.lng.toFixed(6))
    });
    redrawApmMarkers();
  });
  redrawApmMarkers();
}

function getMailboxMaxWorkers() {
  return readWorkersInput("mailbox-workers");
}

function resizeMailboxZonesArray(maxWorkers) {
  while (mailboxState.zones.length < maxWorkers) {
    mailboxState.zones.push([]);
    mailboxState.realStatsByZone.push(null);
    mailboxState.statsKeyByZone.push("");
    mailboxState.pendingZoneStatRid.push(0);
  }
  while (mailboxState.zones.length > maxWorkers) {
    mailboxState.zones.pop();
    mailboxState.realStatsByZone.pop();
    mailboxState.statsKeyByZone.pop();
    mailboxState.pendingZoneStatRid.pop();
  }
  if (mailboxState.activeZoneIndex >= maxWorkers) {
    mailboxState.activeZoneIndex = Math.max(0, maxWorkers - 1);
  }
}

function syncMailboxActiveZoneSelect(maxWorkers) {
  const sel = document.getElementById("mailbox-active-zone");
  if (!sel || !(sel instanceof HTMLSelectElement)) return;
  sel.innerHTML = "";
  for (let i = 0; i < maxWorkers; i += 1) {
    const opt = document.createElement("option");
    opt.value = String(i);
    const n = mailboxState.zones[i]?.length ?? 0;
    opt.textContent = `Зона ${i + 1} (${n} вершин)`;
    sel.appendChild(opt);
  }
  const idx = Math.min(Math.max(0, mailboxState.activeZoneIndex), maxWorkers - 1);
  mailboxState.activeZoneIndex = idx;
  sel.value = String(idx);
}

function updateMailboxStatsText() {
  const el = document.getElementById("mailbox-stats");
  if (!el) return;
  const maxW = getMailboxMaxWorkers();
  const zi = mailboxState.activeZoneIndex;
  const activePts = mailboxState.zones[zi] ?? [];

  const lines = [];
  lines.push(`Редактируется зона раскидки ${zi + 1} из ${maxW}. Выберите номер зоны ниже, чтобы править другой участок.`);

  let readyZones = 0;
  for (let i = 0; i < maxW; i += 1) {
    if ((mailboxState.zones[i] ?? []).length >= 3) readyZones += 1;
  }
  lines.push(`Готово контуров: ${readyZones} из ${maxW} (у каждого минимум 3 вершины).`);

  if (activePts.length === 0) {
    lines.push("Обведите на карте территорию этой зоны кликами (минимум 3 точки).");
  } else if (activePts.length < 3) {
    lines.push(`В текущей зоне вершин: ${activePts.length} (нужно минимум 3).`);
  } else {
    const fb = fallbackBuildingStatsFromPolygon(activePts);
    const rs = mailboxState.realStatsByZone[zi];
    if (rs && String(rs.source || "").toLowerCase() === "nashdom") {
      lines.push(
        `Текущая зона: ${fb.areaKm2.toFixed(2)} км² | домов: ${rs.houses} | подъездов: ${rs.entrances} | квартир: ${rs.apartments} (NashDom)`
      );
    } else {
      lines.push(`Текущая зона: ${fb.areaKm2.toFixed(2)} км² | нет подтвержденных данных NashDom`);
    }
  }

  const totals = mailboxState.zones.reduce(
    (acc, z, i) => {
      if (z.length < 3) return acc;
      const rs = mailboxState.realStatsByZone[i];
      if (!rs || String(rs.source || "").toLowerCase() !== "nashdom") return acc;
      acc.entrances += Number(rs.entrances) || 0;
      acc.houses += Number(rs.houses) || 0;
      acc.apartments += Number(rs.apartments) || 0;
      return acc;
    },
    { houses: 0, entrances: 0, apartments: 0 }
  );
  if (readyZones === maxW && totals.houses > 0) {
    lines.push(
      `Итого по всем зонам: домов ${totals.houses}, подъездов ${totals.entrances}, квартир ${totals.apartments}.`
    );
  } else if (readyZones === maxW) {
    lines.push("Итого: нет подтвержденных данных NashDom по зонам.");
  }

  const entrancesInput = document.getElementById("mailbox-entrances");
  if (entrancesInput instanceof HTMLInputElement) {
    entrancesInput.value = String(Math.max(0, totals.entrances));
  }
  const apartmentsInput = document.getElementById("mailbox-apartments");
  if (apartmentsInput instanceof HTMLInputElement) {
    apartmentsInput.value = String(Math.max(0, totals.apartments));
  }

  el.textContent = lines.join(" ");
}

function buildMailboxGeoTotals() {
  return mailboxState.zones.reduce(
    (acc, z, i) => {
    if (z.length < 3) return acc;
    const rs = mailboxState.realStatsByZone[i];
      if (!rs || String(rs.source || "").toLowerCase() !== "nashdom") return acc;
      acc.entrances += Number(rs.entrances) || 0;
      acc.houses += Number(rs.houses) || 0;
      acc.apartments += Number(rs.apartments) || 0;
      return acc;
    },
    { houses: 0, entrances: 0, apartments: 0 }
  );
}

async function refreshMailboxBuildingsOverlay() {
  if (!mailboxMap) return;
  if (mailboxBuildingsLayer) {
    mailboxBuildingsLayer.remove();
    mailboxBuildingsLayer = null;
  }
  const polygon = mailboxState.zones[mailboxState.activeZoneIndex] || [];
  if (!Array.isArray(polygon) || polygon.length < 3) return;
  const fc = await fetchBuildingsForPolygon(polygon).catch(() => null);
  if (!fc || !Array.isArray(fc.features) || !fc.features.length) return;
  mailboxBuildingsLayer = L.geoJSON(fc, {
    style: { color: "#475569", weight: 1, fillColor: "#cbd5e1", fillOpacity: 0.14 },
    onEachFeature: (feature, layer) => {
      layer.bindPopup(buildingPopupHtml(feature.properties || {}));
    }
  }).addTo(mailboxMap);
}

async function refreshMailboxZoneStat(zoneIndex) {
  const pts = mailboxState.zones[zoneIndex];
  if (!pts || pts.length < 3) {
    mailboxState.realStatsByZone[zoneIndex] = null;
    mailboxState.statsKeyByZone[zoneIndex] = "";
    updateMailboxStatsText();
    return;
  }
  const key = JSON.stringify(pts);
  if (mailboxState.statsKeyByZone[zoneIndex] === key && mailboxState.realStatsByZone[zoneIndex]) return;

  const rid = ++mailboxState.zoneStatNonce;
  mailboxState.pendingZoneStatRid[zoneIndex] = rid;

  try {
    const response = await fetch("/api/geo/building-stats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ polygon: pts })
    });
    const data = await response.json();
    if (mailboxState.pendingZoneStatRid[zoneIndex] !== rid) return;
    if (!response.ok) throw new Error(data.error || "OSM error");
    mailboxState.realStatsByZone[zoneIndex] = {
      houses: Number(data.houses) || 0,
      entrances: Number(data.entrances) || 0,
      apartments: Number(data.apartments) || 0,
      source: String(data.source || "nashdom")
    };
    mailboxState.statsKeyByZone[zoneIndex] = key;
  } catch (_error) {
    if (mailboxState.pendingZoneStatRid[zoneIndex] !== rid) return;
    mailboxState.realStatsByZone[zoneIndex] = null;
    mailboxState.statsKeyByZone[zoneIndex] = "";
  }
  updateMailboxStatsText();
}

function redrawMailboxZones() {
  if (!mailboxMap) return;
  const maxW = getMailboxMaxWorkers();
  resizeMailboxZonesArray(maxW);
  if (mailboxPreviewLayer) mailboxPreviewLayer.remove();
  mailboxPreviewLayer = L.layerGroup();

  mailboxState.zones.forEach((zonePts, zi) => {
    const hue = (zi * 53) % 360;
    const stroke = `hsl(${hue} 72% 38%)`;
    const fill = `hsl(${hue} 65% 48%)`;
    zonePts.forEach((pt) => {
      L.circleMarker([pt.lat, pt.lng], {
        radius: 5,
        color: stroke,
        weight: 2,
        fillColor: fill,
        fillOpacity: 0.85
      }).addTo(mailboxPreviewLayer);
    });
    if (zonePts.length >= 3) {
      L.polygon(zonePts, {
        color: stroke,
        fillColor: fill,
        fillOpacity: 0.18,
        weight: 2
      }).addTo(mailboxPreviewLayer);
    }
  });

  mailboxPreviewLayer.addTo(mailboxMap);
  syncMailboxActiveZoneSelect(maxW);
  updateMailboxStatsText();

  mailboxState.zones.forEach((_z, i) => {
    void refreshMailboxZoneStat(i);
  });
  void refreshMailboxBuildingsOverlay();
}

function initMailboxMap() {
  mailboxMap = L.map("mailbox-map").setView([59.22, 39.89], 8);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap"
  }).addTo(mailboxMap);
  if (regionGeoJSON) {
    const regionLayer = L.geoJSON(regionGeoJSON, {
      style: { color: "#0f766e", weight: 2, fillColor: "#14b8a6", fillOpacity: 0.08 }
    }).addTo(mailboxMap);
    mailboxMap.fitBounds(regionLayer.getBounds(), { padding: [10, 10] });
  }
  mailboxMap.on("click", (event) => {
    const maxW = getMailboxMaxWorkers();
    resizeMailboxZonesArray(maxW);
    const point = { lat: Number(event.latlng.lat.toFixed(6)), lng: Number(event.latlng.lng.toFixed(6)) };
    mailboxState.zones[mailboxState.activeZoneIndex].push(point);
    redrawMailboxZones();
  });
  resizeMailboxZonesArray(getMailboxMaxWorkers());
  redrawMailboxZones();
}

function redrawSmallMarkers() {
  if (!smallMap) return;
  const maxWorkers = readWorkersInput("small-workers");
  if (!smallMarkersLayer) smallMarkersLayer = L.layerGroup().addTo(smallMap);
  smallMarkersLayer.clearLayers();
  smallState.points.forEach((pt, idx) => {
    L.marker([pt.lat, pt.lng])
      .bindPopup(`Зона малых дел ${idx + 1} из ${maxWorkers}`)
      .addTo(smallMarkersLayer);
  });
  updateWorkerPointsTaskStats("small-stats", smallState.points.length, maxWorkers, "малые дела");
}

function initSmallMap() {
  smallMap = L.map("small-map").setView([59.22, 39.89], 8);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap"
  }).addTo(smallMap);
  if (regionGeoJSON) {
    const regionLayer = L.geoJSON(regionGeoJSON, {
      style: { color: "#0f766e", weight: 2, fillColor: "#14b8a6", fillOpacity: 0.08 }
    }).addTo(smallMap);
    smallMap.fitBounds(regionLayer.getBounds(), { padding: [10, 10] });
  }
  smallMap.on("click", (event) => {
    const maxWorkers = readWorkersInput("small-workers");
    if (smallState.points.length >= maxWorkers) {
      showToast(
        `Уже отмечено ${maxWorkers} точек (по числу исполнителей). Увеличьте лимит или нажмите «Очистить точки».`,
        "error"
      );
      return;
    }
    smallState.points.push({
      lat: Number(event.latlng.lat.toFixed(6)),
      lng: Number(event.latlng.lng.toFixed(6))
    });
    redrawSmallMarkers();
  });
  redrawSmallMarkers();
}

function getContactsMaxWorkers() {
  return readWorkersInput("contacts-workers");
}

function resizeContactsZonesArray(maxWorkers) {
  while (contactsState.zones.length < maxWorkers) {
    contactsState.zones.push([]);
  }
  while (contactsState.zones.length > maxWorkers) {
    contactsState.zones.pop();
  }
  if (contactsState.activeZoneIndex >= maxWorkers) {
    contactsState.activeZoneIndex = Math.max(0, maxWorkers - 1);
  }
}

function syncContactsActiveZoneSelect(maxWorkers) {
  const sel = document.getElementById("contacts-active-zone");
  if (!sel || !(sel instanceof HTMLSelectElement)) return;
  sel.innerHTML = "";
  for (let i = 0; i < maxWorkers; i += 1) {
    const opt = document.createElement("option");
    opt.value = String(i);
    const n = contactsState.zones[i]?.length ?? 0;
    opt.textContent = `Территория ${i + 1} (${n} вершин)`;
    sel.appendChild(opt);
  }
  const idx = Math.min(Math.max(0, contactsState.activeZoneIndex), maxWorkers - 1);
  contactsState.activeZoneIndex = idx;
  sel.value = String(idx);
}

function updateContactsStatsText() {
  const el = document.getElementById("contacts-stats");
  if (!el) return;
  const maxW = getContactsMaxWorkers();
  const zi = contactsState.activeZoneIndex;
  const activePts = contactsState.zones[zi] ?? [];

  const lines = [];
  lines.push(`Редактируется территория сбора контактов ${zi + 1} из ${maxW}. Переключатель ниже — другой исполнитель.`);

  let readyZones = 0;
  let totalArea = 0;
  for (let i = 0; i < maxW; i += 1) {
    const z = contactsState.zones[i] ?? [];
    if (z.length >= 3) {
      readyZones += 1;
      totalArea += polygonAreaKm2(z);
    }
  }
  lines.push(`Готово контуров: ${readyZones} из ${maxW} (у каждого минимум 3 вершины).`);

  if (activePts.length === 0) {
    lines.push("На карте обведите границу территории, где этот исполнитель собирает контакты.");
  } else if (activePts.length < 3) {
    lines.push(`В текущем контуре вершин: ${activePts.length} (нужно минимум 3).`);
  } else {
    const km = polygonAreaKm2(activePts);
    lines.push(`Текущая территория: ~${km.toFixed(2)} км².`);
  }

  if (readyZones === maxW && totalArea > 0) {
    lines.push(`Суммарная площадь территорий: ~${totalArea.toFixed(2)} км².`);
  }

  el.textContent = lines.join(" ");
}

function redrawContactsZones() {
  if (!contactsMap) return;
  const maxW = getContactsMaxWorkers();
  resizeContactsZonesArray(maxW);
  if (contactsPreviewLayer) contactsPreviewLayer.remove();
  contactsPreviewLayer = L.layerGroup();

  contactsState.zones.forEach((zonePts, zi) => {
    const hue = (zi * 61 + 20) % 360;
    const stroke = `hsl(${hue} 70% 40%)`;
    const fill = `hsl(${hue} 65% 50%)`;
    zonePts.forEach((pt) => {
      L.circleMarker([pt.lat, pt.lng], {
        radius: 5,
        color: stroke,
        weight: 2,
        fillColor: fill,
        fillOpacity: 0.85
      }).addTo(contactsPreviewLayer);
    });
    if (zonePts.length >= 3) {
      L.polygon(zonePts, {
        color: stroke,
        fillColor: fill,
        fillOpacity: 0.18,
        weight: 2
      }).addTo(contactsPreviewLayer);
    }
  });

  contactsPreviewLayer.addTo(contactsMap);
  syncContactsActiveZoneSelect(maxW);
  updateContactsStatsText();
}

function initContactsMap() {
  contactsMap = L.map("contacts-map").setView([59.22, 39.89], 8);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap"
  }).addTo(contactsMap);
  if (regionGeoJSON) {
    const regionLayer = L.geoJSON(regionGeoJSON, {
      style: { color: "#0f766e", weight: 2, fillColor: "#14b8a6", fillOpacity: 0.08 }
    }).addTo(contactsMap);
    contactsMap.fitBounds(regionLayer.getBounds(), { padding: [10, 10] });
  }
  contactsMap.on("click", (event) => {
    const maxW = getContactsMaxWorkers();
    resizeContactsZonesArray(maxW);
    const point = { lat: Number(event.latlng.lat.toFixed(6)), lng: Number(event.latlng.lng.toFixed(6)) };
    contactsState.zones[contactsState.activeZoneIndex].push(point);
    redrawContactsZones();
  });
  resizeContactsZonesArray(getContactsMaxWorkers());
  redrawContactsZones();
}

function polygonAreaKm2(points) {
  if (points.length < 3) return 0;
  const R = 6371000;
  const lat0 = (points.reduce((acc, p) => acc + p.lat, 0) / points.length) * (Math.PI / 180);
  const coords = points.map((p) => {
    const x = ((p.lng * Math.PI) / 180) * R * Math.cos(lat0);
    const y = ((p.lat * Math.PI) / 180) * R;
    return { x, y };
  });
  let sum = 0;
  for (let i = 0; i < coords.length; i += 1) {
    const j = (i + 1) % coords.length;
    sum += coords[i].x * coords[j].y - coords[j].x * coords[i].y;
  }
  return Math.abs(sum / 2) / 1_000_000;
}

function zoneCenter(points) {
  const lat = points.reduce((a, p) => a + p.lat, 0) / points.length;
  const lng = points.reduce((a, p) => a + p.lng, 0) / points.length;
  return { lat, lng };
}

async function createShift(payload, messageNode, options = {}) {
  const { reloadAfterSave = true, showSuccessToast = true, successText = "Задание сохранено" } = options;
  messageNode.textContent = "";
  try {
    const res = await fetch("/api/shifts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
      let errText = "Не удалось сохранить задание";
      if (typeof data?.error === "string") {
        errText = data.error;
      } else if (data?.error?.fieldErrors) {
        const firstField = Object.values(data.error.fieldErrors).find((arr) => Array.isArray(arr) && arr.length)?.[0];
        if (typeof firstField === "string") errText = firstField;
      }
      throw new Error(errText);
    }
    messageNode.textContent = successText;
    messageNode.style.color = "#166534";
    if (showSuccessToast) showToast("Задание успешно сохранено", "success");
    if (reloadAfterSave) await loadData();
    return true;
  } catch (error) {
    messageNode.textContent = error.message || "Ошибка";
    messageNode.style.color = "#991b1b";
    return false;
  }
}

async function deleteShiftById(shiftId) {
  const res = await fetch(`/api/shifts/${encodeURIComponent(String(shiftId))}`, { method: "DELETE" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Не удалось удалить задание");
}

async function resolveNearestShortAddress(lat, lng, fallbackLabel) {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      String(lat)
    )}&lon=${encodeURIComponent(String(lng))}&zoom=18&addressdetails=1&accept-language=ru`;
    const res = await fetch(url, {
      headers: { Accept: "application/json" }
    });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    const addr = data?.address || {};
    const street = addr.road || addr.pedestrian || addr.residential || addr.footway || addr.path || addr.cycleway || "";
    const house = addr.house_number || "";
    const city = addr.city || addr.town || addr.village || addr.hamlet || "";
    const short = `${street}${house ? ` ${house}` : ""}${city ? `, ${city}` : ""}`.trim();
    if (short) return short.slice(0, 90);
    const display = String(data?.display_name || "").trim();
    if (display) {
      const parts = display.split(",").map((p) => p.trim()).filter(Boolean);
      return parts.slice(0, 2).join(", ").slice(0, 90);
    }
  } catch (_error) {}
  return fallbackLabel;
}

async function resolveNearestStreetLabel(lat, lng, fallbackLabel) {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      String(lat)
    )}&lon=${encodeURIComponent(String(lng))}&zoom=18&addressdetails=1&accept-language=ru`;
    const res = await fetch(url, {
      headers: { Accept: "application/json" }
    });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    const addr = data?.address || {};
    const street =
      addr.road || addr.pedestrian || addr.residential || addr.footway || addr.path || addr.cycleway || "";
    if (street) return String(street).trim().slice(0, 70);
  } catch (_error) {}
  return fallbackLabel;
}

function splitIntegerAcrossSlots(total, slotCount) {
  const n = Math.max(1, slotCount);
  const t = Math.max(0, Math.floor(total));
  const base = Math.floor(t / n);
  const remainder = t % n;
  return Array.from({ length: n }, (_, i) => base + (i < remainder ? 1 : 0));
}

function splitIntegerByWeights(total, weights) {
  const n = weights.length;
  const t = Math.max(0, Math.floor(total));
  if (n === 0) return [];
  const safe = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const sum = safe.reduce((a, w) => a + w, 0);
  if (sum <= 0) return splitIntegerAcrossSlots(t, n);
  const raw = safe.map((w) => (t * w) / sum);
  const floors = raw.map((x) => Math.floor(x));
  let rem = t - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((x, i) => ({ i, r: x - Math.floor(x) }))
    .sort((a, b) => b.r - a.r);
  for (let k = 0; k < rem; k++) floors[order[k % n].i] += 1;
  return floors;
}

function getPicketMaxWorkers() {
  const raw = Number(document.getElementById("picket-workers")?.value);
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 1;
}

function updatePicketMarkersUi() {
  const maxWorkers = getPicketMaxWorkers();
  const el = document.getElementById("picket-stats");
  if (!el) return;
  const n = picketState.points.length;
  if (n === 0) {
    el.textContent = `Отметьте на карте ${maxWorkers} точек — по одной на каждого исполнителя (сейчас лимит: ${maxWorkers}).`;
    return;
  }
  if (n < maxWorkers) {
    el.textContent = `Точек: ${n} из ${maxWorkers}. Клик по карте добавляет следующую позицию пикета.`;
    return;
  }
  el.textContent = `Готово: ${maxWorkers} точек пикета (по числу исполнителей). Можно очистить и расставить заново.`;
}

function redrawPicketMarkers() {
  if (!picketMap) return;
  if (!picketMarkersLayer) picketMarkersLayer = L.layerGroup().addTo(picketMap);
  picketMarkersLayer.clearLayers();
  picketState.points.forEach((pt, idx) => {
    L.marker([pt.lat, pt.lng])
      .bindPopup(`Пикет ${idx + 1} из ${getPicketMaxWorkers()}`)
      .addTo(picketMarkersLayer);
  });
  updatePicketMarkersUi();
}

function setupTaskBlocks() {
  document.getElementById("picket-workers").addEventListener("input", () => {
    const maxWorkers = getPicketMaxWorkers();
    while (picketState.points.length > maxWorkers) picketState.points.pop();
    redrawPicketMarkers();
  });

  document.getElementById("picket-clear-points")?.addEventListener("click", () => {
    picketState.points = [];
    redrawPicketMarkers();
    showToast("Точки пикета сброшены", "info");
  });

  document.getElementById("picket-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const picketMessage = document.getElementById("picket-message");
    const picketWorkTime = readTaskWorkTime("picket", picketMessage);
    if (!picketWorkTime) return;
    const maxWorkers = getPicketMaxWorkers();
    const totalBooklets = Number(document.getElementById("picket-booklets").value);
    if (picketState.points.length !== maxWorkers) {
      const msg = `Нужно отметить на карте ровно ${maxWorkers} точек (по одной на исполнителя). Сейчас: ${picketState.points.length}.`;
      picketMessage.textContent = msg;
      showToast(msg, "error");
      return;
    }
    const unitShares = splitIntegerAcrossSlots(totalBooklets, maxWorkers);
    const baseTitle = document.getElementById("picket-title").value.trim() || "Пикет";
    const pointAddresses = await Promise.all(
      picketState.points.map((pt, i) =>
        resolveNearestShortAddress(pt.lat, pt.lng, `Точка ${i + 1} (${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)})`)
      )
    );
    let createdCount = 0;
    for (let i = 0; i < picketState.points.length; i += 1) {
      const pt = picketState.points[i];
      const pointAddress = pointAddresses[i];
      const payload = {
        title: baseTitle,
        taskType: "picket",
        payModel: "fixed",
        payValue: Number(document.getElementById("picket-pay").value),
        maxWorkers: 1,
        plannedUnits: unitShares[i],
        settings: {
          bookletTarget: unitShares[i],
          workStartISO: picketWorkTime.startISO,
          workEndISO: picketWorkTime.endISO,
          workStartTime: picketWorkTime.startLabel,
          workEndTime: picketWorkTime.endLabel,
          batchTaskTitle: baseTitle,
          pointLabel: pointAddress
        },
        dateISO: picketWorkTime.startISO,
        points: [
          {
            address: pointAddress,
            lat: pt.lat,
            lng: pt.lng,
            plannedUnits: unitShares[i]
          }
        ]
      };
      const okSingle = await createShift(payload, picketMessage, {
        reloadAfterSave: false,
        showSuccessToast: false,
        successText: `Создано пикетов: ${createdCount + 1}/${picketState.points.length}`
      });
      if (!okSingle) return;
      createdCount += 1;
    }
    await loadData();
    picketMessage.textContent = `Создано ${createdCount} отдельных пикетов`;
    picketMessage.style.color = "#166534";
    showToast(`Создано ${createdCount} отдельных пикетов`, "success");
    const ok = createdCount === picketState.points.length;
    if (ok) {
      picketState.points = [];
      redrawPicketMarkers();
    }
  });

  document.getElementById("poster-workers").addEventListener("input", () => {
    redrawPosterZones();
  });

  document.getElementById("poster-active-zone")?.addEventListener("change", (event) => {
    const sel = event.target;
    if (!(sel instanceof HTMLSelectElement)) return;
    posterState.activeZoneIndex = Number(sel.value);
    updatePosterStatsText();
  });

  document.getElementById("poster-clear-active-zone")?.addEventListener("click", () => {
    const maxW = getPosterMaxWorkers();
    resizePosterZonesArray(maxW);
    posterState.zones[posterState.activeZoneIndex] = [];
    posterState.realStatsByZone[posterState.activeZoneIndex] = null;
    posterState.statsKeyByZone[posterState.activeZoneIndex] = "";
    redrawPosterZones();
    showToast("Контур текущей зоны очищен", "info");
  });

  document.getElementById("poster-clear-all")?.addEventListener("click", () => {
    const maxW = getPosterMaxWorkers();
    posterState.zones = Array.from({ length: maxW }, () => []);
    posterState.realStatsByZone = Array.from({ length: maxW }, () => null);
    posterState.statsKeyByZone = Array.from({ length: maxW }, () => "");
    posterState.pendingZoneStatRid = Array.from({ length: maxW }, () => 0);
    posterState.activeZoneIndex = 0;
    redrawPosterZones();
    showToast("Все контуры расклейки сброшены", "info");
  });

  document.getElementById("poster-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const maxW = getPosterMaxWorkers();
    resizePosterZonesArray(maxW);
    for (let i = 0; i < maxW; i += 1) {
      const z = posterState.zones[i] ?? [];
      if (z.length < 3) {
        const msg = `Зона ${i + 1}: нужно минимум 3 точки контура на карте (контуров должно быть столько же, сколько исполнителей — ${maxW}).`;
        document.getElementById("poster-message").textContent = msg;
        showToast(msg, "error");
        return;
      }
      const rs = posterState.realStatsByZone[i];
      if (!rs || String(rs.source || "").toLowerCase() !== "nashdom") {
        const msg = `Зона ${i + 1}: нет подтвержденных данных NashDom (домов/подъездов/квартир). Уточните контур и подождите расчет.`;
        document.getElementById("poster-message").textContent = msg;
        showToast(msg, "error");
        return;
      }
    }

    const entrancesPerZone = posterState.zones.map((z, i) => {
      const rs = posterState.realStatsByZone[i];
      const fb = fallbackBuildingStatsFromPolygon(z);
      return rs?.entrances ?? fb.entrances;
    });
    const housesPerZone = posterState.zones.map((z, i) => {
      const rs = posterState.realStatsByZone[i];
      const fb = fallbackBuildingStatsFromPolygon(z);
      return rs?.houses ?? fb.houses;
    });
    const apartmentsPerZone = posterState.zones.map((z, i) => {
      const rs = posterState.realStatsByZone[i];
      const fb = fallbackBuildingStatsFromPolygon(z);
      const entrances = rs?.entrances ?? fb.entrances;
      return rs?.apartments ?? Math.max(1, Math.round(entrances * APARTMENTS_PER_ENTRANCE_ESTIMATE));
    });
    const totalEntrances = entrancesPerZone.reduce((a, b) => a + b, 0);
    const totalHouses = housesPerZone.reduce((a, b) => a + b, 0);
    const totalApartments = apartmentsPerZone.reduce((a, b) => a + b, 0);
    const totalArea = posterState.zones.reduce((sum, z) => sum + polygonAreaKm2(z), 0);
    const zoneCenters = posterState.zones.map((z) => zoneCenter(z));
    const zoneStreetLabels = await Promise.all(
      zoneCenters.map((center, i) => resolveNearestStreetLabel(center.lat, center.lng, `Зона ${i + 1}`))
    );
    const zoneDescriptions = posterState.zones.map(
      (_, i) => `Домов: ${housesPerZone[i]} · Подъездов: ${entrancesPerZone[i]} · Квартир: ${apartmentsPerZone[i]}`
    );

    const payload = {
      title: document.getElementById("poster-title").value.trim(),
      taskType: "poster_pasting",
      payModel: "per_unit",
      payValue: Number(document.getElementById("poster-price-entrance").value),
      maxWorkers: maxW,
      plannedUnits: totalEntrances,
      settings: {
        estimatedHouses: totalHouses,
        estimatedEntrances: totalEntrances,
        estimatedApartments: totalApartments,
        totalAreaKm2: Number(totalArea.toFixed(2)),
        zoneCount: maxW,
        zoneDescriptionsText: zoneDescriptions.join(" | "),
        deadlineISO: getDeadlineISO("poster-deadline")
      },
      dateISO: getDeadlineISO("poster-deadline"),
      areaPolygons: posterState.zones.map((z) => [...z]),
      areaPolygon: posterState.zones[0],
      points: posterState.zones.map((_z, i) => ({
        address: `${zoneStreetLabels[i]} · ${zoneDescriptions[i]}`,
        lat: zoneCenters[i].lat,
        lng: zoneCenters[i].lng,
        plannedUnits: entrancesPerZone[i]
      }))
    };
    const ok = await createShift(payload, document.getElementById("poster-message"));
    if (ok) {
      posterState.zones = Array.from({ length: maxW }, () => []);
      posterState.realStatsByZone = Array.from({ length: maxW }, () => null);
      posterState.statsKeyByZone = Array.from({ length: maxW }, () => "");
      posterState.pendingZoneStatRid = Array.from({ length: maxW }, () => 0);
      posterState.activeZoneIndex = 0;
      redrawPosterZones();
    }
  });

  document.getElementById("apm-workers").addEventListener("input", () => {
    const maxWorkers = readWorkersInput("apm-workers");
    while (apmState.points.length > maxWorkers) apmState.points.pop();
    redrawApmMarkers();
  });

  document.getElementById("apm-clear-points")?.addEventListener("click", () => {
    apmState.points = [];
    redrawApmMarkers();
    showToast("Точки раздачи АПМ сброшены", "info");
  });

  document.getElementById("apm-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const apmMessage = document.getElementById("apm-message");
    const apmWorkTime = readTaskWorkTime("apm", apmMessage);
    if (!apmWorkTime) return;
    const maxWorkers = readWorkersInput("apm-workers");
    const units = Number(document.getElementById("apm-units").value);
    if (apmState.points.length !== maxWorkers) {
      const msg = `Отметьте на карте ровно ${maxWorkers} точек раздачи (по одной на исполнителя). Сейчас: ${apmState.points.length}.`;
      apmMessage.textContent = msg;
      showToast(msg, "error");
      return;
    }
    const shares = splitIntegerAcrossSlots(units, maxWorkers);
    const payload = {
      title: document.getElementById("apm-title").value.trim(),
      taskType: "apm_distribution",
      payModel: "per_unit",
      payValue: Number(document.getElementById("apm-price").value),
      maxWorkers,
      plannedUnits: units,
      settings: {
        apmType: document.getElementById("apm-type").value.trim(),
        unitTarget: units,
        workStartISO: apmWorkTime.startISO,
        workEndISO: apmWorkTime.endISO,
        workStartTime: apmWorkTime.startLabel,
        workEndTime: apmWorkTime.endLabel
      },
      dateISO: apmWorkTime.startISO,
      points: apmState.points.map((pt, i) => ({
        address: `Точка раздачи АПМ ${i + 1}`,
        lat: pt.lat,
        lng: pt.lng,
        plannedUnits: shares[i]
      }))
    };
    const ok = await createShift(payload, apmMessage);
    if (ok) {
      apmState.points = [];
      redrawApmMarkers();
    }
  });

  document.getElementById("mailbox-workers").addEventListener("input", () => {
    redrawMailboxZones();
  });

  document.getElementById("mailbox-active-zone")?.addEventListener("change", (event) => {
    const sel = event.target;
    if (!(sel instanceof HTMLSelectElement)) return;
    mailboxState.activeZoneIndex = Number(sel.value);
    updateMailboxStatsText();
  });

  document.getElementById("mailbox-clear-active-zone")?.addEventListener("click", () => {
    const maxW = getMailboxMaxWorkers();
    resizeMailboxZonesArray(maxW);
    mailboxState.zones[mailboxState.activeZoneIndex] = [];
    mailboxState.realStatsByZone[mailboxState.activeZoneIndex] = null;
    mailboxState.statsKeyByZone[mailboxState.activeZoneIndex] = "";
    redrawMailboxZones();
    showToast("Контур текущей зоны очищен", "info");
  });

  document.getElementById("mailbox-clear-all")?.addEventListener("click", () => {
    const maxW = getMailboxMaxWorkers();
    mailboxState.zones = Array.from({ length: maxW }, () => []);
    mailboxState.realStatsByZone = Array.from({ length: maxW }, () => null);
    mailboxState.statsKeyByZone = Array.from({ length: maxW }, () => "");
    mailboxState.pendingZoneStatRid = Array.from({ length: maxW }, () => 0);
    mailboxState.activeZoneIndex = 0;
    redrawMailboxZones();
    showToast("Все зоны раскидки сброшены", "info");
  });

  document.getElementById("mailbox-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const maxWorkers = readWorkersInput("mailbox-workers");
    resizeMailboxZonesArray(maxWorkers);
    const unitsPerEntrance = Number(document.getElementById("mailbox-units-per").value);

    for (let i = 0; i < maxWorkers; i += 1) {
      const z = mailboxState.zones[i] ?? [];
      if (z.length < 3) {
        const msg = `Зона ${i + 1}: нужен контур на карте (минимум 3 точки). Контуров должно быть столько же, сколько исполнителей (${maxWorkers}).`;
        document.getElementById("mailbox-message").textContent = msg;
        showToast(msg, "error");
        return;
      }
      const rs = mailboxState.realStatsByZone[i];
      if (!rs || String(rs.source || "").toLowerCase() !== "nashdom") {
        const msg = `Зона ${i + 1}: нет подтвержденных данных NashDom (домов/подъездов/квартир). Уточните контур и подождите расчет.`;
        document.getElementById("mailbox-message").textContent = msg;
        showToast(msg, "error");
        return;
      }
    }

    const weights = mailboxState.zones.map((z, i) => {
      const rs = mailboxState.realStatsByZone[i];
      const fb = fallbackBuildingStatsFromPolygon(z);
      return rs?.entrances ?? fb.entrances;
    });
    const geoTotals = buildMailboxGeoTotals();
    const entrances = geoTotals.entrances;
    const apartments = geoTotals.apartments;
    const plannedUnits = entrances * unitsPerEntrance;
    if (entrances <= 0) {
      const msg = "Не удалось рассчитать подъезды по зонам. Проверьте контуры и попробуйте снова.";
      document.getElementById("mailbox-message").textContent = msg;
      showToast(msg, "error");
      return;
    }
    const shares = splitIntegerByWeights(plannedUnits, weights);

    const payload = {
      title: document.getElementById("mailbox-title").value.trim(),
      taskType: "mailbox_distribution",
      payModel: "per_unit",
      payValue: Number(document.getElementById("mailbox-price").value),
      maxWorkers,
      plannedUnits,
      settings: {
        houses: geoTotals.houses,
        entrances,
        apartmentsEstimated: apartments,
        unitsPerEntrance,
        deadlineISO: getDeadlineISO("mailbox-deadline")
      },
      dateISO: getDeadlineISO("mailbox-deadline"),
      areaPolygons: mailboxState.zones.map((z) => [...z]),
      areaPolygon: mailboxState.zones[0],
      points: mailboxState.zones.map((z, i) => ({
        address: `Зона раскидки ${i + 1}`,
        lat: zoneCenter(z).lat,
        lng: zoneCenter(z).lng,
        plannedUnits: shares[i]
      }))
    };
    const ok = await createShift(payload, document.getElementById("mailbox-message"));
    if (ok) {
      mailboxState.zones = Array.from({ length: maxWorkers }, () => []);
      mailboxState.realStatsByZone = Array.from({ length: maxWorkers }, () => null);
      mailboxState.statsKeyByZone = Array.from({ length: maxWorkers }, () => "");
      mailboxState.pendingZoneStatRid = Array.from({ length: maxWorkers }, () => 0);
      mailboxState.activeZoneIndex = 0;
      redrawMailboxZones();
    }
  });

  document.getElementById("small-workers").addEventListener("input", () => {
    const maxWorkers = readWorkersInput("small-workers");
    while (smallState.points.length > maxWorkers) smallState.points.pop();
    redrawSmallMarkers();
  });

  document.getElementById("small-clear-points")?.addEventListener("click", () => {
    smallState.points = [];
    redrawSmallMarkers();
    showToast("Точки малых дел сброшены", "info");
  });

  document.getElementById("small-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const maxWorkers = readWorkersInput("small-workers");
    const count = Number(document.getElementById("small-count").value);
    if (smallState.points.length !== maxWorkers) {
      const msg = `Отметьте на карте ровно ${maxWorkers} зон (по одной на исполнителя). Сейчас: ${smallState.points.length}.`;
      document.getElementById("small-message").textContent = msg;
      showToast(msg, "error");
      return;
    }
    const shares = splitIntegerAcrossSlots(count, maxWorkers);
    const payload = {
      title: document.getElementById("small-title").value.trim(),
      taskType: "small_tasks",
      payModel: "fixed",
      payValue: Number(document.getElementById("small-price").value),
      maxWorkers,
      plannedUnits: count,
      settings: {
        description: document.getElementById("small-desc").value.trim(),
        taskCount: count,
        deadlineISO: getDeadlineISO("small-deadline")
      },
      dateISO: getDeadlineISO("small-deadline"),
      points: smallState.points.map((pt, i) => ({
        address: `Зона малых дел ${i + 1}`,
        lat: pt.lat,
        lng: pt.lng,
        plannedUnits: shares[i]
      }))
    };
    const ok = await createShift(payload, document.getElementById("small-message"));
    if (ok) {
      smallState.points = [];
      redrawSmallMarkers();
    }
  });

  document.getElementById("contacts-workers").addEventListener("input", () => {
    redrawContactsZones();
  });

  document.getElementById("contacts-active-zone")?.addEventListener("change", (event) => {
    const sel = event.target;
    if (!(sel instanceof HTMLSelectElement)) return;
    contactsState.activeZoneIndex = Number(sel.value);
    updateContactsStatsText();
  });

  document.getElementById("contacts-clear-active-zone")?.addEventListener("click", () => {
    const maxW = getContactsMaxWorkers();
    resizeContactsZonesArray(maxW);
    contactsState.zones[contactsState.activeZoneIndex] = [];
    redrawContactsZones();
    showToast("Территория текущего контура очищена", "info");
  });

  document.getElementById("contacts-clear-all")?.addEventListener("click", () => {
    const maxW = getContactsMaxWorkers();
    contactsState.zones = Array.from({ length: maxW }, () => []);
    contactsState.activeZoneIndex = 0;
    redrawContactsZones();
    showToast("Все территории сброшены", "info");
  });

  document.getElementById("contacts-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const contactsMessage = document.getElementById("contacts-message");
    const contactsWorkTime = readTaskWorkTime("contacts", contactsMessage);
    if (!contactsWorkTime) return;
    const maxWorkers = readWorkersInput("contacts-workers");
    resizeContactsZonesArray(maxWorkers);
    const target = Number(document.getElementById("contacts-target").value);

    for (let i = 0; i < maxWorkers; i += 1) {
      const z = contactsState.zones[i] ?? [];
      if (z.length < 3) {
        const msg = `Территория ${i + 1}: нужен контур на карте (минимум 3 точки). Контуров должно быть столько же, сколько исполнителей (${maxWorkers}).`;
        contactsMessage.textContent = msg;
        showToast(msg, "error");
        return;
      }
    }

    const weights = contactsState.zones.map((z) => polygonAreaKm2(z));
    const shares = splitIntegerByWeights(target, weights);

    const payload = {
      title: document.getElementById("contacts-title").value.trim(),
      taskType: "contacts_collection",
      payModel: "per_unit",
      payValue: Number(document.getElementById("contacts-price").value),
      maxWorkers,
      plannedUnits: target,
      settings: {
        targetContacts: target,
        workStartISO: contactsWorkTime.startISO,
        workEndISO: contactsWorkTime.endISO,
        workStartTime: contactsWorkTime.startLabel,
        workEndTime: contactsWorkTime.endLabel
      },
      dateISO: contactsWorkTime.startISO,
      areaPolygons: contactsState.zones.map((z) => [...z]),
      areaPolygon: contactsState.zones[0],
      points: contactsState.zones.map((z, i) => ({
        address: `Территория сбора контактов ${i + 1}`,
        lat: zoneCenter(z).lat,
        lng: zoneCenter(z).lng,
        plannedUnits: shares[i]
      }))
    };
    const ok = await createShift(payload, contactsMessage);
    if (ok) {
      contactsState.zones = Array.from({ length: maxWorkers }, () => []);
      contactsState.activeZoneIndex = 0;
      redrawContactsZones();
    }
  });
}

function setupTaskCollapsiblePanels() {
  const panels = Array.from(document.querySelectorAll(".task-panel"));
  const syncAria = (panel) => {
    const open = panel.getAttribute("data-collapsible") === "open";
    const trigger = panel.querySelector("[data-collapse-trigger]");
    if (trigger) trigger.setAttribute("aria-expanded", open ? "true" : "false");
  };
  panels.forEach((panel) => {
    syncAria(panel);
    const trigger = panel.querySelector("[data-collapse-trigger]");
    if (!trigger) return;
    trigger.addEventListener("click", () => {
      const isClosed = panel.getAttribute("data-collapsible") === "closed";
      panel.setAttribute("data-collapsible", isClosed ? "open" : "closed");
      syncAria(panel);
      if (isClosed) {
        setTimeout(() => invalidateTaskBuilderMaps(), 50);
      }
    });
  });
}

function setupTasksViewEnhancements() {
  document.getElementById("tasks-jump-to")?.addEventListener("change", (event) => {
    const sel = event.target;
    if (!(sel instanceof HTMLSelectElement)) return;
    const id = sel.value;
    if (!id) return;
    const panel = document.getElementById(id);
    if (!panel) return;
    panel.setAttribute("data-collapsible", "open");
    const trigger = panel.querySelector("[data-collapse-trigger]");
    if (trigger) trigger.setAttribute("aria-expanded", "true");
    setTimeout(() => {
      panel.scrollIntoView({ behavior: "smooth", block: "start" });
      invalidateTaskBuilderMaps();
    }, 120);
    sel.selectedIndex = 0;
  });
}

async function loadData() {
  setLoading(true);
  setApiStatus("loading");
  try {
    const [dashRes, reportsRes, shiftsRes] = await Promise.all([
      fetch("/api/dashboard"),
      fetch("/api/reports"),
      fetch("/api/shifts")
    ]);

    if (!dashRes.ok) throw new Error(`Дашборд: ошибка ${dashRes.status}`);
    if (!reportsRes.ok) throw new Error(`Отчёты: ошибка ${reportsRes.status}`);
    if (!shiftsRes.ok) throw new Error(`Смены: ошибка ${shiftsRes.status}`);

    latestDashboard = await dashRes.json();
    const reports = await reportsRes.json();
    latestReports = reports;
    const shifts = await shiftsRes.json();
    latestShifts = shifts;

    renderDashboardPeriodViews(shifts, reports);
    renderOperationsMap(shifts, reports);
    renderChecksView(reports, shifts);
    renderReportsView(shifts, reports);
    renderReportsSummary(reports);
    renderTasksCalendar();
    renderTaskStats(shifts);
    updateSessionMeta();
    setApiStatus("ok");
  } catch (err) {
    setApiStatus("error");
    showToast(err.message || "Не удалось загрузить данные", "error");
    throw err;
  } finally {
    setLoading(false);
  }
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text == null ? "" : String(text);
  return div.innerHTML;
}

function resolveStaffSelectedThread(threadIds) {
  if (!threadIds.length) return null;
  const saved = localStorage.getItem("settings.supportSelectedThread");
  if (saved && threadIds.includes(saved)) return saved;
  return threadIds[0];
}

function buildSupportThreads(messages) {
  const map = new Map();
  for (const m of messages) {
    if (!map.has(m.threadOwnerId)) map.set(m.threadOwnerId, []);
    map.get(m.threadOwnerId).push(m);
  }
  const rows = [];
  for (const [threadOwnerId, msgs] of map) {
    msgs.sort((a, b) => new Date(a.createdAtISO) - new Date(b.createdAtISO));
    const last = msgs[msgs.length - 1];
    rows.push({
      threadOwnerId,
      worker: latestUsers.find((u) => u.id === threadOwnerId),
      preview: last.body.replace(/\s+/g, " ").trim().slice(0, 72),
      lastAt: new Date(last.createdAtISO).getTime()
    });
  }
  rows.sort((a, b) => b.lastAt - a.lastAt);
  return rows.map((row) => ({
    ...row,
    timeLabel: new Date(row.lastAt).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" })
  }));
}

function renderSupportThreadList(threads, selectedId) {
  const ul = document.getElementById("support-thread-list");
  if (!ul) return;
  if (threads.length === 0) {
    ul.innerHTML = '<li class="support-thread-empty panel-subhint">Пока нет обращений от исполнителей.</li>';
    return;
  }
  ul.innerHTML = threads
    .map((t) => {
      const active = t.threadOwnerId === selectedId ? " is-active" : "";
      const name = escapeHtml(t.worker?.fullName || t.threadOwnerId);
      const preview = escapeHtml(t.preview);
      const timeLabel = escapeHtml(t.timeLabel);
      return `<li><button type="button" class="support-thread-btn${active}" data-support-thread="${t.threadOwnerId}">
      <span class="support-thread-name">${name}</span>
      <span class="support-thread-preview">${preview}</span>
      <span class="support-thread-time">${timeLabel}</span>
    </button></li>`;
    })
    .join("");
}

function renderSupportChatContent() {
  const feed = document.getElementById("support-chat-feed");
  const aside = document.getElementById("support-thread-aside");
  const ctx = document.getElementById("support-chat-context");
  const actor = getActorUser();
  if (!feed) return;

  if (!actor) {
    feed.innerHTML =
      '<div class="support-chat-empty panel-subhint">Не удалось сопоставить профиль с загруженными пользователями.</div>';
    if (aside) aside.hidden = true;
    return;
  }

  const staff = actor.role === "admin" || actor.role === "moderator" || actor.role === "operator";

  if (aside) aside.hidden = !staff;

  const chronological = latestSupportMessages
    .slice()
    .sort((a, b) => new Date(a.createdAtISO) - new Date(b.createdAtISO));

  let threadMessages = chronological;

  if (staff) {
    const threads = buildSupportThreads(chronological);
    const ids = threads.map((t) => t.threadOwnerId);
    if (!supportChatSelectedThreadId || !ids.includes(supportChatSelectedThreadId)) {
      supportChatSelectedThreadId = resolveStaffSelectedThread(ids);
    }
    renderSupportThreadList(threads, supportChatSelectedThreadId);
    threadMessages = chronological.filter((m) => m.threadOwnerId === supportChatSelectedThreadId);
    const w = latestUsers.find((u) => u.id === supportChatSelectedThreadId);
    if (ctx) {
      if (supportChatSelectedThreadId && w) {
        ctx.innerHTML = `<strong>${escapeHtml(w.fullName)}</strong><span class="support-chat-context-meta">${escapeHtml(
          w.city || ""
        )} · ${escapeHtml(roleLabelRu(w.role))}</span>`;
      } else {
        ctx.innerHTML = `<span class="panel-subhint">Выберите исполнителя слева, чтобы ответить.</span>`;
      }
    }
  } else {
    supportChatSelectedThreadId = null;
    if (ctx) {
      ctx.innerHTML =
        "<span>Вы пишете в поддержку штаба — ответ появится ниже.</span>";
    }
  }

  feed.innerHTML =
    threadMessages.length > 0
      ? threadMessages
          .map((m) => {
            const author = latestUsers.find((u) => u.id === m.authorId);
            const mine = m.authorId === actor.id;
            const roleTag = author ? roleLabelRu(author.role) : "";
            const who = escapeHtml(author?.fullName || m.authorId);
            const when = escapeHtml(new Date(m.createdAtISO).toLocaleString("ru-RU"));
            return `<div class="support-msg ${mine ? "support-msg--mine" : "support-msg--theirs"}">
          <div class="support-msg-meta">${who} · ${escapeHtml(roleTag)} · ${when}</div>
          <div class="support-msg-body">${escapeHtml(m.body)}</div>
        </div>`;
          })
          .join("")
      : `<div class="support-chat-empty panel-subhint">${
          staff
            ? supportChatSelectedThreadId
              ? "В этом диалоге пока нет сообщений."
              : "Нет выбранного диалога."
            : "Напишите первое сообщение — команда штаба ответит здесь."
        }</div>`;

  const blocked = staff && !supportChatSelectedThreadId;
  const sendBtn = document.getElementById("support-chat-send");
  const ta = document.getElementById("support-chat-input");
  if (sendBtn instanceof HTMLButtonElement) sendBtn.disabled = Boolean(blocked);
  if (ta instanceof HTMLTextAreaElement) ta.disabled = Boolean(blocked);

  requestAnimationFrame(() => {
    feed.scrollTop = feed.scrollHeight;
  });
}

async function loadSupportMessages(silent) {
  let viewerUserId = getActorUserId();
  if (!viewerUserId) viewerUserId = pickDefaultActorUserId();
  const url = `/api/support/messages?viewerUserId=${encodeURIComponent(viewerUserId)}`;
  try {
    const res = await fetch(url);
    const data = await res.json().catch(() => []);
    if (!res.ok) {
      const msg = typeof data.error === "string" ? data.error : "Не удалось загрузить чат";
      if (!silent) showToast(msg, "error");
      throw new Error(msg);
    }
    latestSupportMessages = Array.isArray(data) ? data : [];
    renderSupportChatContent();
  } catch (err) {
    if (!silent) showToast(err.message || "Ошибка чата", "error");
    throw err;
  }
}

async function sendSupportChatMessage() {
  const ta = document.getElementById("support-chat-input");
  if (!(ta instanceof HTMLTextAreaElement)) return;
  const body = ta.value.trim();
  const statusEl = document.getElementById("support-chat-status");
  if (!body) {
    showToast("Введите текст сообщения", "error");
    return;
  }
  const viewerUserId = getActorUserId();
  const actor = getActorUser();
  if (!viewerUserId || !actor) {
    showToast("Нет профиля пользователя для действия в чате", "error");
    return;
  }
  const payload = { viewerUserId, body };
  const staff = actor.role === "admin" || actor.role === "moderator" || actor.role === "operator";
  if (staff) {
    if (!supportChatSelectedThreadId) {
      showToast("Выберите диалог исполнителя слева", "error");
      return;
    }
    payload.threadOwnerId = supportChatSelectedThreadId;
  }
  if (statusEl) statusEl.textContent = "Отправка…";
  try {
    const res = await fetch("/api/support/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = typeof data.error === "string" ? data.error : "Не удалось отправить";
      throw new Error(msg);
    }
    ta.value = "";
    await loadSupportMessages(true);
    if (statusEl) statusEl.textContent = "";
    showToast("Сообщение отправлено", "success");
  } catch (err) {
    if (statusEl) statusEl.textContent = "";
    showToast(err.message || "Ошибка отправки", "error");
  }
}

function setupSupportChatHandlers() {
  const root = document.getElementById("view-messages");
  if (!root || root.dataset.supportHandlersBound === "1") return;
  root.dataset.supportHandlersBound = "1";

  document.getElementById("support-chat-send")?.addEventListener("click", () => {
    sendSupportChatMessage().catch(() => {});
  });

  document.getElementById("support-chat-refresh")?.addEventListener("click", () => {
    loadSupportMessages(false).catch(() => {});
  });

  document.getElementById("support-chat-input")?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    sendSupportChatMessage().catch(() => {});
  });

  document.querySelectorAll("[data-support-prefix]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pref = btn.getAttribute("data-support-prefix") || "";
      const textarea = document.getElementById("support-chat-input");
      if (!(textarea instanceof HTMLTextAreaElement)) return;
      const cur = textarea.value.trimStart();
      if (!cur.startsWith(pref.trim())) {
        textarea.value = pref + textarea.value.replace(/^\s+/, "");
      }
      textarea.focus();
    });
  });

  document.getElementById("support-thread-list")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-support-thread]");
    if (!(btn instanceof HTMLElement)) return;
    const id = btn.getAttribute("data-support-thread");
    if (!id) return;
    supportChatSelectedThreadId = id;
    localStorage.setItem("settings.supportSelectedThread", id);
    renderSupportChatContent();
  });
}

function persistActivityMapLayerPrefsFromInputs() {
  try {
    const prefs = {};
    document.querySelectorAll("[data-activity-layer]").forEach((input) => {
      if (input instanceof HTMLInputElement && input.type === "checkbox") {
        prefs[input.getAttribute("data-activity-layer") || ""] = input.checked;
      }
    });
    localStorage.setItem("settings.activityMapLayers", JSON.stringify(prefs));
  } catch (_err) {}
}

function applyActivityMapLayerPrefsToInputs() {
  const defaults = { planned: true, approved: true, pending: true, rejected: true };
  let prefs = defaults;
  try {
    prefs = { ...defaults, ...JSON.parse(localStorage.getItem("settings.activityMapLayers") || "{}") };
  } catch (_err) {}
  document.querySelectorAll("[data-activity-layer]").forEach((input) => {
    if (!(input instanceof HTMLInputElement) || input.type !== "checkbox") return;
    const key = input.getAttribute("data-activity-layer");
    if (key && typeof prefs[key] === "boolean") input.checked = prefs[key];
  });
}

function syncDashboardActivityMapLayers() {
  if (!activityMap || !activityDashboardLayerGroups) return;
  const groups = activityDashboardLayerGroups;
  const vis = (id) => {
    const node = document.getElementById(id);
    return node instanceof HTMLInputElement ? node.checked : true;
  };
  const setVis = (checked, layer) => {
    if (!layer) return;
    if (checked && !activityMap.hasLayer(layer)) layer.addTo(activityMap);
    if (!checked && activityMap.hasLayer(layer)) activityMap.removeLayer(layer);
  };
  setVis(vis("activity-layer-planned"), groups.planned);
  setVis(vis("activity-layer-approved"), groups.approved);
  setVis(vis("activity-layer-pending"), groups.pending);
  setVis(vis("activity-layer-rejected"), groups.rejected);
}

function accumulateLeafletBounds(bounds, layer) {
  if (!layer) return bounds;
  if (typeof layer.getBounds === "function") {
    const box = layer.getBounds();
    if (box?.isValid()) {
      return bounds ? bounds.extend(box.getSouthWest()).extend(box.getNorthEast()) : box;
    }
  }
  if (typeof layer.getLatLng === "function") {
    const ll = layer.getLatLng();
    return bounds ? bounds.extend(ll) : L.latLngBounds(ll, ll);
  }
  return bounds;
}

function boundsFromLayerGroup(group, bounds) {
  if (!group) return bounds;
  group.eachLayer((lyr) => {
    bounds = accumulateLeafletBounds(bounds, lyr);
  });
  return bounds;
}

function fitDashboardActivityMapToVisible() {
  if (!activityMap || !activityDashboardLayerGroups) return;
  const g = activityDashboardLayerGroups;
  if (g.regionBounds?.isValid?.()) {
    activityMap.fitBounds(g.regionBounds, { padding: [8, 8] });
    return;
  }
  const on = (id) => {
    const node = document.getElementById(id);
    return node instanceof HTMLInputElement ? node.checked : true;
  };
  let bounds = null;
  if (on("activity-layer-planned")) bounds = boundsFromLayerGroup(g.planned, bounds);
  if (on("activity-layer-approved")) bounds = boundsFromLayerGroup(g.approved, bounds);
  if (on("activity-layer-pending")) bounds = boundsFromLayerGroup(g.pending, bounds);
  if (on("activity-layer-rejected")) bounds = boundsFromLayerGroup(g.rejected, bounds);
  if (bounds?.isValid()) {
    activityMap.fitBounds(bounds.pad(0.12));
    return;
  }
  if (g.regionBounds?.isValid?.()) {
    activityMap.fitBounds(g.regionBounds, { padding: [14, 14] });
  }
}

function renderActivityMapSummary(shiftsInPeriod, reportsInPeriod) {
  const el = document.getElementById("activity-map-stats");
  if (!el) return;
  const tasksLabel = dashboardPeriod === "day" ? "заданий на сегодня" : "заданий в периоде";
  el.innerHTML = `<span class="activity-map-stat"><strong>${fmt.format(
    shiftsInPeriod.length
  )}</strong> ${tasksLabel}</span><span class="activity-map-stat-sep">·</span><span class="activity-map-stat"><strong>${fmt.format(
    reportsInPeriod.length
  )}</strong> отчётов</span>`;
}

function activityMapReportPopupHtml(report) {
  const shift = shiftOfReport(latestShifts, report);
  const user = latestUsers.find((u) => u.id === report.workerId);
  const workerLabel = user?.fullName || report.workerId;
  const statusRu =
    report.status === "approved" ? "Зачтено" : report.status === "rejected" ? "Отклонено" : "На модерации";
  const suspicious = report.suspicious ? "<br/><em>Подозрительный отчёт</em>" : "";
  return (
    `<div class="map-popup-inner"><strong>Отчёт</strong> ${escapeHtml(report.id.slice(0, 8))}…<br/>` +
    `Исполнитель: ${escapeHtml(workerLabel)}<br/>` +
    `Задание: ${escapeHtml(shift?.title || "—")}<br/>` +
    `Тип: ${escapeHtml(shift ? taskTypeLabel(shift.taskType) : "—")}<br/>` +
    `Заявлено / зачтено: ${fmt.format(report.claimedUnits)} / ${fmt.format(report.approvedUnits)}<br/>` +
    `Статус: ${escapeHtml(statusRu)}<br/>` +
    `Время: ${escapeHtml(new Date(report.createdAtISO).toLocaleString("ru-RU"))}${suspicious}</div>`
  );
}

function activityMapShiftPointPopup(shift, point) {
  let deadline = "—";
  try {
    deadline = new Date(shift.dateISO).toLocaleString("ru-RU");
  } catch (_e) {}
  return (
    `<div class="map-popup-inner"><strong>Плановая точка</strong><br/>` +
    `${escapeHtml(point.address)}<br/>` +
    `Задание: ${escapeHtml(shift.title)}<br/>` +
    `Тип: ${escapeHtml(taskTypeLabel(shift.taskType))}<br/>` +
    `План по точке: ${fmt.format(point.plannedUnits)}, по смене всего: ${fmt.format(shift.plannedUnits)}<br/>` +
    `Дедлайн: ${escapeHtml(deadline)}</div>`
  );
}

function activityMapZonePopup(shift) {
  let deadline = "—";
  try {
    deadline = new Date(shift.dateISO).toLocaleString("ru-RU");
  } catch (_e) {}
  return (
    `<div class="map-popup-inner"><strong>Зона задания</strong><br/>` +
    `${escapeHtml(shift.title)}<br/>` +
    `Тип: ${escapeHtml(taskTypeLabel(shift.taskType))}<br/>` +
    `План: ${fmt.format(shift.plannedUnits)} · до ${fmt.format(shift.maxWorkers)} исполнителей<br/>` +
    `Дедлайн: ${escapeHtml(deadline)}</div>`
  );
}

function renderDashboardActivityMap(shiftsInPeriod, reportsInPeriod) {
  const host = document.getElementById("activity-map");
  if (!host) return;

  if (activityMap) activityMap.remove();
  const initialCityPoint =
    selectedDashboardCity !== "all"
      ? DASHBOARD_ACTIVITY_CITY_POINTS.find((item) => item.city === selectedDashboardCity)
      : null;
  activityMap = L.map("activity-map", { scrollWheelZoom: true }).setView(
    initialCityPoint ? [initialCityPoint.lat, initialCityPoint.lng] : [59.1, 39.9],
    initialCityPoint ? 9 : 7
  );
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap"
  }).addTo(activityMap);

  let regionBounds = null;
  if (regionGeoJSON) {
    const regionLayer = L.geoJSON(regionGeoJSON, {
      style: { color: "#0f766e", weight: 2, fillColor: "#14b8a6", fillOpacity: 0.12 }
    }).addTo(activityMap);
    regionBounds = regionLayer.getBounds();
    if (selectedDashboardCity === "all") {
      activityMap.fitBounds(regionBounds, { padding: [10, 10] });
    }
  } else if (selectedDashboardCity === "all") {
    fitMapToVologda(activityMap);
  }

  const plannedLayer = L.layerGroup();
  const approvedByPointId = reportsInPeriod.reduce((acc, report) => {
    if (report.status !== "approved") return acc;
    const approvedUnits = Number(report.approvedUnits) || 0;
    acc[report.pointId] = (acc[report.pointId] || 0) + approvedUnits;
    return acc;
  }, {});
  const nearestCityForPoint = (point) => {
    let nearest = DASHBOARD_ACTIVITY_CITY_POINTS[0];
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const city of DASHBOARD_ACTIVITY_CITY_POINTS) {
      const dLat = city.lat - Number(point.lat || 0);
      const dLng = city.lng - Number(point.lng || 0);
      const distanceSq = dLat * dLat + dLng * dLng;
      if (distanceSq < bestDistance) {
        bestDistance = distanceSq;
        nearest = city;
      }
    }
    return nearest;
  };
  const cityStats = DASHBOARD_ACTIVITY_CITY_POINTS.reduce((acc, city) => {
    acc[city.city] = { plan: 0, fact: 0, tasks: 0, points: 0 };
    return acc;
  }, {});
  shiftsInPeriod.forEach((shift) => {
    const points = Array.isArray(shift.points) ? shift.points : [];
    points.forEach((point) => {
      const nearest = nearestCityForPoint(point);
      const stats = cityStats[nearest.city];
      const plannedUnits = Number(point.plannedUnits) || 0;
      const factUnits = Number(approvedByPointId[point.id]) || 0;
      stats.plan += plannedUnits;
      stats.fact += factUnits;
      stats.points += 1;
    });
    const samplePoint = points[0];
    if (samplePoint) {
      const nearest = nearestCityForPoint(samplePoint);
      cityStats[nearest.city].tasks += 1;
    }
  });

  const renderCityMarker = (city, lat, lng, score, reportMeta = "", hasData = true) => {
    const tone = !hasData ? "none" : score >= 80 ? "high" : score >= 60 ? "mid" : "low";
    const scoreText = hasData ? String(score) : "—";
    const markerHtml = `<div class="activity-score-marker activity-score-${tone}">${scoreText}</div>`;
    L.marker([lat, lng], {
      icon: L.divIcon({
        className: "",
        html: markerHtml,
        iconSize: [36, 36],
        iconAnchor: [18, 18]
      })
    })
      .bindTooltip(escapeHtml(city), {
        permanent: true,
        direction: "right",
        offset: [14, 0],
        className: "activity-city-label"
      })
      .bindPopup(
        `<div class="map-popup-inner"><strong>${escapeHtml(city)}</strong><br/>` +
          `Индекс: ${hasData ? `${score}%` : "нет данных"}${reportMeta ? `<br/>${reportMeta}` : ""}</div>`
      )
      .addTo(plannedLayer);
  };

  DASHBOARD_ACTIVITY_CITY_POINTS.forEach((item) => {
    const stats = cityStats[item.city] || { plan: 0, fact: 0, tasks: 0, points: 0 };
    const hasData = stats.plan > 0;
    const score = hasData ? Math.max(0, Math.min(100, Math.round((stats.fact / stats.plan) * 100))) : 0;
    const meta = hasData
      ? `План: ${fmt.format(stats.plan)} · Факт: ${fmt.format(stats.fact)} · Точек: ${fmt.format(stats.points)}`
      : "По выбранному периоду нет плановых точек";
    renderCityMarker(item.city, item.lat, item.lng, score, meta, hasData);
  });

  const approvedLayer = L.layerGroup();
  const pendingLayer = L.layerGroup();
  const rejectedLayer = L.layerGroup();
  reportsInPeriod.forEach((report) => {
    const color =
      report.status === "approved" ? "#15803d" : report.status === "rejected" ? "#b91c1c" : "#c2410c";
    const layerTarget =
      report.status === "approved" ? approvedLayer : report.status === "rejected" ? rejectedLayer : pendingLayer;
    if (!Number.isFinite(Number(report.lat)) || !Number.isFinite(Number(report.lng))) return;
    L.circleMarker([report.lat, report.lng], {
      radius: 8,
      color,
      weight: 2,
      fillColor: color,
      fillOpacity: 0.75
    })
      .bindPopup(activityMapReportPopupHtml(report))
      .addTo(layerTarget);
  });

  activityDashboardLayerGroups = {
    planned: plannedLayer,
    approved: approvedLayer,
    pending: pendingLayer,
    rejected: rejectedLayer,
    regionBounds
  };

  syncDashboardActivityMapLayers();

  requestAnimationFrame(() => {
    if (activityMap) activityMap.invalidateSize();
    focusDashboardCityOnActivityMap();
  });
}

function persistOperationsMapLayerPrefsFromInputs() {
  try {
    const prefs = {};
    document.querySelectorAll("[data-ops-layer]").forEach((input) => {
      if (input instanceof HTMLInputElement && input.type === "checkbox") {
        prefs[input.getAttribute("data-ops-layer") || ""] = input.checked;
      }
    });
    localStorage.setItem("settings.operationsMapLayers", JSON.stringify(prefs));
  } catch (_err) {}
}

function applyOperationsMapLayerPrefsToInputs() {
  const defaults = { zones: true, points: true, approved: true, pending: true, rejected: true };
  let prefs = defaults;
  try {
    prefs = { ...defaults, ...JSON.parse(localStorage.getItem("settings.operationsMapLayers") || "{}") };
  } catch (_err) {}
  document.querySelectorAll("[data-ops-layer]").forEach((input) => {
    if (!(input instanceof HTMLInputElement) || input.type !== "checkbox") return;
    const key = input.getAttribute("data-ops-layer");
    if (key && typeof prefs[key] === "boolean") input.checked = prefs[key];
  });
}

function applyOperationsMapTypeFilterFromStorage() {
  const typeSel = document.getElementById("operations-map-type-filter");
  const typeSaved = localStorage.getItem("settings.operationsMapTypeFilter");
  if (typeSel && typeSaved && [...typeSel.options].some((o) => o.value === typeSaved)) typeSel.value = typeSaved;
  const statusSel = document.getElementById("operations-map-status-filter");
  const statusSaved = localStorage.getItem("settings.operationsMapStatusFilter");
  if (statusSel && statusSaved && [...statusSel.options].some((o) => o.value === statusSaved)) statusSel.value = statusSaved;
}

function syncOperationsMapLayers() {
  if (!operationsMap || !operationsMapLayerGroups) return;
  const g = operationsMapLayerGroups;
  const vis = (id) => {
    const node = document.getElementById(id);
    return node instanceof HTMLInputElement ? node.checked : true;
  };
  const setVis = (checked, layer) => {
    if (!layer) return;
    if (checked && !operationsMap.hasLayer(layer)) layer.addTo(operationsMap);
    if (!checked && operationsMap.hasLayer(layer)) operationsMap.removeLayer(layer);
  };
  setVis(vis("ops-layer-zones"), g.zones);
  setVis(vis("ops-layer-points"), g.points);
  setVis(vis("ops-layer-approved"), g.approved);
  setVis(vis("ops-layer-pending"), g.pending);
  setVis(vis("ops-layer-rejected"), g.rejected);
}

function fitOperationsMapVisible() {
  if (!operationsMap || !operationsMapLayerGroups) return;
  const g = operationsMapLayerGroups;
  const vis = (id) => {
    const node = document.getElementById(id);
    return node instanceof HTMLInputElement ? node.checked : true;
  };
  let bounds = null;
  if (vis("ops-layer-zones")) bounds = boundsFromLayerGroup(g.zones, bounds);
  if (vis("ops-layer-points")) bounds = boundsFromLayerGroup(g.points, bounds);
  if (vis("ops-layer-approved")) bounds = boundsFromLayerGroup(g.approved, bounds);
  if (vis("ops-layer-pending")) bounds = boundsFromLayerGroup(g.pending, bounds);
  if (vis("ops-layer-rejected")) bounds = boundsFromLayerGroup(g.rejected, bounds);
  if (bounds?.isValid()) {
    operationsMap.fitBounds(bounds.pad(0.12));
    return;
  }
  if (g.regionBounds?.isValid?.()) operationsMap.fitBounds(g.regionBounds, { padding: [14, 14] });
}

function setupOperationsMapControls() {
  const view = document.getElementById("view-map");
  if (!view) return;

  view.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (!target.matches("[data-ops-layer]")) return;
    persistOperationsMapLayerPrefsFromInputs();
    syncOperationsMapLayers();
  });

  document.getElementById("operations-map-type-filter")?.addEventListener("change", (event) => {
    const sel = event.target;
    if (sel instanceof HTMLSelectElement && sel.value) {
      localStorage.setItem("settings.operationsMapTypeFilter", sel.value);
    }
    renderOperationsMap(latestShifts, latestReports);
  });
  document.getElementById("operations-map-status-filter")?.addEventListener("change", (event) => {
    const sel = event.target;
    if (sel instanceof HTMLSelectElement && sel.value) {
      localStorage.setItem("settings.operationsMapStatusFilter", sel.value);
    }
    renderOperationsMap(latestShifts, latestReports);
  });

  document.getElementById("operations-map-fit")?.addEventListener("click", () => {
    fitOperationsMapVisible();
  });

  document.getElementById("map-explain-list")?.addEventListener("click", (event) => {
    const deleteNode = event.target.closest("[data-map-shift-delete],[data-map-batch-delete-title]");
    if (deleteNode instanceof HTMLElement) {
      const batchTitleEncoded = deleteNode.getAttribute("data-map-batch-delete-title");
      const batchTaskType = deleteNode.getAttribute("data-map-batch-delete-type");
      if (batchTitleEncoded) {
        const batchTitle = decodeURIComponent(batchTitleEncoded);
        const taskType = String(batchTaskType || "");
        const batchShifts = latestShifts.filter(
          (shift) =>
            String(shift.taskType || "") === taskType &&
            String(shift.settings?.batchTaskTitle || "").trim() === batchTitle
        );
        if (!batchShifts.length) return;
        const ok = confirm(`Удалить задание "${batchTitle}" и все подточки (${batchShifts.length})?`);
        if (!ok) return;
        Promise.all(batchShifts.map((shift) => deleteShiftById(shift.id)))
          .then(async () => {
            showToast("Задание удалено", "success");
            await loadData();
          })
          .catch((error) => {
            showToast(error?.message || "Ошибка удаления задания", "error");
          });
        return;
      }
      const shiftId = deleteNode.getAttribute("data-map-shift-delete");
      if (!shiftId) return;
      if (!confirm("Удалить это задание?")) return;
      deleteShiftById(shiftId)
        .then(async () => {
          showToast("Задание удалено", "success");
          await loadData();
        })
        .catch((error) => {
          showToast(error?.message || "Ошибка удаления задания", "error");
        });
      return;
    }

    const pointNode = event.target.closest("[data-map-point-lat][data-map-point-lng]");
    if (pointNode instanceof HTMLElement && operationsMap) {
      const lat = Number(pointNode.getAttribute("data-map-point-lat"));
      const lng = Number(pointNode.getAttribute("data-map-point-lng"));
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        operationsMap.setView([lat, lng], operationsMap.getMaxZoom?.() || 19, { animate: true });
        return;
      }
    }
    const toggleNode = event.target.closest("[data-map-shift-toggle]");
    if (toggleNode instanceof HTMLElement) {
      const card = toggleNode.closest("[data-map-shift-card]");
      if (card instanceof HTMLElement) {
        const body = card.querySelector("[data-map-shift-body]");
        const expanded = toggleNode.getAttribute("aria-expanded") === "true";
        toggleNode.setAttribute("aria-expanded", expanded ? "false" : "true");
        if (body instanceof HTMLElement) body.hidden = expanded;
      }
      return;
    }
    const node = event.target.closest("[data-map-shift-focus]");
    if (!(node instanceof HTMLElement)) return;
    const shiftId = node.getAttribute("data-map-shift-focus");
    if (!shiftId) return;
    const focus = operationsShiftFocusIndex[shiftId];
    if (!focus || !operationsMap) return;
    if (
      Number.isFinite(focus.minLat) &&
      Number.isFinite(focus.maxLat) &&
      Number.isFinite(focus.minLng) &&
      Number.isFinite(focus.maxLng) &&
      (focus.maxLat - focus.minLat > 0.0004 || focus.maxLng - focus.minLng > 0.0004)
    ) {
      operationsMap.fitBounds(
        [
          [focus.minLat, focus.minLng],
          [focus.maxLat, focus.maxLng]
        ],
        { padding: [28, 28] }
      );
      return;
    }
    if (Number.isFinite(focus.centerLat) && Number.isFinite(focus.centerLng)) {
      operationsMap.setView([focus.centerLat, focus.centerLng], operationsMap.getMaxZoom?.() || 19, { animate: true });
    }
  });
}

function renderOperationsMap(shifts, reports) {
  const typeFilter = document.getElementById("operations-map-type-filter")?.value || "all";
  const statusFilter = document.getElementById("operations-map-status-filter")?.value || "all";
  const { start, end } = getDashboardYMDRange();
  const shiftsInRange = shifts.filter((shift) => {
    const d = (shift.dateISO || "").slice(0, 10);
    return d >= start && d <= end;
  });
  const reportsInRange = reports.filter((report) => {
    const d = (report.createdAtISO || "").slice(0, 10);
    return d >= start && d <= end;
  });
  const reportsByShiftId = reportsInRange.reduce((acc, report) => {
    if (!acc[report.shiftId]) acc[report.shiftId] = [];
    acc[report.shiftId].push(report);
    return acc;
  }, {});
  const shiftMatchesStatus = (shift) => {
    const related = reportsByShiftId[shift.id] || [];
    const hasAny = related.length > 0;
    const hasPending = related.some((report) => report.status === "pending");
    const approvedUnits = related
      .filter((report) => report.status === "approved")
      .reduce((sum, report) => sum + (Number(report.approvedUnits) || 0), 0);
    const completed = approvedUnits >= (Number(shift.plannedUnits) || 0) && shift.plannedUnits > 0;
    if (statusFilter === "waiting_worker") return !hasAny;
    if (statusFilter === "on_review") return hasPending;
    if (statusFilter === "completed") return completed;
    if (statusFilter === "submitted") return hasAny;
    return true;
  };
  const shiftsByStatus = shiftsInRange.filter((shift) => shiftMatchesStatus(shift));
  const shiftsShown = typeFilter === "all" ? shiftsByStatus : shiftsByStatus.filter((s) => s.taskType === typeFilter);
  const shiftIds = new Set(shiftsShown.map((s) => s.id));
  const reportsShown = reportsInRange.filter((report) => shiftIds.has(report.shiftId));

  const host = document.getElementById("operations-map");
  if (!host) return;

  if (operationsMap) operationsMap.remove();
  operationsMap = L.map("operations-map", { scrollWheelZoom: true }).setView([59.1, 39.9], 7);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap"
  }).addTo(operationsMap);

  let regionBounds = null;
  if (regionGeoJSON) {
    const regionLayer = L.geoJSON(regionGeoJSON, {
      style: { color: "#0f766e", weight: 2, fillColor: "#14b8a6", fillOpacity: 0.07 }
    }).addTo(operationsMap);
    regionBounds = regionLayer.getBounds();
    operationsMap.fitBounds(regionBounds, { padding: [10, 10] });
  } else {
    fitMapToVologda(operationsMap);
  }

  const zonesLayer = L.layerGroup();
  const pointsLayer = L.layerGroup();
  const approvedLayer = L.layerGroup();
  const pendingLayer = L.layerGroup();
  const rejectedLayer = L.layerGroup();
  operationsShiftFocusIndex = {};

  const registerShiftFocusPoint = (shiftId, lat, lng) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const prev = operationsShiftFocusIndex[shiftId];
    if (!prev) {
      operationsShiftFocusIndex[shiftId] = {
        minLat: lat,
        maxLat: lat,
        minLng: lng,
        maxLng: lng,
        centerLat: lat,
        centerLng: lng,
        count: 1
      };
      return;
    }
    prev.minLat = Math.min(prev.minLat, lat);
    prev.maxLat = Math.max(prev.maxLat, lat);
    prev.minLng = Math.min(prev.minLng, lng);
    prev.maxLng = Math.max(prev.maxLng, lng);
    prev.centerLat = (prev.centerLat * prev.count + lat) / (prev.count + 1);
    prev.centerLng = (prev.centerLng * prev.count + lng) / (prev.count + 1);
    prev.count += 1;
  };

  shiftsShown.forEach((shift) => {
    polygonsForShiftZoneDisplay(shift).forEach((poly) => {
      poly.forEach((point) => registerShiftFocusPoint(shift.id, Number(point.lat), Number(point.lng)));
      L.polygon(poly, {
        color: "#1e40af",
        weight: 2,
        fillColor: "#93c5fd",
        fillOpacity: 0.18
      })
        .bindPopup(activityMapZonePopup(shift))
        .addTo(zonesLayer);
    });
    shift.points.forEach((point) => {
      registerShiftFocusPoint(shift.id, Number(point.lat), Number(point.lng));
      L.circleMarker([point.lat, point.lng], {
        radius: 7,
        color: "#0f766e",
        weight: 2,
        fillColor: "#34d399",
        fillOpacity: 0.92
      })
        .bindPopup(activityMapShiftPointPopup(shift, point))
        .addTo(pointsLayer);
    });
  });

  reportsShown.forEach((report) => {
    const color =
      report.status === "approved" ? "#15803d" : report.status === "rejected" ? "#b91c1c" : "#c2410c";
    const layerTarget =
      report.status === "approved" ? approvedLayer : report.status === "rejected" ? rejectedLayer : pendingLayer;
    L.circleMarker([report.lat, report.lng], {
      radius: 9,
      color,
      weight: 2,
      fillColor: color,
      fillOpacity: 0.7
    })
      .bindPopup(activityMapReportPopupHtml(report))
      .addTo(layerTarget);
  });

  operationsMapLayerGroups = {
    zones: zonesLayer,
    points: pointsLayer,
    approved: approvedLayer,
    pending: pendingLayer,
    rejected: rejectedLayer,
    regionBounds
  };

  syncOperationsMapLayers();

  requestAnimationFrame(() => {
    operationsMap?.invalidateSize();
    fitOperationsMapVisible();
  });

  const pointsTotal = shiftsShown.reduce((a, s) => a + s.points.length, 0);
  const zonesTotal = shiftsShown.reduce((acc, s) => acc + polygonsForShiftZoneDisplay(s).length, 0);
  const approvedCnt = reportsShown.filter((r) => r.status === "approved").length;
  const pendingCnt = reportsShown.filter((r) => r.status === "pending").length;
  const rejectedCnt = reportsShown.filter((r) => r.status === "rejected").length;

  const statusLabel =
    statusFilter === "completed"
      ? "Выполненные"
      : statusFilter === "on_review"
        ? "На проверке"
        : statusFilter === "submitted"
          ? "Сделанные"
          : statusFilter === "waiting_worker"
            ? "Ждут работника"
            : "Все статусы";
  const filterNote = `${typeFilter === "all" ? "Все типы задач" : taskTypeLabel(typeFilter)} · ${statusLabel} · ${dashboardPeriodHumanLabel()}`;

  const mapKpis = [
    ["Фильтр", filterNote],
    ["Заданий", fmt.format(shiftsShown.length)],
    ["Плановых точек", fmt.format(pointsTotal)],
    ["Зон на карте", fmt.format(zonesTotal)],
    ["Отчётов всего", fmt.format(reportsShown.length)],
    ["Зачтено · модерация · отклонено", `${approvedCnt} · ${pendingCnt} · ${rejectedCnt}`]
  ];

  const kpisEl = document.getElementById("map-kpis");
  if (kpisEl) {
    kpisEl.innerHTML = mapKpis
      .map(
        (item) =>
          `<div class="map-kpi"><div class="label">${escapeHtml(item[0])}</div><div class="value">${escapeHtml(String(item[1]))}</div></div>`
      )
      .join("");
  }

  const reportsByShiftIdShown = reportsShown.reduce((acc, report) => {
    if (!acc[report.shiftId]) acc[report.shiftId] = [];
    acc[report.shiftId].push(report);
    return acc;
  }, {});
  const usersById = Object.fromEntries(latestUsers.map((user) => [user.id, user]));
  const todayYmd = toLocalYMD(new Date());

  const statusLabelForShift = (shift, shiftReports) => {
    const approvedUnits = shiftReports
      .filter((report) => report.status === "approved")
      .reduce((sum, report) => sum + (Number(report.approvedUnits) || 0), 0);
    if (approvedUnits >= (Number(shift.plannedUnits) || 0) && shift.plannedUnits > 0) return "Выполнено";
    if (shiftReports.length > 0) return "В работе";
    return "Опубликовано";
  };

  const assignmentLabelForShift = (shiftReports) => {
    if (!shiftReports.length) return "Не взято";
    const workerIds = [...new Set(shiftReports.map((report) => report.workerId))];
    const workerNames = workerIds
      .map((id) => usersById[id]?.fullName || id)
      .slice(0, 3);
    const tail = workerIds.length > 3 ? ` +${workerIds.length - 3}` : "";
    return `Взято: ${workerNames.join(", ")}${tail}`;
  };
  const geoMetaForShift = (shift) => {
    const houses = Number(shift?.settings?.houses ?? shift?.settings?.estimatedHouses);
    const entrances = Number(shift?.settings?.entrances ?? shift?.settings?.estimatedEntrances);
    const apartments = Number(shift?.settings?.apartmentsEstimated ?? shift?.settings?.estimatedApartments);
    if (!Number.isFinite(houses) && !Number.isFinite(entrances) && !Number.isFinite(apartments)) return [];
    const chips = [];
    if (Number.isFinite(houses)) chips.push({ kind: "houses", label: `Домов: ${fmt.format(Math.max(0, Math.round(houses)))}` });
    if (Number.isFinite(entrances)) chips.push({ kind: "entrances", label: `Подъездов: ${fmt.format(Math.max(0, Math.round(entrances)))}` });
    if (Number.isFinite(apartments)) chips.push({ kind: "apartments", label: `Квартир: ${fmt.format(Math.max(0, Math.round(apartments)))}` });
    return chips;
  };
  const geoMetaForShifts = (shiftsList) => {
    const totals = shiftsList.reduce(
      (acc, shift) => {
        const h = Number(shift?.settings?.houses ?? shift?.settings?.estimatedHouses);
        const e = Number(shift?.settings?.entrances ?? shift?.settings?.estimatedEntrances);
        const a = Number(shift?.settings?.apartmentsEstimated ?? shift?.settings?.estimatedApartments);
        if (Number.isFinite(h)) acc.houses += h;
        if (Number.isFinite(e)) acc.entrances += e;
        if (Number.isFinite(a)) acc.apartments += a;
        return acc;
      },
      { houses: 0, entrances: 0, apartments: 0, hasAny: false }
    );
    totals.hasAny =
      shiftsList.some((shift) =>
        [shift?.settings?.houses, shift?.settings?.estimatedHouses, shift?.settings?.entrances, shift?.settings?.estimatedEntrances, shift?.settings?.apartmentsEstimated, shift?.settings?.estimatedApartments].some((v) =>
          Number.isFinite(Number(v))
        )
      );
    if (!totals.hasAny) return [];
    return [
      { kind: "houses", label: `Домов: ${fmt.format(Math.max(0, Math.round(totals.houses)))}` },
      { kind: "entrances", label: `Подъездов: ${fmt.format(Math.max(0, Math.round(totals.entrances)))}` },
      { kind: "apartments", label: `Квартир: ${fmt.format(Math.max(0, Math.round(totals.apartments)))}` }
    ];
  };
  const renderGeoChips = (chips) =>
    Array.isArray(chips) && chips.length
      ? chips
          .map((chip) => `<span class="map-geo-chip map-geo-chip--${escapeHtml(chip.kind)}">${escapeHtml(chip.label)}</span>`)
          .join("")
      : "";

  const shiftsToday = shiftsShown.filter((shift) => (shift.dateISO || "").slice(0, 10) === todayYmd);
  const byRegionToday = shiftsToday.reduce((acc, shift) => {
    const regionKey = shift.zoneLabel || dashboardCityForShift(shift) || "Без региона";
    if (!acc[regionKey]) acc[regionKey] = [];
    acc[regionKey].push(shift);
    return acc;
  }, {});

  const todayRegionCards = Object.entries(byRegionToday)
    .sort((a, b) => a[0].localeCompare(b[0], "ru"))
    .map(([region, regionShifts]) => {
      const groupedEntries = [];
      const batchMap = new Map();
      regionShifts.forEach((shift) => {
        const batchTitle = String(shift.settings?.batchTaskTitle || "").trim();
        if (batchTitle) {
          const key = `${shift.taskType}:${batchTitle}`;
          if (!batchMap.has(key)) {
            const entry = { kind: "task_batch", title: batchTitle, taskType: shift.taskType, shifts: [] };
            batchMap.set(key, entry);
            groupedEntries.push(entry);
          }
          batchMap.get(key).shifts.push(shift);
        } else {
          groupedEntries.push({ kind: "single", shift });
        }
      });

      const rows = groupedEntries
        .map((entry, entryIdx) => {
          if (entry.kind === "task_batch") {
            const batchShifts = entry.shifts;
            const allReports = batchShifts.flatMap((shift) => reportsByShiftIdShown[shift.id] || []);
            const geoMeta = geoMetaForShifts(batchShifts);
            const workers = [...new Set(allReports.map((report) => report.workerId))]
              .map((id) => usersById[id]?.fullName || id)
              .slice(0, 2);
            const who = workers.length ? workers.join(", ") : "—";
            const batchFocusShiftId = batchShifts[0]?.id || "";
            const cardId = `batch-${entryIdx}-${entry.title.replace(/\s+/g, "-")}`;
            const subtaskButtons = batchShifts
              .map((shift, subIdx) => {
                const point = shift.points?.[0];
                if (!point) return "";
                const shortAddress =
                  String(shift.settings?.pointLabel || point.address || "").trim() || `Точка ${subIdx + 1}`;
                return `<button type="button" class="map-subtask-btn" data-map-point-lat="${Number(point.lat)}" data-map-point-lng="${Number(point.lng)}" title="${escapeHtml(
                  shortAddress
                )}">${escapeHtml(shortAddress)}</button>`;
              })
              .join("");
            return `<div class="map-item map-task-card" data-map-shift-card="${cardId}">
              <div class="map-task-card__head">
                <button type="button" class="map-task-row__toggle" data-map-shift-toggle="${cardId}" aria-expanded="false">
                  <strong>${escapeHtml(taskTypeLabel(entry.taskType))}</strong> — ${escapeHtml(entry.title)}
                </button>
                <div class="map-task-row__actions">
                  <button type="button" class="map-task-row__delete" data-map-batch-delete-title="${encodeURIComponent(entry.title)}" data-map-batch-delete-type="${escapeHtml(entry.taskType)}" title="Удалить задание">🗑</button>
                  <button type="button" class="map-task-row__focus" data-map-shift-focus="${batchFocusShiftId}">На карте</button>
                </div>
              </div>
              <div class="map-task-row__body" data-map-shift-body hidden>
                <div class="map-task-row__meta">
                  <span class="map-status-chip map-status-chip--${allReports.length ? "progress" : "new"}">${allReports.length ? "В работе" : "Опубликовано"}</span>
                  <span>${allReports.length ? "Взято" : "Не взято"}</span>
                  <span>Исп.: ${escapeHtml(who)}</span>
                  <span>Подзаданий: ${fmt.format(batchShifts.length)}</span>
                  ${renderGeoChips(geoMeta)}
                </div>
                <div class="map-subtasks-list">${subtaskButtons}</div>
              </div>
            </div>`;
          }

          const shift = entry.shift;
          const shiftReports = reportsByShiftIdShown[shift.id] || [];
          const geoMeta = geoMetaForShift(shift);
          const status = statusLabelForShift(shift, shiftReports);
          const assigned = shiftReports.length > 0;
          const workers = [...new Set(shiftReports.map((report) => report.workerId))]
            .map((id) => usersById[id]?.fullName || id)
            .slice(0, 2);
          const who = workers.length ? workers.join(", ") : "—";
          const subtasks =
            Array.isArray(shift.points) && shift.points.length > 1
              ? `<details class="map-subtasks">
                  <summary>Подзадания: ${shift.points.length}</summary>
                  <div class="map-subtasks-list">
                    ${shift.points
                      .map(
                        (point, pointIdx) => `<button
                          type="button"
                          class="map-subtask-btn"
                          data-map-point-lat="${Number(point.lat)}"
                          data-map-point-lng="${Number(point.lng)}"
                          title="${escapeHtml(point.address || `Точка ${pointIdx + 1}`)}"
                        >
                          ${escapeHtml(point.address || `Точка ${pointIdx + 1}`)}
                        </button>`
                      )
                      .join("")}
                  </div>
                </details>`
              : "";
          return `<div class="map-item map-task-card" data-map-shift-card="${shift.id}">
            <div class="map-task-card__head">
              <button type="button" class="map-task-row__toggle" data-map-shift-toggle="${shift.id}" aria-expanded="false">
                <strong>${escapeHtml(taskTypeLabel(shift.taskType))}</strong> — ${escapeHtml(shift.title)}
              </button>
              <div class="map-task-row__actions">
                <button type="button" class="map-task-row__delete" data-map-shift-delete="${shift.id}" title="Удалить задание">🗑</button>
                <button type="button" class="map-task-row__focus" data-map-shift-focus="${shift.id}">На карте</button>
              </div>
            </div>
            <div class="map-task-row__body" data-map-shift-body hidden>
            <div class="map-task-row__meta">
              <span class="map-status-chip map-status-chip--${status === "Выполнено" ? "done" : status === "В работе" ? "progress" : "new"}">${escapeHtml(status)}</span>
              <span>${assigned ? "Взято" : "Не взято"}</span>
              <span>Исп.: ${escapeHtml(who)}</span>
              <span>Отчётов: ${fmt.format(shiftReports.length)}</span>
              ${renderGeoChips(geoMeta)}
            </div>
            ${subtasks}
            </div>
          </div>`;
        })
        .join("");
      return `<div class="map-item map-item-intro"><strong>${escapeHtml(region)}</strong> · заданий: ${fmt.format(
        regionShifts.length
      )}</div>${rows}`;
    })
    .join("");

  const listEl = document.getElementById("map-explain-list");
  if (listEl) {
    const todayBlockHeader = `<div class="map-item map-item-intro"><strong>Задания на сегодня:</strong> ${fmt.format(
      shiftsToday.length
    )}</div>`;
    listEl.innerHTML =
      todayBlockHeader +
      (todayRegionCards || `<div class="map-item">На сегодня нет заданий под текущий фильтр.</div>`);
  }
}

function renderTrendChartDynamic(allReports, allShifts, anchorYmd) {
  if (trendChart) trendChart.destroy();
  const labels = [];
  const buckets = [];
  if (dashboardPeriod === "day") {
    for (let hour = 0; hour < 24; hour += 1) {
      labels.push(`${String(hour).padStart(2, "0")}:00`);
      buckets.push(hour);
    }
  } else {
    const range = getDashboardYMDRange();
    const days = [];
    const [startY, startM, startD] = range.start.split("-").map(Number);
    const [endY, endM, endD] = range.end.split("-").map(Number);
    const cur = new Date(startY, startM - 1, startD);
    const end = new Date(endY, endM - 1, endD);
    while (cur <= end) {
      days.push(toLocalYMD(cur));
      cur.setDate(cur.getDate() + 1);
      if (days.length > 400) break;
    }
    days.forEach((ymd) => {
      const [y, m, d] = ymd.split("-").map(Number);
      labels.push(new Date(y, m - 1, d).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" }));
      buckets.push(ymd);
    });
  }
  const shiftById = Object.fromEntries(allShifts.map((shift) => [shift.id, shift]));
  const reportsByBucket = allReports.reduce((acc, report) => {
    const reportDate = new Date(report.createdAtISO);
    const key =
      dashboardPeriod === "day"
        ? reportDate.getHours()
        : (report.createdAtISO || "").slice(0, 10);
    if (!acc[key]) acc[key] = [];
    acc[key].push(report);
    return acc;
  }, {});
  const metricByType = {
    picket: [],
    apm_distribution: [],
    poster_pasting: [],
    small_tasks: []
  };
  let runPicket = 0;
  let runApm = 0;
  let runPoster = 0;
  let runSmall = 0;
  buckets.forEach((bucket) => {
    const bucketReports = reportsByBucket[bucket] || [];
    bucketReports.forEach((report) => {
      const shift = shiftById[report.shiftId];
      if (!shift) return;
      if (shift.taskType === "picket") runPicket += 1;
      if (shift.taskType === "apm_distribution" && report.status === "approved") runApm += Number(report.approvedUnits) || 0;
      if (shift.taskType === "poster_pasting") runPoster += 1;
      if (shift.taskType === "small_tasks") runSmall += 1;
    });
    metricByType.picket.push(runPicket);
    metricByType.apm_distribution.push(runApm);
    metricByType.poster_pasting.push(runPoster);
    metricByType.small_tasks.push(runSmall);
  });
  const titleEl = document.getElementById("trend-chart-title");
  if (titleEl) {
    titleEl.textContent =
      dashboardPeriod === "day"
        ? "ДИНАМИКА ЗА ДЕНЬ"
        : dashboardPeriod === "week"
          ? "ДИНАМИКА ЗА НЕДЕЛЮ"
          : "ДИНАМИКА ЗА МЕСЯЦ";
  }

  trendChart = new Chart(document.getElementById("trend-chart"), {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Пикеты",
          data: metricByType.picket,
          borderColor: "#2563eb",
          backgroundColor: "#2563eb",
          tension: 0.25,
          borderWidth: 2,
          pointRadius: 2,
          pointHoverRadius: 3
        },
        {
          label: "Раздача АПМ",
          data: metricByType.apm_distribution,
          borderColor: "#7c3aed",
          backgroundColor: "#7c3aed",
          tension: 0.25,
          borderWidth: 2,
          pointRadius: 2,
          pointHoverRadius: 3
        },
        {
          label: "Расклейка",
          data: metricByType.poster_pasting,
          borderColor: "#ea580c",
          backgroundColor: "#ea580c",
          tension: 0.25,
          borderWidth: 2,
          pointRadius: 2,
          pointHoverRadius: 3
        },
        {
          label: "Малые дела",
          data: metricByType.small_tasks,
          borderColor: "#16a34a",
          backgroundColor: "#16a34a",
          tension: 0.25,
          borderWidth: 2,
          pointRadius: 2,
          pointHoverRadius: 3
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: "top",
          align: "start",
          labels: { color: chartTextColor(), boxWidth: 16, usePointStyle: true, pointStyle: "line", padding: 14 }
        }
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: {
            color: chartTextColor(),
            callback(value) {
              const n = Number(value) || 0;
              if (n >= 1000) return `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}K`;
              return String(n);
            }
          },
          grid: { color: chartGridColor() }
        },
        x: { ticks: { color: chartTextColor(), maxRotation: 0, minRotation: 0, autoSkip: true, maxTicksLimit: 5 }, grid: { display: false } }
      }
    }
  });
  const trendHost = document.querySelector(".dash-chart-host");
  if (trendHost) trendHost.style.minHeight = "340px";
  else trendChart.canvas.parentNode.style.height = "340px";
}

function setupDashboardPeriodControls() {
  document.querySelectorAll("[data-dash-period]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setDashboardPeriod(btn.getAttribute("data-dash-period") || "day");
    });
  });

  window.addEventListener("popstate", () => {
    const fromUrl = parseDashboardPeriod(new URLSearchParams(window.location.search).get(DASHBOARD_PERIOD_URL_PARAM));
    if (!fromUrl || fromUrl === dashboardPeriod) return;
    dashboardPeriod = fromUrl;
    localStorage.setItem(DASHBOARD_PERIOD_STORAGE_KEY, fromUrl);
    applyDashboardPeriodButtons();
    if (latestReports.length || latestShifts.length) {
      renderDashboardPeriodViews(latestShifts, latestReports);
    }
  });
}


function setupIndicatorClicks() {
  document.body.addEventListener("click", (event) => {
    const checksKpi = event.target.closest("[data-checks-action]");
    if (checksKpi instanceof HTMLElement) {
      applyChecksKpiAction(checksKpi.getAttribute("data-checks-action") || "");
      return;
    }
    const dashAction = event.target.closest("[data-dash-action]");
    if (dashAction instanceof HTMLElement) {
      const action = dashAction.getAttribute("data-dash-action");
      if (action) applyDashboardAction(action);
    }
  });
  document.body.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const target = event.target.closest("[data-dash-action], [data-checks-action]");
    if (!(target instanceof HTMLElement)) return;
    event.preventDefault();
    if (target.hasAttribute("data-checks-action")) {
      applyChecksKpiAction(target.getAttribute("data-checks-action") || "");
    } else {
      applyDashboardAction(target.getAttribute("data-dash-action") || "");
    }
  });
}


async function init() {
  dashboardPeriod = readInitialDashboardPeriod();
  applyDashboardPeriodButtons();
  syncDashboardPeriodURL();

  applyOperationsMapLayerPrefsToInputs();
  applyOperationsMapTypeFilterFromStorage();

  await loadRegion();
  setupIndicatorClicks();
  initPicketMap();
  initPosterMap();
  initApmMap();
  initMailboxMap();
  initSmallMap();
  initContactsMap();
  setupTaskBlocks();
  setupTaskCollapsiblePanels();
  setupTasksViewEnhancements();
  setupViewNavigation();
  setupDraftPersistence();
  setupDashboardPeriodControls();
  setupDashboardRegionFilter();
  setupOperationsMapControls();

  const shortcutsDialog = document.getElementById("shortcuts-dialog");
  document.getElementById("btn-shortcuts-help")?.addEventListener("click", () => shortcutsDialog?.showModal?.());
  document.getElementById("shortcuts-close")?.addEventListener("click", () => shortcutsDialog?.close?.());

  document.getElementById("btn-global-refresh")?.addEventListener("click", () => {
    loadData().catch(() => showToast("Ошибка обновления", "error"));
  });

  document.getElementById("reports-search").addEventListener("input", () => {
    renderReportsView(latestShifts, latestReports);
  });

  document.body.addEventListener("click", (event) => {
    const copyBtn = event.target.closest("[data-copy-report]");
    if (copyBtn) {
      event.preventDefault();
      copyReportId(copyBtn.getAttribute("data-copy-report"));
      return;
    }
    const btn = event.target.closest("[data-moderate]");
    if (!btn || !canModerate()) return;
    const reportId = btn.getAttribute("data-report-id");
    const action = btn.getAttribute("data-moderate");
    if (!reportId || !action) return;
    const status = action === "approve" ? "approved" : "rejected";
    if (status === "rejected") {
      if (!confirm("Отклонить этот отчёт? Статус изменится на «Отклонено».")) return;
    }
    btn.disabled = true;
    moderateReport(reportId, status)
      .then(() => showToast(status === "approved" ? "Отчёт зачтён" : "Отчёт отклонён", "success"))
      .catch((err) => showToast(err.message || "Ошибка", "error"))
      .finally(() => {
        btn.disabled = false;
      });
  });

  document.querySelectorAll("[data-jump-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const view = btn.getAttribute("data-jump-view");
      if (view && window.__showView) window.__showView(view);
    });
  });

  document.addEventListener("keydown", (event) => {
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName || "")) return;
    if ((event.key === "r" || event.key === "R") && currentViewName === "dashboard") {
      event.preventDefault();
      loadData().catch(() => showToast("Ошибка обновления", "error"));
      return;
    }
    if (event.key === "?") {
      event.preventDefault();
      document.getElementById("shortcuts-dialog")?.showModal?.();
    }
  });

  document.getElementById("reports-status-filter").addEventListener("change", () => {
    renderReportsView(latestShifts, latestReports);
  });
  document.getElementById("reports-date-filter").addEventListener("change", () => {
    renderReportsView(latestShifts, latestReports);
  });
  document.getElementById("reports-type-filter").addEventListener("change", () => {
    renderReportsView(latestShifts, latestReports);
  });
  document.getElementById("reports-export-pdf").addEventListener("click", () => {
    exportReportsPdf().catch(() => showToast("Ошибка PDF", "error"));
  });
  document.getElementById("tasks-cal-prev").addEventListener("click", () => {
    taskCalendarOffset -= 7;
    renderTasksCalendar();
    renderTaskStats(latestShifts);
  });
  document.getElementById("tasks-cal-next").addEventListener("click", () => {
    taskCalendarOffset += 7;
    renderTasksCalendar();
    renderTaskStats(latestShifts);
  });
  applyStoredUIPreferences();
  applyRoleRestrictions(localStorage.getItem("settings.role") || "admin");
  if (localStorage.getItem("settings.autorefresh") === "1") {
    autoRefreshTimer = setInterval(() => loadData().catch(() => undefined), 30000);
  }
  renderDirectories();
  setupPlanningForm();
  setupSupportChatHandlers();
  await loadUsers();
  await loadData();
}

init().catch((error) => {
  console.error(error);
  setLoading(false);
  showToast(error?.message || "Не удалось загрузить приложение", "error");
  kpiGrid.innerHTML =
    '<div class="kpi"><div class="label">Ошибка</div><div class="value">Проверьте, что сервер запущен</div></div>';
});
