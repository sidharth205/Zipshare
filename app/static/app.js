const VIEWS = ["overview", "files", "links", "analytics"];
const TITLES = { overview: "Overview", files: "Files", links: "Links", analytics: "Analytics" };
const $ = (id) => document.getElementById(id);

let authMode = "login";
let activeView = "overview";
let selectedFile = null;
let cachedAllShares = [];
let latestAnalyticsEvents = [];

const toastEl = $("toast");
const authSection = $("auth-section");
const appShell = $("app-shell");
const overviewSection = $("overview-section");
const dashboardSection = $("dashboard-section");
const linksSection = $("links-section");
const analyticsSection = $("analytics-section");
const sections = { overview: overviewSection, files: dashboardSection, links: linksSection, analytics: analyticsSection };
const pageTitleEl = $("page-title");

const navFilesBtn = $("nav-files");
const navLinksBtn = $("nav-links");
const navAnalyticsBtn = $("nav-analytics");
const refreshAnalyticsBtn = $("refresh-analytics-btn");
const currentUserEmailEl = $("current-user-email");

const tabLogin = $("tab-login");
const tabRegister = $("tab-register");
const authForm = $("auth-form");
const authSubmit = $("auth-submit");
const logoutBtn = $("logout-btn");

const uploadForm = $("upload-form");
const fileInput = $("file-input");
const filesListEl = $("files-list");
const refreshFilesBtn = $("refresh-files-btn");

const shareBuilderCard = $("share-builder-card");
const selectedFileLabel = $("selected-file-label");
const closeShareBtn = $("close-share-btn");
const shareCreateForm = $("share-create-form");
const sharesListEl = $("shares-list");

const expiryModeEl = $("expiry-mode");
const expiryPresetBox = $("expiry-preset-box");
const expiryMinutesBox = $("expiry-minutes-box");
const expiryDatetimeBox = $("expiry-datetime-box");
const unlimitedDownloadsEl = $("unlimited-downloads");
const maxDownloadsEl = $("max-downloads");

const newShareResult = $("new-share-result");
const newShareUrlEl = $("new-share-url");
const copyShareBtn = $("copy-share-btn");
const linksStatusFilter = $("links-status-filter");
const refreshAllLinksBtn = $("refresh-all-links-btn");
const allLinksListEl = $("all-links-list");
const editShareCard = $("edit-share-card");
const editShareSubtitle = $("edit-share-subtitle");
const closeEditShareBtn = $("close-edit-share-btn");
const editShareForm = $("edit-share-form");
const editShareIdInput = $("edit-share-id");
const editShareUnlimitedEl = $("edit-share-unlimited");
const editShareMaxDownloadsEl = $("edit-share-max-downloads");
const expiryDatetimeInput = $("expiry-datetime");
const editShareExpiryInput = $("edit-share-expiry");

const analyticsDaysFilter = $("analytics-days-filter");
const analyticsStatusFilter = $("analytics-status-filter");
const exportAnalyticsCsvBtn = $("export-analytics-csv-btn");
const analyticsChartWrap = $("analytics-chart-wrap");

/* ---------- helpers ---------- */
function getLocalDatetimeMinValue(offsetMinutes = 1) {
  const t = new Date(Date.now() + offsetMinutes * 60 * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}T${p(t.getHours())}:${p(t.getMinutes())}`;
}

function syncDatetimeMinConstraints() {
  const minVal = getLocalDatetimeMinValue(1);
  if (expiryDatetimeInput) expiryDatetimeInput.min = minVal;
  if (editShareExpiryInput) editShareExpiryInput.min = minVal;
}

function triggerReveal(el) {
  if (!el) return;
  el.classList.remove("reveal");
  void el.offsetWidth;
  el.classList.add("reveal");
}

/* Toasts: color-coded by type, auto-dismiss after 4s. showToast(msg, true) still means error. */
const TOAST_ICONS = {
  success: '<path d="M20 6L9 17l-5-5"/>',
  error: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  warning: '<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17h.01"/>',
};

function showToast(message, type = "success") {
  if (type === true) type = "error";
  if (type === false) type = "success";
  const el = document.createElement("div");
  el.className = `toast-item t-${type}`;
  el.setAttribute("role", type === "error" ? "alert" : "status");
  el.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TOAST_ICONS[type] || TOAST_ICONS.info}</svg><span class="toast-msg"></span><button type="button" class="toast-x" aria-label="Dismiss">&times;</button><i class="toast-bar"></i>`;
  el.querySelector(".toast-msg").textContent = message;
  const close = () => {
    el.classList.add("out");
    setTimeout(() => el.remove(), 200);
  };
  el.querySelector(".toast-x").addEventListener("click", close);
  while (toastEl.children.length >= 3) toastEl.firstChild.remove();
  toastEl.appendChild(el);
  setTimeout(close, 4000);
}

function hideToast() {
  toastEl.innerHTML = "";
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, { credentials: "same-origin", ...options });
  let data = null;
  const contentType = res.headers.get("content-type") || "";
  data = contentType.includes("application/json") ? await res.json() : await res.text();
  if (!res.ok) {
    if (res.status === 429) throw new Error("Too many attempts. Wait a moment and try again.");
    const detail = data && data.detail ? data.detail : `Request failed (${res.status})`;
    throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  return data;
}

function getShareStatusKey(s, nowMs = Date.now()) {
  if (s.revoked_at) return "revoked";
  if (new Date(s.expires_at).getTime() <= nowMs) return "expired";
  if (s.max_downloads != null && s.downloads_count >= s.max_downloads) return "exhausted";
  return "active";
}

const STATUS_BADGES = {
  active: `<span class="badge badge-ok">Active</span>`,
  revoked: `<span class="badge badge-bad">Revoked</span>`,
  expired: `<span class="badge badge-muted">Expired</span>`,
  exhausted: `<span class="badge badge-warn">Limit reached</span>`,
};

/* ---------- navigation ---------- */
function closeTransientPanels() {
  selectedFile = null;
  shareBuilderCard.classList.add("hidden");
  newShareResult.classList.add("hidden");
  editShareCard.classList.add("hidden");
}

async function switchView(view) {
  if (!VIEWS.includes(view)) view = "overview";
  const previous = activeView;
  activeView = view;

  document.querySelectorAll("[data-view]").forEach((btn) => {
    const on = btn.dataset.view === view;
    btn.classList.toggle("active", on);
    if (on) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
  Object.entries(sections).forEach(([key, el]) => el.classList.toggle("hidden", key !== view));
  pageTitleEl.textContent = TITLES[view];

  if (previous !== view) {
    closeTransientPanels();
    if (view === "links") linksStatusFilter.value = "all";
  }
  if (location.hash !== `#${view}`) location.hash = view;
  window.scrollTo({ top: 0 });
  triggerReveal(sections[view]);

  if (view === "overview") await loadOverview();
  else if (view === "files") await loadFiles();
  else if (view === "links") await loadAllShares();
  else await loadAnalytics();
}

document.querySelectorAll("[data-view]").forEach((btn) => {
  btn.addEventListener("click", () => switchView(btn.dataset.view));
});
document.querySelectorAll("[data-goto]").forEach((btn) => {
  btn.addEventListener("click", () => switchView(btn.dataset.goto));
});
window.addEventListener("hashchange", () => {
  const v = location.hash.slice(1);
  if (!appShell.classList.contains("hidden") && VIEWS.includes(v) && v !== activeView) switchView(v);
});

$("sidebar-toggle").addEventListener("click", () => {
  const expanded = appShell.classList.toggle("expanded");
  try { localStorage.setItem("zipshare-sidebar", expanded ? "1" : "0"); } catch (_) {}
});
try {
  if (localStorage.getItem("zipshare-sidebar") === "1") appShell.classList.add("expanded");
} catch (_) {}

$("quick-upload-btn").addEventListener("click", async () => {
  await switchView("files");
  fileInput.focus();
  fileInput.scrollIntoView({ behavior: "smooth", block: "center" });
});

refreshAnalyticsBtn.addEventListener("click", loadAnalytics);
refreshAllLinksBtn.addEventListener("click", loadAllShares);
linksStatusFilter.addEventListener("change", renderAllShares);
closeEditShareBtn.addEventListener("click", () => editShareCard.classList.add("hidden"));
editShareUnlimitedEl.addEventListener("change", () => {
  editShareMaxDownloadsEl.disabled = editShareUnlimitedEl.checked;
});

/* ---------- auth (landing) ---------- */
function setAuthMode(mode) {
  authMode = mode;
  tabLogin.classList.toggle("active", mode === "login");
  tabRegister.classList.toggle("active", mode === "register");
  authSubmit.textContent = mode === "login" ? "Log in" : "Create account";
  $("auth-password").autocomplete = mode === "login" ? "current-password" : "new-password";
}

tabLogin.addEventListener("click", () => setAuthMode("login"));
tabRegister.addEventListener("click", () => setAuthMode("register"));

document.querySelectorAll("[data-auth]").forEach((btn) => {
  btn.addEventListener("click", () => {
    setAuthMode(btn.dataset.auth);
    $("auth-card").scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => $("auth-email").focus({ preventScroll: true }), 350);
  });
});

authForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideToast();
  const email = $("auth-email").value.trim();
  const password = $("auth-password").value;
  const endpoint = authMode === "login" ? "/auth/login" : "/auth/register";
  authSubmit.disabled = true;
  try {
    const user = await apiFetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    authForm.reset();
    showToast(`Signed in as ${user.email}`);
    await checkSessionAndLoad();
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    authSubmit.disabled = false;
  }
});

logoutBtn.addEventListener("click", async () => {
  try {
    await apiFetch("/auth/logout", { method: "POST" });
  } catch (err) {
    showToast(err.message, "error");
    return;
  }
  closeTransientPanels();
  history.replaceState(null, "", location.pathname);
  activeView = "overview";
  showToast("You have been logged out.", "info");
  await checkSessionAndLoad();
  window.scrollTo({ top: 0 });
});

/* ---------- files ---------- */
uploadForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideToast();
  const f = fileInput.files[0];
  if (!f) {
    showToast("Choose a file first.", "warning");
    return;
  }
  const formData = new FormData();
  formData.append("file", f);
  try {
    const created = await apiFetch("/api/files", { method: "POST", body: formData });
    fileInput.value = "";
    showToast(`Uploaded ${created.original_name} to private S3.`);
    await loadFiles();
  } catch (err) {
    showToast(err.message, "error");
  }
});

refreshFilesBtn.addEventListener("click", loadFiles);
closeShareBtn.addEventListener("click", () => {
  selectedFile = null;
  shareBuilderCard.classList.add("hidden");
});

expiryModeEl.addEventListener("change", () => {
  const mode = expiryModeEl.value;
  expiryPresetBox.classList.toggle("hidden", mode !== "preset");
  expiryMinutesBox.classList.toggle("hidden", mode !== "minutes");
  expiryDatetimeBox.classList.toggle("hidden", mode !== "datetime");
  if (mode === "datetime") syncDatetimeMinConstraints();
});

unlimitedDownloadsEl.addEventListener("change", () => {
  maxDownloadsEl.disabled = unlimitedDownloadsEl.checked;
});

async function copyTextReliable(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {}
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let copied = false;
  try { copied = document.execCommand("copy"); } catch (_) {}
  document.body.removeChild(ta);
  return copied;
}

copyShareBtn.addEventListener("click", async () => {
  if (!newShareUrlEl.value) return;
  const ok = await copyTextReliable(newShareUrlEl.value);
  if (ok) {
    const prev = copyShareBtn.textContent;
    copyShareBtn.textContent = "Copied";
    copyShareBtn.classList.add("btn-copied");
    showToast("Share link copied to clipboard.");
    setTimeout(() => {
      copyShareBtn.textContent = prev;
      copyShareBtn.classList.remove("btn-copied");
    }, 1600);
  } else {
    newShareUrlEl.focus();
    newShareUrlEl.select();
    showToast("Link selected. Press Ctrl+C or Cmd+C to copy.", "info");
  }
});

async function loadFiles() {
  filesListEl.innerHTML = `<p class="muted">Loading files...</p>`;
  try {
    const files = await apiFetch("/api/files");
    if (!files.length) {
      filesListEl.innerHTML = `<div class="empty">No files yet. Upload one above to create your first share link.</div>`;
      return;
    }
    filesListEl.innerHTML = files
      .map(
        (f) => `
      <div class="file-row">
        <div>
          <strong>${escapeHtml(f.original_name)}</strong>
          <div class="muted">${formatBytes(f.size_bytes)} · ${escapeHtml(f.content_type)}</div>
        </div>
        <div class="actions-group">
          <button type="button" class="btn btn-primary btn-sm" data-share-id="${f.id}" data-share-name="${escapeHtml(f.original_name)}">Share</button>
          <button type="button" class="btn btn-danger btn-sm" data-delete-id="${f.id}">Delete</button>
        </div>
      </div>`
      )
      .join("");

    filesListEl.querySelectorAll("[data-share-id]").forEach((btn) => {
      btn.addEventListener("click", () => openShareBuilder(btn.dataset.shareId, btn.dataset.shareName));
    });

    filesListEl.querySelectorAll("[data-delete-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        hideToast();
        try {
          await apiFetch(`/api/files/${btn.dataset.deleteId}`, { method: "DELETE" });
          if (selectedFile && selectedFile.id === btn.dataset.deleteId) {
            selectedFile = null;
            shareBuilderCard.classList.add("hidden");
          }
          showToast("File deleted from S3 and dashboard.");
          await loadFiles();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  } catch (err) {
    filesListEl.innerHTML = `<p class="muted">Could not load files.</p>`;
    showToast(err.message, "error");
  }
}

async function openShareBuilder(fileId, fileName) {
  selectedFile = { id: fileId, name: fileName };
  selectedFileLabel.textContent = `File: ${fileName}`;
  newShareResult.classList.add("hidden");
  shareBuilderCard.classList.remove("hidden");
  triggerReveal(shareBuilderCard);
  shareBuilderCard.scrollIntoView({ behavior: "smooth", block: "start" });
  setTimeout(() => expiryModeEl.focus({ preventScroll: true }), 300);
  await loadSharesForSelectedFile();
}

async function loadSharesForSelectedFile() {
  if (!selectedFile) return;
  sharesListEl.innerHTML = `<p class="muted">Loading links...</p>`;
  try {
    const shares = await apiFetch(`/api/files/${selectedFile.id}/shares`);
    if (!shares.length) {
      sharesListEl.innerHTML = `<div class="empty">No links for this file yet.</div>`;
      return;
    }
    const now = Date.now();
    sharesListEl.innerHTML = shares
      .map((s) => {
        const isRevoked = Boolean(s.revoked_at);
        const capText = s.max_downloads == null ? "Unlimited" : `${s.downloads_count} / ${s.max_downloads}`;
        return `
        <div class="share-item">
          <div>
            ${STATUS_BADGES[getShareStatusKey(s, now)]}
            ${s.password_protected ? `<span class="badge">Password</span>` : ""}
            ${s.custom_filename ? `<span class="badge">${escapeHtml(s.custom_filename)}</span>` : ""}
            <div class="muted">Downloads: ${capText} · Expires: ${new Date(s.expires_at).toLocaleString()}</div>
            ${s.note ? `<div class="muted">Note: ${escapeHtml(s.note)}</div>` : ""}
          </div>
          <div class="actions-group">
            ${!isRevoked ? `<button type="button" class="btn btn-danger btn-sm" data-revoke-id="${s.id}">Revoke</button>` : ""}
          </div>
        </div>`;
      })
      .join("");

    sharesListEl.querySelectorAll("[data-revoke-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        hideToast();
        try {
          await apiFetch(`/api/shares/${btn.dataset.revokeId}`, { method: "DELETE" });
          showToast("Share link revoked.", "warning");
          await loadSharesForSelectedFile();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  } catch (err) {
    sharesListEl.innerHTML = `<p class="muted">Could not load share links.</p>`;
    showToast(err.message, "error");
  }
}

shareCreateForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideToast();
  if (!selectedFile) return;

  const payload = {
    unlimited_downloads: unlimitedDownloadsEl.checked,
    max_downloads: unlimitedDownloadsEl.checked ? null : Number(maxDownloadsEl.value || 1),
  };

  const mode = expiryModeEl.value;
  if (mode === "preset") {
    payload.expires_preset = $("expiry-preset").value;
  } else if (mode === "minutes") {
    payload.expires_in_minutes = Number($("expiry-minutes").value);
  } else if (mode === "datetime") {
    const dtVal = $("expiry-datetime").value;
    if (!dtVal) {
      showToast("Pick an expiration date and time.", "warning");
      return;
    }
    const chosenMs = new Date(dtVal).getTime();
    if (Number.isNaN(chosenMs) || chosenMs <= Date.now()) {
      showToast("Expiration date and time must be in the future.", "warning");
      return;
    }
    payload.expires_at = new Date(dtVal).toISOString();
  }

  const pw = $("share-password").value;
  if (pw) payload.password = pw;
  const customName = $("custom-filename").value.trim();
  if (customName) payload.custom_filename = customName;
  const note = $("share-note").value.trim();
  if (note) payload.note = note;

  try {
    const created = await apiFetch(`/api/files/${selectedFile.id}/shares`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    newShareUrlEl.value = created.share_url;
    newShareResult.classList.remove("hidden");
    triggerReveal(newShareResult);
    $("share-password").value = "";
    showToast("Share link created.");
    newShareResult.scrollIntoView({ behavior: "smooth", block: "center" });
    newShareUrlEl.focus({ preventScroll: true });
    newShareUrlEl.select();
    await loadSharesForSelectedFile();
  } catch (err) {
    showToast(err.message, "error");
  }
});

/* ---------- overview ---------- */
function sparkline(id, values, color) {
  const el = $(id);
  if (!values.length) {
    el.innerHTML = "";
    return;
  }
  const w = 120, h = 32, max = Math.max(1, ...values);
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(h - 3 - (v / max) * (h - 8)).toFixed(1)}`).join(" ");
  el.setAttribute("viewBox", `0 0 ${w} ${h}`);
  el.innerHTML = `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
}

function ring(id, value, total, label, color) {
  const pct = total ? Math.round((value / total) * 100) : 0;
  const c = 2 * Math.PI * 38;
  $(id).innerHTML = `
    <svg viewBox="0 0 100 100" role="img" aria-label="${escapeHtml(label)} ${pct}%">
      <circle cx="50" cy="50" r="38" fill="none" stroke="#dfeae6" stroke-width="10"/>
      <circle cx="50" cy="50" r="38" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round"
        stroke-dasharray="${((pct / 100) * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 50 50)"/>
      <text x="50" y="56" text-anchor="middle" class="ring-num">${pct}%</text>
    </svg>
    <div class="muted">${escapeHtml(label)}</div>`;
}

async function loadOverview() {
  try {
    const [files, shares, an] = await Promise.all([
      apiFetch("/api/files"),
      apiFetch("/api/shares"),
      apiFetch("/api/analytics?days=14"),
    ]);
    cachedAllShares = shares;
    const s = an.summary;
    const series = an.daily_series || [];
    const events = an.events || [];

    $("ov-downloads").textContent = s.total_downloads;
    $("ov-active").textContent = s.active_shares;
    $("ov-total-links").textContent = s.total_shares;
    $("ov-blocked").textContent = s.blocked_attempts;
    $("ov-files-count").textContent = files.length;
    $("ov-storage").textContent = formatBytes(files.reduce((sum, f) => sum + (f.size_bytes || 0), 0));

    sparkline("ov-spark-dl", series.map((p) => p.allowed_count), "#2f7fd1");
    sparkline("ov-spark-bl", series.map((p) => p.blocked_count), "#e2664f");
    renderTrendChart(series, $("ov-chart"));
    ring("ov-ring-links", s.active_shares, s.total_shares, "Links active", "#1e9e78");
    ring("ov-ring-rate", s.total_downloads, s.total_downloads + s.blocked_attempts, "Attempts allowed", "#2f7fd1");

    const ovFiles = $("ov-files");
    ovFiles.innerHTML = files.length
      ? files.slice(0, 5).map((f) => `
        <div class="mini-row">
          <div><strong>${escapeHtml(f.original_name)}</strong><div class="muted">${formatBytes(f.size_bytes)}</div></div>
          <button type="button" class="btn btn-primary btn-sm" data-ov-share="${f.id}" data-ov-name="${escapeHtml(f.original_name)}">Share</button>
        </div>`).join("")
      : `<div class="empty">No files yet.<br><button type="button" class="btn btn-primary btn-sm" id="ov-upload-cta">Upload your first file</button></div>`;
    ovFiles.querySelectorAll("[data-ov-share]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        await switchView("files");
        openShareBuilder(btn.dataset.ovShare, btn.dataset.ovName);
      })
    );
    const cta = $("ov-upload-cta");
    if (cta) cta.addEventListener("click", () => $("quick-upload-btn").click());

    const now = Date.now();
    $("ov-links").innerHTML = shares.length
      ? shares.slice(0, 5).map((sh) => `
        <div class="mini-row">
          <div><strong>${escapeHtml(sh.custom_filename || sh.filename)}</strong>
          <div class="muted">${sh.max_downloads == null ? "Unlimited" : `${sh.downloads_count} / ${sh.max_downloads}`} downloads</div></div>
          ${STATUS_BADGES[getShareStatusKey(sh, now)]}
        </div>`).join("")
      : `<div class="empty">No links yet. Share a file to create one.</div>`;

    $("ov-activity").innerHTML = events.length
      ? events.slice(0, 5).map((ev) => `
        <div class="mini-row">
          <div><strong>${escapeHtml(ev.custom_filename || ev.filename)}</strong>
          <div class="muted">${escapeHtml(ev.client_label)} · ${new Date(ev.occurred_at ?? ev.created_at).toLocaleString()}</div></div>
          ${ev.allowed ? `<span class="badge badge-ok">Downloaded</span>` : `<span class="badge badge-bad">Blocked</span>`}
        </div>`).join("")
      : `<div class="empty">No download attempts yet.</div>`;
  } catch (err) {
    showToast(err.message, "error");
  }
}

/* ---------- all links ---------- */
async function loadAllShares() {
  allLinksListEl.innerHTML = `<p class="muted">Loading share links...</p>`;
  try {
    cachedAllShares = await apiFetch("/api/shares");
    renderAllShares();
  } catch (err) {
    allLinksListEl.innerHTML = `<p class="muted">Could not load share links.</p>`;
    showToast(err.message, "error");
  }
}

function renderAllShares() {
  const filter = linksStatusFilter.value;
  const nowMs = Date.now();
  const filtered = cachedAllShares.filter((s) => (filter === "all" ? true : getShareStatusKey(s, nowMs) === filter));

  if (!filtered.length) {
    allLinksListEl.innerHTML = `<div class="empty">No share links match this filter.</div>`;
    return;
  }

  allLinksListEl.innerHTML = filtered
    .map((s) => {
      const capText = s.max_downloads == null ? "Unlimited" : `${s.downloads_count} / ${s.max_downloads}`;
      const toggleBtn = s.revoked_at
        ? `<button type="button" class="btn btn-secondary btn-sm" data-reopen-id="${s.id}">Re-enable</button>`
        : `<button type="button" class="btn btn-danger btn-sm" data-revoke-all-id="${s.id}">Revoke</button>`;
      return `
        <div class="share-item">
          <div>
            <strong>${escapeHtml(s.filename)}</strong>
            ${STATUS_BADGES[getShareStatusKey(s, nowMs)]}
            ${s.password_protected ? `<span class="badge">Password</span>` : ""}
            ${s.custom_filename ? `<span class="badge">${escapeHtml(s.custom_filename)}</span>` : ""}
            <div class="muted">Downloads: ${capText} · Expires: ${new Date(s.expires_at).toLocaleString()}</div>
            ${s.note ? `<div class="muted">Note: ${escapeHtml(s.note)}</div>` : ""}
          </div>
          <div class="actions-group">
            <button type="button" class="btn btn-secondary btn-sm" data-edit-share-id="${s.id}">Edit</button>
            ${toggleBtn}
          </div>
        </div>`;
    })
    .join("");

  allLinksListEl.querySelectorAll("[data-edit-share-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = cachedAllShares.find((item) => item.id === btn.dataset.editShareId);
      if (target) openEditShare(target);
    });
  });

  const setRevoked = (selector, attr, revoked, okMsg, type) => {
    allLinksListEl.querySelectorAll(selector).forEach((btn) => {
      btn.addEventListener("click", async () => {
        hideToast();
        try {
          await apiFetch(`/api/shares/${btn.dataset[attr]}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ revoked }),
          });
          showToast(okMsg, type);
          await loadAllShares();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  };
  setRevoked("[data-revoke-all-id]", "revokeAllId", true, "Share link revoked.", "warning");
  setRevoked("[data-reopen-id]", "reopenId", false, "Share link re-enabled.", "success");
}

function openEditShare(share) {
  syncDatetimeMinConstraints();
  editShareIdInput.value = share.id;
  editShareSubtitle.textContent = `File: ${share.filename}`;
  $("edit-share-expiry").value = "";
  editShareUnlimitedEl.checked = share.max_downloads == null;
  editShareMaxDownloadsEl.disabled = share.max_downloads == null;
  editShareMaxDownloadsEl.value = share.max_downloads ?? 3;
  $("edit-share-clear-pw").checked = false;
  $("edit-share-password").value = "";
  $("edit-share-custom-filename").value = share.custom_filename ?? "";
  $("edit-share-note").value = share.note ?? "";
  editShareCard.classList.remove("hidden");
  triggerReveal(editShareCard);
  editShareCard.scrollIntoView({ behavior: "smooth", block: "start" });
  setTimeout(() => $("edit-share-expiry").focus({ preventScroll: true }), 300);
}

editShareForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideToast();
  const id = editShareIdInput.value;
  if (!id) return;

  const body = {
    unlimited_downloads: editShareUnlimitedEl.checked,
    clear_password: $("edit-share-clear-pw").checked,
    custom_filename: $("edit-share-custom-filename").value.trim(),
    note: $("edit-share-note").value.trim(),
  };
  if (!editShareUnlimitedEl.checked) body.max_downloads = Number(editShareMaxDownloadsEl.value || 1);

  const dtVal = $("edit-share-expiry").value;
  if (dtVal) {
    const chosenMs = new Date(dtVal).getTime();
    if (Number.isNaN(chosenMs) || chosenMs <= Date.now()) {
      showToast("Expiration date and time must be in the future.", "warning");
      return;
    }
    body.expires_at = new Date(dtVal).toISOString();
  }
  const newPw = $("edit-share-password").value;
  if (newPw) body.password = newPw;

  try {
    await apiFetch(`/api/shares/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    editShareCard.classList.add("hidden");
    showToast("Share link updated.");
    await loadAllShares();
  } catch (err) {
    showToast(err.message, "error");
  }
});

/* ---------- analytics ---------- */
analyticsDaysFilter.addEventListener("change", loadAnalytics);
analyticsStatusFilter.addEventListener("change", loadAnalytics);

exportAnalyticsCsvBtn.addEventListener("click", () => {
  if (!latestAnalyticsEvents.length) {
    showToast("No analytics rows to export.", "warning");
    return;
  }
  const headers = ["timestamp", "file", "custom_filename", "allowed", "reason", "client_label", "client_ip", "user_agent"];
  const lines = [
    headers.join(","),
    ...latestAnalyticsEvents.map((ev) =>
      [
        ev.occurred_at ?? ev.created_at,
        ev.filename,
        ev.custom_filename || "",
        ev.allowed ? "true" : "false",
        ev.reason,
        ev.client_label,
        ev.client_ip || "",
        ev.user_agent || "",
      ]
        .map((val) => `"${String(val ?? "").replaceAll('"', '""')}"`)
        .join(",")
    ),
  ];
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `zipshare-analytics-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("CSV downloaded.", "info");
});

function renderTrendChart(series, target = analyticsChartWrap) {
  if (!series || !series.length) {
    target.innerHTML = `<p class="muted">No activity in this window.</p>`;
    return;
  }
  const maxVal = Math.max(1, ...series.map((pt) => Math.max(pt.allowed_count, pt.blocked_count)));
  const width = 680, height = 130, padX = 12;
  const colW = (width - padX * 2) / series.length;

  const bars = series
    .map((pt, idx) => {
      const x = padX + idx * colW;
      const allowedH = Math.round((pt.allowed_count / maxVal) * (height - 26));
      const blockedH = Math.round((pt.blocked_count / maxVal) * (height - 26));
      const halfW = Math.max(4, colW * 0.34);
      return `
        <g>
          <title>${pt.date}: ${pt.allowed_count} allowed, ${pt.blocked_count} blocked</title>
          <rect x="${x + 2}" y="${height - 18 - allowedH}" width="${halfW}" height="${allowedH}" rx="2" fill="#2f7fd1"/>
          <rect x="${x + 4 + halfW}" y="${height - 18 - blockedH}" width="${halfW}" height="${blockedH}" rx="2" fill="#e2664f"/>
          <text x="${x + colW / 2}" y="${height - 3}" text-anchor="middle" font-size="9" fill="#5b6b78">${pt.date.slice(5)}</text>
        </g>`;
    })
    .join("");

  target.innerHTML = `
    <div class="chart-legend">
      <span><i class="dot" style="background:#2f7fd1"></i>Allowed downloads</span>
      <span><i class="dot" style="background:#e2664f"></i>Blocked attempts</span>
    </div>
    <svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img" aria-label="Daily downloads and blocked attempts">${bars}</svg>`;
}

async function loadAnalytics() {
  const tbody = $("analytics-events-body");
  tbody.innerHTML = `<tr><td colspan="4" class="muted">Loading activity...</td></tr>`;
  try {
    const params = new URLSearchParams();
    if (analyticsDaysFilter.value) params.set("days", analyticsDaysFilter.value);
    if (analyticsStatusFilter.value !== "all") params.set("allowed", analyticsStatusFilter.value);
    const qs = params.toString() ? `?${params.toString()}` : "";
    const data = await apiFetch(`/api/analytics${qs}`);

    $("stat-total-downloads").textContent = data.summary.total_downloads;
    $("stat-active-shares").textContent = data.summary.active_shares;
    $("stat-total-shares").textContent = data.summary.total_shares;
    $("stat-blocked-attempts").textContent = data.summary.blocked_attempts;

    latestAnalyticsEvents = data.events || [];
    renderTrendChart(data.daily_series || []);

    if (!latestAnalyticsEvents.length) {
      tbody.innerHTML = `<tr><td colspan="4" class="muted">No download attempts recorded yet.</td></tr>`;
      return;
    }

    tbody.innerHTML = latestAnalyticsEvents
      .map((ev) => {
        const displayFile = ev.custom_filename ? `${ev.custom_filename} (${ev.filename})` : ev.filename;
        const badge = ev.allowed
          ? `<span class="badge badge-ok">Downloaded</span>`
          : `<span class="badge badge-bad">Blocked (${escapeHtml(ev.reason)})</span>`;
        const ts = ev.occurred_at ?? ev.created_at;
        return `
          <tr>
            <td class="muted">${new Date(ts).toLocaleString()}</td>
            <td><strong>${escapeHtml(displayFile)}</strong></td>
            <td>
              <div>${escapeHtml(ev.client_label)}</div>
              ${ev.client_ip ? `<div class="muted mono">IP: ${escapeHtml(ev.client_ip)}</div>` : ""}
              ${ev.user_agent ? `<div class="muted mono">${escapeHtml(ev.user_agent)}</div>` : ""}
            </td>
            <td>${badge}</td>
          </tr>`;
      })
      .join("");
  } catch (err) {
    latestAnalyticsEvents = [];
    renderTrendChart([]);
    tbody.innerHTML = `<tr><td colspan="4" class="muted">Could not load analytics.</td></tr>`;
    showToast(err.message, "error");
  }
}

/* ---------- session ---------- */
async function checkSessionAndLoad() {
  try {
    const me = await apiFetch("/auth/me");
    if (me.authenticated && me.user) {
      authSection.classList.add("hidden");
      appShell.classList.remove("hidden");
      currentUserEmailEl.textContent = me.user.email;
      const fromHash = location.hash.slice(1);
      await switchView(VIEWS.includes(fromHash) ? fromHash : "overview");
    } else {
      appShell.classList.add("hidden");
      authSection.classList.remove("hidden");
    }
  } catch (err) {
    showToast(err.message, "error");
  }
}

syncDatetimeMinConstraints();
checkSessionAndLoad();