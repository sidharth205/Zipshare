const shareCard = document.getElementById("share-card");
const token = window.location.pathname.split("/s/")[1]?.split("/")[0] || "";

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}

function formatBytes(bytes) {
  if (bytes == null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function renderUnavailable(reason) {
  const messages = {
    not_found: "This share link does not exist or the file has been removed.",
    revoked: "This share link was revoked by the owner.",
    expired: "This share link has expired.",
    limit_reached: "This share link has reached its maximum download limit.",
  };
  shareCard.innerHTML = `
    <h2>Link Unavailable</h2>
    <p class="muted">${escapeHtml(messages[reason] || "This share link cannot be used.")}</p>
  `;
}

async function initSharePage() {
  if (!token) {
    renderUnavailable("not_found");
    return;
  }

  const res = await fetch(`/api/shares/${encodeURIComponent(token)}`);
  const info = await res.json();

  if (!info.valid) {
    renderUnavailable(info.reason);
    return;
  }

  const remainingText =
    info.remaining_downloads == null
      ? "Unlimited before expiry"
      : `${info.remaining_downloads} remaining`;

  shareCard.innerHTML = `
    <div class="stack">
      <div>
        <h2>${escapeHtml(info.filename)}</h2>
        <p class="muted">${formatBytes(info.size_bytes)} · Expires ${new Date(info.expires_at).toLocaleString()} · ${escapeHtml(remainingText)}</p>
      </div>
      ${info.note ? `<p>${escapeHtml(info.note)}</p>` : ""}
      ${
        info.password_required
          ? `<label class="field">
               <span>Share Password</span>
               <input id="recipient-password" type="password" placeholder="Enter password" />
             </label>`
          : ""
      }
      <button id="download-btn" type="button" class="btn btn-primary">Download File</button>
      <p id="download-status" class="muted"></p>
    </div>
  `;

  const downloadBtn = document.getElementById("download-btn");
  const statusEl = document.getElementById("download-status");

  downloadBtn.addEventListener("click", async () => {
    downloadBtn.disabled = true;
    statusEl.textContent = "Verifying link and preparing download...";
    const pwInput = document.getElementById("recipient-password");
    const bodyPayload = pwInput ? { password: pwInput.value } : {};

    try {
      const dlRes = await fetch(`/api/shares/${encodeURIComponent(token)}/download`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload),
      });
      const dlData = await dlRes.json();
      if (!dlRes.ok) {
        statusEl.textContent = dlData.detail || "Download rejected.";
        downloadBtn.disabled = false;
        return;
      }

      statusEl.textContent = `Starting download (${dlData.filename})... URL valid for ${dlData.expires_in_seconds}s.`;
      window.location.href = dlData.download_url;
    } catch (err) {
      statusEl.textContent = "Could not complete download request.";
      downloadBtn.disabled = false;
    }
  });
}

initSharePage();