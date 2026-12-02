let authMode = "login";
let activeView = "files";
let selectedFile = null;

const toastEl = document.getElementById("toast");
const authSection = document.getElementById("auth-section");
const dashboardSection = document.getElementById("dashboard-section");
const analyticsSection = document.getElementById("analytics-section");
const mainNav = document.getElementById("main-nav");
const navFilesBtn = document.getElementById("nav-files");
const navAnalyticsBtn = document.getElementById("nav-analytics");
const refreshAnalyticsBtn = document.getElementById("refresh-analytics-btn");

const userBar = document.getElementById("user-bar");
const currentUserEmailEl = document.getElementById("current-user-email");

const tabLogin = document.getElementById("tab-login");
const tabRegister = document.getElementById("tab-register");
const authForm = document.getElementById("auth-form");
const authSubmit = document.getElementById("auth-submit");
const logoutBtn = document.getElementById("logout-btn");

const uploadForm = document.getElementById("upload-form");
const fileInput = document.getElementById("file-input");
const filesListEl = document.getElementById("files-list");
const refreshFilesBtn = document.getElementById("refresh-files-btn");

const shareBuilderCard = document.getElementById("share-builder-card");
const selectedFileLabel = document.getElementById("selected-file-label");
const closeShareBtn = document.getElementById("close-share-btn");
const shareCreateForm = document.getElementById("share-create-form");
const sharesListEl = document.getElementById("shares-list");

const expiryModeEl = document.getElementById("expiry-mode");
const expiryPresetBox = document.getElementById("expiry-preset-box");
const expiryMinutesBox = document.getElementById("expiry-minutes-box");
const expiryDatetimeBox = document.getElementById("expiry-datetime-box");
const unlimitedDownloadsEl = document.getElementById("unlimited-downloads");
const maxDownloadsEl = document.getElementById("max-downloads");

const newShareResult = document.getElementById("new-share-result");
const newShareUrlEl = document.getElementById("new-share-url");
const copyShareBtn = document.getElementById("copy-share-btn");
const linksSection = document.getElementById("links-section");
const navLinksBtn = document.getElementById("nav-links");
const linksStatusFilter = document.getElementById("links-status-filter");
const refreshAllLinksBtn = document.getElementById("refresh-all-links-btn");
const allLinksListEl = document.getElementById("all-links-list");
const editShareCard = document.getElementById("edit-share-card");
const editShareSubtitle = document.getElementById("edit-share-subtitle");
const closeEditShareBtn = document.getElementById("close-edit-share-btn");
const editShareForm = document.getElementById("edit-share-form");
const editShareIdInput = document.getElementById("edit-share-id");
const editShareUnlimitedEl = document.getElementById("edit-share-unlimited");
const editShareMaxDownloadsEl = document.getElementById("edit-share-max-downloads");
const expiryDatetimeInput = document.getElementById("expiry-datetime");
const editShareExpiryInput = document.getElementById("edit-share-expiry");

function getLocalDatetimeMinValue(offsetMinutes = 1) {
  const target = new Date(Date.now() + offsetMinutes * 60 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T${pad(target.getHours())}:${pad(target.getMinutes())}`;
}

function syncDatetimeMinConstraints() {
  const minVal = getLocalDatetimeMinValue(1);
  if (expiryDatetimeInput) {
    expiryDatetimeInput.min = minVal;
  }
  if (editShareExpiryInput) {
    editShareExpiryInput.min = minVal;
  }
}

let cachedAllShares = [];

function triggerReveal(el) {
  if (!el) return;
  el.classList.remove("reveal");
  void el.offsetWidth;
  el.classList.add("reveal");
}

function showToast(message, isError = false) {
  toastEl.textContent = message;
  toastEl.classList.toggle("error", isError);
  toastEl.classList.remove("hidden");
  triggerReveal(toastEl);
}

function hideToast() {
  toastEl.classList.add("hidden");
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
  const res = await fetch(url, {
    credentials: "same-origin",
    ...options,
  });
  let data = null;
  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    data = await res.json();
  } else {
    data = await res.text();
  }
  if (!res.ok) {
    const detail = data && data.detail ? data.detail : `Request failed (${res.status})`;
    throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  return data;
}

async function switchView(view) {
  activeView = view;
  navFilesBtn.classList.toggle("active", view === "files");
  navLinksBtn.classList.toggle("active", view === "links");
  navAnalyticsBtn.classList.toggle("active", view === "analytics");

  dashboardSection.classList.toggle("hidden", view !== "files");
  linksSection.classList.toggle("hidden", view !== "links");
  analyticsSection.classList.toggle("hidden", view !== "analytics");

  const activeSection =
    view === "analytics" ? analyticsSection : view === "links" ? linksSection : dashboardSection;
  triggerReveal(activeSection);

  if (view === "analytics") {
    await loadAnalytics();
  } else if (view === "links") {
    await loadAllShares();
  } else {
    await loadFiles();
  }
}

navLinksBtn.addEventListener("click", () => switchView("links"));
refreshAllLinksBtn.addEventListener("click", loadAllShares);
linksStatusFilter.addEventListener("change", renderAllShares);
closeEditShareBtn.addEventListener("click", () => editShareCard.classList.add("hidden"));
editShareUnlimitedEl.addEventListener("change", () => {
  editShareMaxDownloadsEl.disabled = editShareUnlimitedEl.checked;
});

navFilesBtn.addEventListener("click", () => switchView("files"));
navAnalyticsBtn.addEventListener("click", () => switchView("analytics"));
refreshAnalyticsBtn.addEventListener("click", loadAnalytics);

function setAuthMode(mode) {
  authMode = mode;
  tabLogin.classList.toggle("active", mode === "login");
  tabRegister.classList.toggle("active", mode === "register");
  authSubmit.textContent = mode === "login" ? "Log in" : "Create account";
}

tabLogin.addEventListener("click", () => setAuthMode("login"));
tabRegister.addEventListener("click", () => setAuthMode("register"));

authForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideToast();
  const email = document.getElementById("auth-email").value.trim();
  const password = document.getElementById("auth-password").value;
  const endpoint = authMode === "login" ? "/auth/login" : "/auth/register";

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
    showToast(err.message, true);
  }
});

logoutBtn.addEventListener("click", async () => {
  await apiFetch("/auth/logout", { method: "POST" });
  selectedFile = null;
  shareBuilderCard.classList.add("hidden");
  showToast("Logged out.");
  await checkSessionAndLoad();
});

uploadForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideToast();
  const f = fileInput.files[0];
  if (!f) {
    showToast("Choose a file first.", true);
    return;
  }

  const formData = new FormData();
  formData.append("file", f);

  try {
    const created = await apiFetch("/api/files", {
      method: "POST",
      body: formData,
    });
    fileInput.value = "";
    showToast(`Uploaded ${created.original_name} to private S3.`);
    await loadFiles();
  } catch (err) {
    showToast(err.message, true);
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
  if (mode === "datetime") {
    syncDatetimeMinConstraints();
  }
});

unlimitedDownloadsEl.addEventListener("change", () => {
  maxDownloadsEl.disabled = unlimitedDownloadsEl.checked;
});

async function copyTextReliable(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      // Fall back to execCommand below
    }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch (_) {
    copied = false;
  }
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
    showToast("Selected link — press Ctrl+C / Cmd+C to copy.", true);
  }
});

async function loadFiles() {
  filesListEl.innerHTML = `<p class="muted">Loading files...</p>`;
  try {
    const files = await apiFetch("/api/files");
    if (!files.length) {
      filesListEl.innerHTML = `<p class="muted">No files uploaded yet.</p>`;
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
          <button type="button" class="btn btn-secondary btn-sm" data-share-id="${f.id}" data-share-name="${escapeHtml(f.original_name)}">Share</button>
          <button type="button" class="btn btn-danger btn-sm" data-delete-id="${f.id}">Delete</button>
        </div>
      </div>
    `
      )
      .join("");

    filesListEl.querySelectorAll("[data-share-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openShareBuilder(btn.dataset.shareId, btn.dataset.shareName);
      });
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
          showToast(err.message, true);
        }
      });
    });
  } catch (err) {
    filesListEl.innerHTML = `<p class="muted">Could not load files.</p>`;
    showToast(err.message, true);
  }
}

async function openShareBuilder(fileId, fileName) {
  selectedFile = { id: fileId, name: fileName };
  selectedFileLabel.textContent = `File: ${fileName}`;
  newShareResult.classList.add("hidden");
  shareBuilderCard.classList.remove("hidden");
  triggerReveal(shareBuilderCard);
  await loadSharesForSelectedFile();
}

async function loadSharesForSelectedFile() {
  if (!selectedFile) return;
  sharesListEl.innerHTML = `<p class="muted">Loading links...</p>`;
  try {
    const shares = await apiFetch(`/api/files/${selectedFile.id}/shares`);
    if (!shares.length) {
      sharesListEl.innerHTML = `<p class="muted">No share links created for this file yet.</p>`;
      return;
    }

    const now = Date.now();
    sharesListEl.innerHTML = shares
      .map((s) => {
        const expMs = new Date(s.expires_at).getTime();
        const isRevoked = Boolean(s.revoked_at);
        const isExpired = expMs <= now;
        const capText = s.max_downloads == null ? "Unlimited" : `${s.downloads_count} / ${s.max_downloads}`;
        const isExhausted = s.max_downloads != null && s.downloads_count >= s.max_downloads;

        let badge = `<span class="badge badge-ok">Active</span>`;
        if (isRevoked) badge = `<span class="badge badge-bad">Revoked</span>`;
        else if (isExpired) badge = `<span class="badge badge-bad">Expired</span>`;
        else if (isExhausted) badge = `<span class="badge badge-bad">Limit Reached</span>`;

        return `
        <div class="share-item">
          <div>
            ${badge}
            ${s.password_protected ? `<span class="badge">Password</span>` : ""}
            ${s.custom_filename ? `<span class="badge">${escapeHtml(s.custom_filename)}</span>` : ""}
            <div class="muted">Downloads: ${capText} · Expires: ${new Date(s.expires_at).toLocaleString()}</div>
            ${s.note ? `<div class="muted">Note: ${escapeHtml(s.note)}</div>` : ""}
          </div>
          <div class="actions-group">
            ${
              !isRevoked
                ? `<button type="button" class="btn btn-danger btn-sm" data-revoke-id="${s.id}">Revoke</button>`
                : ""
            }
          </div>
        </div>
      `;
      })
      .join("");

    sharesListEl.querySelectorAll("[data-revoke-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        hideToast();
        try {
          await apiFetch(`/api/shares/${btn.dataset.revokeId}`, { method: "DELETE" });
          showToast("Share link revoked.");
          await loadSharesForSelectedFile();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  } catch (err) {
    sharesListEl.innerHTML = `<p class="muted">Could not load share links.</p>`;
    showToast(err.message, true);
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
    payload.expires_preset = document.getElementById("expiry-preset").value;
  } else if (mode === "minutes") {
    payload.expires_in_minutes = Number(document.getElementById("expiry-minutes").value);
  } else if (mode === "datetime") {
    const dtVal = document.getElementById("expiry-datetime").value;
    if (!dtVal) {
      showToast("Pick an expiration date and time.", true);
      return;
    }
    const chosenMs = new Date(dtVal).getTime();
    if (Number.isNaN(chosenMs) || chosenMs <= Date.now()) {
      showToast("Expiration date and time must be in the future.", true);
      return;
    }
    payload.expires_at = new Date(dtVal).toISOString();
  }

  const pw = document.getElementById("share-password").value;
  if (pw) payload.password = pw;

  const customName = document.getElementById("custom-filename").value.trim();
  if (customName) payload.custom_filename = customName;

  const note = document.getElementById("share-note").value.trim();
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
    document.getElementById("share-password").value = "";
    showToast("Custom share link generated.");
    await loadSharesForSelectedFile();
  } catch (err) {
    showToast(err.message, true);
  }
});

async function loadAnalytics() {
  const tbody = document.getElementById("analytics-events-body");
  tbody.innerHTML = `<tr><td colspan="4" class="muted">Loading activity...</td></tr>`;
  try {
    const params = new URLSearchParams();
    if (analyticsDaysFilter && analyticsDaysFilter.value) {
      params.set("days", analyticsDaysFilter.value);
    }
    if (analyticsStatusFilter && analyticsStatusFilter.value !== "all") {
      params.set("allowed", analyticsStatusFilter.value);
    }
    const qs = params.toString() ? `?${params.toString()}` : "";
    const data = await apiFetch(`/api/analytics${qs}`);

    document.getElementById("stat-total-downloads").textContent = data.summary.total_downloads;
    document.getElementById("stat-active-shares").textContent = data.summary.active_shares;
    document.getElementById("stat-total-shares").textContent = data.summary.total_shares;
    document.getElementById("stat-blocked-attempts").textContent = data.summary.blocked_attempts;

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
          </tr>
        `;
      })
      .join("");
  } catch (err) {
    latestAnalyticsEvents = [];
    renderTrendChart([]);
    tbody.innerHTML = `<tr><td colspan="4" class="muted">Could not load analytics.</td></tr>`;
    showToast(err.message, true);
  }
}
async function checkSessionAndLoad() {
  try {
    const me = await apiFetch("/auth/me");
    if (me.authenticated && me.user) {
      authSection.classList.add("hidden");
      mainNav.classList.remove("hidden");
      userBar.classList.remove("hidden");
      currentUserEmailEl.textContent = me.user.email;
      await switchView(activeView);
    } else {
      authSection.classList.remove("hidden");
      triggerReveal(authSection);
      dashboardSection.classList.add("hidden");
      analyticsSection.classList.add("hidden");
      mainNav.classList.add("hidden");
      userBar.classList.add("hidden");
    }
  } catch (err) {
    showToast(err.message, true);
  }
}

checkSessionAndLoad();
function getShareStatusKey(s, nowMs = Date.now()) {
  if (s.revoked_at) return "revoked";
  if (new Date(s.expires_at).getTime() <= nowMs) return "expired";
  if (s.max_downloads != null && s.downloads_count >= s.max_downloads) return "exhausted";
  return "active";
}

async function loadAllShares() {
  allLinksListEl.innerHTML = `<p class="muted">Loading share links...</p>`;
  try {
    cachedAllShares = await apiFetch("/api/shares");
    renderAllShares();
  } catch (err) {
    allLinksListEl.innerHTML = `<p class="muted">Could not load share links.</p>`;
    showToast(err.message, true);
  }
}

function renderAllShares() {
  const filter = linksStatusFilter.value;
  const nowMs = Date.now();
  const filtered = cachedAllShares.filter((s) =>
    filter === "all" ? true : getShareStatusKey(s, nowMs) === filter
  );

  if (!filtered.length) {
    allLinksListEl.innerHTML = `<p class="muted">No share links match this filter.</p>`;
    return;
  }

  allLinksListEl.innerHTML = filtered
    .map((s) => {
      const statusKey = getShareStatusKey(s, nowMs);
      const badgeMap = {
        active: `<span class="badge badge-ok">Active</span>`,
        revoked: `<span class="badge badge-bad">Revoked</span>`,
        expired: `<span class="badge badge-bad">Expired</span>`,
        exhausted: `<span class="badge badge-bad">Limit Reached</span>`,
      };
      const capText = s.max_downloads == null ? "Unlimited" : `${s.downloads_count} / ${s.max_downloads}`;
      const toggleRevokeBtn = s.revoked_at
        ? `<button type="button" class="btn btn-secondary btn-sm" data-reopen-id="${s.id}">Re-enable</button>`
        : `<button type="button" class="btn btn-danger btn-sm" data-revoke-all-id="${s.id}">Revoke</button>`;

      return `
        <div class="share-item">
          <div>
            <strong>${escapeHtml(s.filename)}</strong>
            ${badgeMap[statusKey]}
            ${s.password_protected ? `<span class="badge">Password</span>` : ""}
            ${s.custom_filename ? `<span class="badge">${escapeHtml(s.custom_filename)}</span>` : ""}
            <div class="muted">Downloads: ${capText} · Expires: ${new Date(s.expires_at).toLocaleString()}</div>
            ${s.note ? `<div class="muted">Note: ${escapeHtml(s.note)}</div>` : ""}
          </div>
          <div class="actions-group">
            <button type="button" class="btn btn-secondary btn-sm" data-edit-share-id="${s.id}">Edit</button>
            ${toggleRevokeBtn}
          </div>
        </div>
      `;
    })
    .join("");

  allLinksListEl.querySelectorAll("[data-edit-share-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = cachedAllShares.find((item) => item.id === btn.dataset.editShareId);
      if (target) openEditShare(target);
    });
  });

  allLinksListEl.querySelectorAll("[data-revoke-all-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      hideToast();
      try {
        await apiFetch(`/api/shares/${btn.dataset.revokeAllId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revoked: true }),
        });
        showToast("Share link revoked.");
        await loadAllShares();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });

  allLinksListEl.querySelectorAll("[data-reopen-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      hideToast();
      try {
        await apiFetch(`/api/shares/${btn.dataset.reopenId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revoked: false }),
        });
        showToast("Share link re-enabled.");
        await loadAllShares();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });
}

function openEditShare(share) {
  syncDatetimeMinConstraints();
  editShareIdInput.value = share.id;
  editShareSubtitle.textContent = `File: ${share.filename}`;
  document.getElementById("edit-share-expiry").value = "";
  editShareUnlimitedEl.checked = share.max_downloads == null;
  editShareMaxDownloadsEl.disabled = share.max_downloads == null;
  editShareMaxDownloadsEl.value = share.max_downloads ?? 3;
  document.getElementById("edit-share-clear-pw").checked = false;
  document.getElementById("edit-share-password").value = "";
  document.getElementById("edit-share-custom-filename").value = share.custom_filename ?? "";
  document.getElementById("edit-share-note").value = share.note ?? "";
  editShareCard.classList.remove("hidden");
  triggerReveal(editShareCard);
}

editShareForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideToast();
  const id = editShareIdInput.value;
  if (!id) return;

  const body = {
    unlimited_downloads: editShareUnlimitedEl.checked,
    clear_password: document.getElementById("edit-share-clear-pw").checked,
    custom_filename: document.getElementById("edit-share-custom-filename").value.trim(),
    note: document.getElementById("edit-share-note").value.trim(),
  };

  if (!editShareUnlimitedEl.checked) {
    body.max_downloads = Number(editShareMaxDownloadsEl.value || 1);
  }

  const dtVal = document.getElementById("edit-share-expiry").value;
  if (dtVal) {
    const chosenMs = new Date(dtVal).getTime();
    if (Number.isNaN(chosenMs) || chosenMs <= Date.now()) {
      showToast("Expiration date and time must be in the future.", true);
      return;
    }
    body.expires_at = new Date(dtVal).toISOString();
  }

  const newPw = document.getElementById("edit-share-password").value;
  if (newPw) {
    body.password = newPw;
  }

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
    showToast(err.message, true);
  }
});
const analyticsDaysFilter = document.getElementById("analytics-days-filter");
const analyticsStatusFilter = document.getElementById("analytics-status-filter");
const exportAnalyticsCsvBtn = document.getElementById("export-analytics-csv-btn");
const analyticsChartWrap = document.getElementById("analytics-chart-wrap");

let latestAnalyticsEvents = [];

analyticsDaysFilter.addEventListener("change", loadAnalytics);
analyticsStatusFilter.addEventListener("change", loadAnalytics);

exportAnalyticsCsvBtn.addEventListener("click", () => {
  if (!latestAnalyticsEvents.length) {
    showToast("No analytics rows to export.", true);
    return;
  }
  const headers = ["timestamp", "file", "custom_filename", "allowed", "reason", "client_label", "client_ip", "user_agent"];
  const lines = [
    headers.join(","),
    ...latestAnalyticsEvents.map((ev) =>
      [
        ev.created_at,
        ev.filename,
        ev.custom_filename || "",
        ev.allowed ? "true" : "false",
        ev.reason,
        ev.client_label,
        ev.client_ip || "",
        ev.user_agent || "",
      ]
        .map((val) => `"${String(val).replaceAll('"', '""')}"`)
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
});

function renderTrendChart(series) {
  if (!series || !series.length) {
    analyticsChartWrap.innerHTML = `<p class="muted">No activity in this window.</p>`;
    return;
  }
  const maxVal = Math.max(
    1,
    ...series.map((pt) => Math.max(pt.allowed_count, pt.blocked_count))
  );
  const width = 680;
  const height = 130;
  const padX = 12;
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
          <rect x="${x + 2}" y="${height - 18 - allowedH}" width="${halfW}" height="${allowedH}" rx="2" fill="#2c4c7e" opacity="0.85" />
          <rect x="${x + 4 + halfW}" y="${height - 18 - blockedH}" width="${halfW}" height="${blockedH}" rx="2" fill="#c94a63" opacity="0.82" />
          <text x="${x + colW / 2}" y="${height - 3}" text-anchor="middle" font-size="9" fill="#5f697a">${pt.date.slice(5)}</text>
        </g>
      `;
    })
    .join("");

  analyticsChartWrap.innerHTML = `
    <div class="chart-legend">
      <span>● Allowed downloads</span>
      <span>● Blocked attempts</span>
    </div>
    <svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" role="img" aria-label="Daily downloads and blocked attempts">
      ${bars}
    </svg>
  `;
}