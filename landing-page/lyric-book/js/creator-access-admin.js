(function () {
  const dashboardContent = document.getElementById("dashboardContent");
  const adminStatus = document.getElementById("adminStatus");
  const campaignForm = document.getElementById("campaignForm");
  const campaignResult = document.getElementById("campaignResult");
  const createCampaignButton = document.getElementById("createCampaignBtn");
  const campaignPdf = document.getElementById("campaignPdf");
  const campaignProgress = document.getElementById("campaignProgress");
  const campaignProgressLabel = document.getElementById("campaignProgressLabel");
  const campaignProgressTrack = document.getElementById("campaignProgressTrack");
  const campaignProgressBar = document.getElementById("campaignProgressBar");
  const campaignProgressMeta = document.getElementById("campaignProgressMeta");
  const singleInviteForm = document.getElementById("singleInviteForm");
  const singleInviteEmail = document.getElementById("singleInviteEmail");
  const singleInvitePdf = document.getElementById("singleInvitePdf");
  const sendSingleInviteButton = document.getElementById("sendSingleInviteBtn");
  const singleInviteResult = document.getElementById("singleInviteResult");
  const refreshActivityButton = document.getElementById("refreshActivityBtn");
  const lastUpdated = document.getElementById("lastUpdated");
  const activitySummary = document.getElementById("activitySummary");
  const activityFunnel = document.getElementById("activityFunnel");
  const activityHealth = document.getElementById("activityHealth");
  const activityRows = document.getElementById("activityRows");
  const activityEmpty = document.getElementById("activityEmpty");
  const activityLimit = document.getElementById("activityLimit");
  const activityStatus = document.getElementById("activityStatus");
  const activitySearch = document.getElementById("activitySearch");
  const activityFilter = document.getElementById("activityFilter");
  const dashboardNavLinks = document.querySelectorAll(".dashboard-nav-link");

  const eventLabels = {
    "email.sent": "Sent",
    "email.delivered": "Delivered",
    "email.delivery_delayed": "Delayed",
    "email.bounced": "Bounced",
    "email.complained": "Spam complaint",
    "email.failed": "Failed",
    "email.suppressed": "Suppressed",
    "email.opened": "Opened",
    "email.clicked": "Clicked"
  };
  const metrics = [
    { key: "issued", label: "Invitations issued", note: "Across all campaigns", icon: "✉", tone: "orange" },
    { key: "sent", label: "Sent via Resend", note: "Accepted by email provider", icon: "↗", tone: "blue" },
    { key: "delivered", label: "Delivered", note: "Confirmed by Resend", icon: "✓", tone: "green" },
    { key: "redeemed", label: "New signups", note: "Invitation redeemed", icon: "✦", tone: "violet" }
  ];
  const funnelStages = [
    { key: "sent", label: "Sent" },
    { key: "delivered", label: "Delivered" },
    { key: "opened", label: "Opened" },
    { key: "clicked", label: "Clicked" },
    { key: "redeemed", label: "Redeemed" }
  ];
  const attentionItems = [
    { key: "delayed", label: "Delivery delayed", tone: "warn" },
    { key: "failed", label: "Failed to send", tone: "bad" },
    { key: "bounced", label: "Bounced", tone: "bad" },
    { key: "complained", label: "Spam complaints", tone: "bad" },
    { key: "suppressed", label: "Suppressed", tone: "warn" },
    { key: "expired", label: "Expired links", tone: "warn" }
  ];
  const ACTIVE_CAMPAIGN_STORAGE_KEY = "lb_creator_access_active_campaign";
  const CAMPAIGN_POLL_INTERVAL_MS = 1500;
  let latestActivity = null;
  let activeCampaignPollTimer = null;

  window.LB.apiFetch("/api/admin/creator-access/status")
    .then(() => {
      setAdminStatus("is-ok", "Administrator access confirmed");
      dashboardContent.hidden = false;
      loadActivity();
      const pendingCampaignId = getSavedActiveCampaignId();
      if (pendingCampaignId) {
        resumeCampaignPolling(pendingCampaignId);
      }
    })
    .catch((error) => {
      if (error.status === 401) {
        location.replace("login.html");
        return;
      }
      setAdminStatus("is-error", error.message || "Could not verify administrator access.");
    });

  singleInviteForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearResult(singleInviteResult);
    const email = singleInviteEmail.value.trim();
    singleInviteEmail.value = email;
    if (!email || !singleInviteEmail.checkValidity()) {
      showResult(singleInviteResult, "err", "Enter a valid recipient email address.");
      singleInviteEmail.focus();
      return;
    }

    const pdf = singleInvitePdf.files[0];
    if (pdf && !pdf.name.toLowerCase().endsWith(".pdf")) {
      showResult(singleInviteResult, "err", "Choose a PDF file to attach.");
      singleInvitePdf.focus();
      return;
    }
    if (pdf && pdf.size > 5 * 1024 * 1024) {
      showResult(singleInviteResult, "err", "The PDF attachment must be 5 MB or smaller.");
      singleInvitePdf.focus();
      return;
    }

    setButtonLoading(sendSingleInviteButton, true, "Sending invitation…");
    try {
      const formData = new FormData();
      formData.append("email", email);
      if (pdf) formData.append("pdf", pdf);
      const response = await window.LB.apiFetch("/api/admin/creator-access/invites", {
        method: "POST",
        body: formData
      });
      showResult(
        singleInviteResult,
        "ok",
        `Invitation email${pdf ? ` with ${pdf.name}` : ""} sent to ${email}. It expires ${formatDate(response.expiresAt)}.${response.trackingPending ? " Resend activity may take a moment to appear." : ""}`
      );
      singleInviteForm.reset();
      loadActivity();
    } catch (error) {
      showResult(singleInviteResult, "err", error.message || "Could not send the invitation email.");
      const inviteUrl = error.data?.inviteUrl;
      if (inviteUrl && error.data?.inviteCreated) {
        const link = document.createElement("a");
        link.href = inviteUrl;
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = error.data.emailAccepted
          ? "Resend accepted this email; check activity before retrying."
          : "Open the invitation link to copy and send it manually.";
        singleInviteResult.append(document.createElement("br"), link);
      }
      loadActivity();
    } finally {
      setButtonLoading(sendSingleInviteButton, false, "Send invitation →");
    }
  });

  campaignForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearResult(campaignResult);
    const file = document.getElementById("recipientCsv").files[0];
    const pdf = campaignPdf.files[0];
    if (!file) {
      showResult(campaignResult, "err", "Choose a recipient CSV.");
      return;
    }
    if (pdf && !pdf.name.toLowerCase().endsWith(".pdf")) {
      showResult(campaignResult, "err", "Choose a PDF file to attach.");
      campaignPdf.focus();
      return;
    }
    if (pdf && pdf.size > 5 * 1024 * 1024) {
      showResult(campaignResult, "err", "The PDF attachment must be 5 MB or smaller.");
      campaignPdf.focus();
      return;
    }

    stopCampaignPolling();
    setButtonLoading(createCampaignButton, true, "Preparing CSV campaign…");
    showCampaignProgress({
      label: "Preparing CSV campaign…",
      percent: 0,
      meta: "Uploading CSV, filtering existing accounts, and creating invitation links…"
    });

    try {
      const formData = new FormData();
      formData.append("name", document.getElementById("campaignName").value);
      formData.append("csv", await file.text());
      formData.append("sendEmails", "true");
      formData.append("async", "true");
      if (pdf) formData.append("pdf", pdf);
      const campaign = await window.LB.apiFetch("/api/admin/creator-access/campaigns", {
        method: "POST",
        body: formData,
        directApi: true
      });
      if (campaign.accepted && campaign.campaignId) {
        saveActiveCampaignId(campaign.campaignId);
        updateCampaignProgressUi(campaign);
        scheduleCampaignPoll(campaign.campaignId);
        return;
      }
      finishCampaignSuccess(campaign);
    } catch (error) {
      hideCampaignProgress();
      setButtonLoading(createCampaignButton, false, "Send emails and download CSV ↓");
      const details = error.data || {};
      if (details.campaignCreated && Array.isArray(details.invites)) {
        downloadCampaignCsv(details);
        campaignForm.reset();
        document.getElementById("campaignName").value = details.name || "DabzAudio Creator Access";
        loadActivity();
      }
      const message = [
        error.message || "Could not create invitation links.",
        details.skippedExistingCount != null
          ? `Skipped ${details.skippedExistingCount} existing accounts, ${details.skippedAlreadyInvitedCount} already invited, ${details.duplicateCount} duplicates, and ${details.invalidCount} invalid addresses.`
          : ""
      ].filter(Boolean).join(" ");
      showResult(campaignResult, "err", message);
    }
  });

  refreshActivityButton.addEventListener("click", loadActivity);
  activitySearch.addEventListener("input", renderActivityRows);
  activityFilter.addEventListener("change", renderActivityRows);
  window.addEventListener("hashchange", updateActiveNavigation);
  updateActiveNavigation();

  async function loadActivity() {
    activityStatus.className = "inline-result";
    activityStatus.textContent = "Refreshing activity…";
    refreshActivityButton.disabled = true;
    try {
      latestActivity = await window.LB.apiFetch("/api/admin/creator-access/activity");
      renderDashboard(latestActivity);
      lastUpdated.textContent = `Updated ${new Date().toLocaleTimeString()}`;
      activityStatus.textContent = "";
    } catch (error) {
      activityStatus.className = "inline-result err";
      activityStatus.textContent = error.message || "Could not load invitation activity.";
      lastUpdated.textContent = "Activity refresh failed";
    } finally {
      refreshActivityButton.disabled = false;
    }
  }

  function renderDashboard(data) {
    const summary = data.summary || {};
    renderMetrics(summary);
    renderFunnel(summary);
    renderHealth(summary);
    renderActivityRows();
    activityLimit.textContent = `Showing the latest ${data.shownLimit} invitations. Summary totals include all invitations.`;
  }

  function renderMetrics(summary) {
    activitySummary.replaceChildren();
    for (const metric of metrics) {
      const card = document.createElement("article");
      card.className = "metric-card";
      const icon = document.createElement("span");
      icon.className = `metric-icon ${metric.tone}`;
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = metric.icon;
      const copy = document.createElement("div");
      copy.className = "metric-copy";
      const label = document.createElement("span");
      label.className = "metric-label";
      label.textContent = metric.label;
      const value = document.createElement("strong");
      value.className = "metric-value";
      value.textContent = formatCount(summary[metric.key]);
      const note = document.createElement("span");
      note.className = "metric-note";
      note.textContent = metric.note;
      copy.append(label, value, note);
      card.append(icon, copy);
      activitySummary.append(card);
    }
  }

  function renderFunnel(summary) {
    activityFunnel.replaceChildren();
    const total = Number(summary.issued || 0);
    for (const stage of funnelStages) {
      const value = Number(summary[stage.key] || 0);
      const ratio = total ? Math.min(100, Math.round((value / total) * 100)) : 0;
      const row = document.createElement("div");
      row.className = "funnel-stage";
      const label = document.createElement("span");
      label.className = "funnel-label";
      label.textContent = stage.label;
      const track = document.createElement("div");
      track.className = "funnel-track";
      track.setAttribute("role", "progressbar");
      track.setAttribute("aria-label", `${stage.label} invitations`);
      track.setAttribute("aria-valuemin", "0");
      track.setAttribute("aria-valuemax", "100");
      track.setAttribute("aria-valuenow", String(ratio));
      const bar = document.createElement("div");
      bar.className = "funnel-bar";
      bar.style.width = `${ratio}%`;
      track.append(bar);
      const count = document.createElement("span");
      count.className = "funnel-value";
      count.textContent = `${formatCount(value)} · ${ratio}%`;
      row.append(label, track, count);
      activityFunnel.append(row);
    }
  }

  function renderHealth(summary) {
    activityHealth.replaceChildren();
    for (const item of attentionItems) {
      const count = Number(summary[item.key] || 0);
      const row = document.createElement("div");
      row.className = "health-item";
      const label = document.createElement("span");
      label.className = "health-label";
      const dot = document.createElement("span");
      dot.className = `health-dot ${count ? item.tone : "good"}`;
      dot.setAttribute("aria-hidden", "true");
      const text = document.createElement("span");
      text.textContent = item.label;
      label.append(dot, text);
      const value = document.createElement("strong");
      value.className = "health-count";
      value.textContent = formatCount(count);
      row.append(label, value);
      activityHealth.append(row);
    }
  }

  function renderActivityRows() {
    if (!latestActivity) return;
    const allInvites = Array.isArray(latestActivity.invites) ? latestActivity.invites : [];
    const invites = allInvites.filter(matchesActivityFilters);
    activityRows.replaceChildren();
    for (const invite of invites) activityRows.append(renderInviteRow(invite));
    activityEmpty.hidden = invites.length > 0;
    activityLimit.textContent = `Showing ${invites.length} of ${allInvites.length} recent invitations. Summary totals include all invitations.`;
  }

  function matchesActivityFilters(invite) {
    const events = invite.events || [];
    const types = new Set(events.map((event) => event.type));
    const filter = activityFilter.value;
    const hasSent = Boolean(invite.emailSentAt) || [...types].some((type) =>
      ["email.sent", "email.delivered", "email.delivery_delayed", "email.bounced", "email.complained", "email.opened", "email.clicked"].includes(type)
    );
    const expired = !invite.redeemedAt && new Date(invite.expiresAt).getTime() <= Date.now();
    const needsAttention = invite.emailStatus === "failed" ||
      ["email.failed", "email.bounced", "email.complained", "email.suppressed"].some((type) => types.has(type));
    const filterMatches = {
      all: true,
      sent: hasSent,
      delivered: types.has("email.delivered"),
      engaged: types.has("email.opened") || types.has("email.clicked"),
      attention: needsAttention,
      redeemed: Boolean(invite.redeemedAt),
      expired,
      links: !hasSent && events.length === 0
    }[filter];
    if (!filterMatches) return false;

    const query = activitySearch.value.trim().toLowerCase();
    if (!query) return true;
    return `${invite.recipientEmail || ""} ${invite.campaignName || ""}`.toLowerCase().includes(query);
  }

  function renderInviteRow(invite) {
    const row = document.createElement("tr");
    row.append(textCell(invite.recipientEmail || `Invitation ${invite.id}`));
    row.append(textCell(invite.campaignName || "Creator Access"));
    row.append(renderEmailCell(invite));

    const signupCell = document.createElement("td");
    signupCell.append(statePill(
      invite.redeemedAt ? `Redeemed · ${formatDate(invite.redeemedAt)}` : "Not redeemed",
      invite.redeemedAt ? "good" : "neutral"
    ));
    row.append(signupCell);

    const expiryCell = document.createElement("td");
    const isExpired = !invite.redeemedAt && new Date(invite.expiresAt).getTime() <= Date.now();
    expiryCell.append(statePill(
      isExpired ? `Expired · ${formatDate(invite.expiresAt)}` : `Expires ${formatDate(invite.expiresAt)}`,
      isExpired ? "warn" : "neutral"
    ));
    row.append(expiryCell);
    return row;
  }

  function renderEmailCell(invite) {
    const cell = document.createElement("td");
    const eventList = document.createElement("div");
    eventList.className = "activity-events";
    const events = Array.isArray(invite.events) ? invite.events : [];
    if (invite.emailStatus === "failed" && !invite.emailSentAt) {
      eventList.append(statePill("Email attempt failed", "bad"));
    } else if (invite.emailStatus === "unknown") {
      eventList.append(statePill("Past invite · not tracked", "neutral"));
    } else if (invite.emailSentAt) {
      eventList.append(statePill(`Sent · ${formatDate(invite.emailSentAt)}`, "good"));
    } else if (events.length) {
      eventList.append(statePill("Resend activity recorded", "neutral"));
    } else {
      eventList.append(statePill("Link only", "neutral"));
    }

    for (const event of events) {
      if (event.type === "email.sent" && invite.emailSentAt) continue;
      const badge = document.createElement("span");
      badge.className = `event-pill ${eventTone(event.type)}`;
      badge.textContent = eventLabels[event.type] || event.type;
      if (event.occurredAt) {
        const time = document.createElement("time");
        time.dateTime = new Date(event.occurredAt).toISOString();
        time.textContent = formatDate(event.occurredAt);
        badge.append(time);
      }
      eventList.append(badge);
    }
    cell.append(eventList);
    return cell;
  }

  function eventTone(type) {
    if (["email.sent", "email.delivered", "email.opened", "email.clicked"].includes(type)) return "good";
    if (["email.failed", "email.bounced", "email.complained"].includes(type)) return "bad";
    if (["email.delivery_delayed", "email.suppressed"].includes(type)) return "warn";
    return "";
  }

  function statePill(text, tone) {
    const pill = document.createElement("span");
    pill.className = `state-pill ${tone}`;
    pill.textContent = text;
    return pill;
  }

  function textCell(text) {
    const cell = document.createElement("td");
    cell.textContent = text;
    return cell;
  }

  function setAdminStatus(state, message) {
    adminStatus.className = `access-status ${state}`;
    const indicator = document.createElement("span");
    indicator.className = "status-indicator";
    indicator.setAttribute("aria-hidden", "true");
    adminStatus.replaceChildren(indicator, document.createTextNode(message));
  }

  function updateActiveNavigation() {
    const activeHash = location.hash || "#overview";
    for (const link of dashboardNavLinks) {
      link.classList.toggle("active", link.hash === activeHash);
    }
  }

  function setButtonLoading(button, isLoading, text) {
    button.disabled = isLoading;
    button.replaceChildren();
    if (isLoading) {
      const spinner = document.createElement("span");
      spinner.className = "button-spinner";
      spinner.setAttribute("aria-hidden", "true");
      button.append(spinner);
    }
    button.append(document.createTextNode(text));
  }

  function showCampaignProgress({ label, percent, meta }) {
    const safePercent = Math.max(0, Math.min(100, Math.round(percent || 0)));
    campaignProgress.hidden = false;
    campaignProgressLabel.textContent = label;
    campaignProgressTrack.setAttribute("aria-valuenow", String(safePercent));
    campaignProgressBar.style.width = `${safePercent}%`;
    campaignProgressMeta.textContent = meta;
  }

  function hideCampaignProgress() {
    campaignProgress.hidden = true;
  }

  function saveActiveCampaignId(campaignId) {
    try {
      sessionStorage.setItem(ACTIVE_CAMPAIGN_STORAGE_KEY, String(campaignId));
    } catch {}
  }

  function getSavedActiveCampaignId() {
    try {
      return sessionStorage.getItem(ACTIVE_CAMPAIGN_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  }

  function clearSavedActiveCampaignId() {
    try {
      sessionStorage.removeItem(ACTIVE_CAMPAIGN_STORAGE_KEY);
    } catch {}
  }

  function stopCampaignPolling() {
    if (activeCampaignPollTimer) {
      clearTimeout(activeCampaignPollTimer);
      activeCampaignPollTimer = null;
    }
  }

  function updateCampaignProgressUi(progress) {
    const total = Number(progress.totalCount || progress.issuedCount || 0);
    const processed = Number(progress.processedCount || 0);
    const sent = Number(progress.sentCount || 0);
    const failed = Number(progress.failedCount || 0);
    const remaining = Math.max(0, total - processed);
    const percent = total ? Math.round((processed / total) * 100) : 0;
    setButtonLoading(
      createCampaignButton,
      true,
      `Sending ${formatCount(processed)} / ${formatCount(total)}…`
    );
    showCampaignProgress({
      label: `Sending ${formatCount(processed)} of ${formatCount(total)} emails (${percent}%)`,
      percent,
      meta: `${formatCount(sent)} sent · ${formatCount(failed)} failed · ${formatCount(remaining)} remaining. Keep this tab open or check back — your CSV downloads automatically when finished.`
    });
  }

  function resumeCampaignPolling(campaignId) {
    clearResult(campaignResult);
    setButtonLoading(createCampaignButton, true, "Resuming campaign status…");
    showCampaignProgress({
      label: "Checking ongoing campaign…",
      percent: 0,
      meta: "Reconnecting to your active Resend campaign…"
    });
    pollCampaignProgress(campaignId, 0);
  }

  function scheduleCampaignPoll(campaignId, consecutiveErrors = 0) {
    stopCampaignPolling();
    activeCampaignPollTimer = setTimeout(() => {
      pollCampaignProgress(campaignId, consecutiveErrors);
    }, CAMPAIGN_POLL_INTERVAL_MS);
  }

  async function pollCampaignProgress(campaignId, consecutiveErrors) {
    try {
      const progress = await window.LB.apiFetch(
        `/api/admin/creator-access/campaigns/${encodeURIComponent(campaignId)}/progress`,
        { directApi: true }
      );
      if (progress.status === "sending") {
        updateCampaignProgressUi(progress);
        scheduleCampaignPoll(campaignId, 0);
        return;
      }
      clearSavedActiveCampaignId();
      if (progress.status === "failed") {
        hideCampaignProgress();
        setButtonLoading(createCampaignButton, false, "Send emails and download CSV ↓");
        if (Array.isArray(progress.invites)) downloadCampaignCsv(progress);
        showResult(campaignResult, "err", progress.error || "Campaign sending stopped unexpectedly.");
        loadActivity();
        return;
      }
      finishCampaignSuccess(progress);
    } catch (error) {
      if (error.status === 404 || consecutiveErrors >= 5) {
        clearSavedActiveCampaignId();
        hideCampaignProgress();
        setButtonLoading(createCampaignButton, false, "Send emails and download CSV ↓");
        showResult(
          campaignResult,
          "err",
          error.message || "Lost connection while checking campaign progress. Check the activity table below."
        );
        loadActivity();
        return;
      }
      scheduleCampaignPoll(campaignId, consecutiveErrors + 1);
    }
  }

  function finishCampaignSuccess(campaign) {
    clearSavedActiveCampaignId();
    hideCampaignProgress();
    setButtonLoading(createCampaignButton, false, "Send emails and download CSV ↓");
    const hasLinks = Array.isArray(campaign.invites);
    if (hasLinks) downloadCampaignCsv(campaign);

    const skippedParts = campaign.skippedExistingCount != null
      ? ` Skipped ${formatCount(campaign.skippedExistingCount)} existing accounts, ${formatCount(campaign.skippedAlreadyInvitedCount)} already invited, ${formatCount(campaign.duplicateCount)} duplicates, and ${formatCount(campaign.invalidCount)} invalid addresses.`
      : "";
    const statusText = campaign.status === "interrupted"
      ? `Campaign was interrupted before finishing (${formatCount(campaign.sentCount)} sent, ${formatCount(campaign.failedCount)} failed, ${formatCount(campaign.pendingCount)} pending).`
      : `Sent ${formatCount(campaign.sentCount)} invitation emails via Resend; ${formatCount(campaign.failedCount)} failed. Created ${formatCount(campaign.issuedCount)} invitation links.${skippedParts}`;
    const csvNote = hasLinks
      ? " The CSV with links and email status has been downloaded."
      : " Delivery statuses are saved in the activity table below.";

    showResult(campaignResult, campaign.status === "interrupted" ? "err" : "ok", statusText + csvNote);
    campaignForm.reset();
    document.getElementById("campaignName").value = campaign.name || "DabzAudio Creator Access";
    loadActivity();
  }

  function showResult(element, state, message) {
    element.className = `inline-result ${state}`;
    element.textContent = message;
  }

  function clearResult(element) {
    element.className = "inline-result";
    element.textContent = "";
  }

  function formatCount(value) {
    return Number(value || 0).toLocaleString();
  }

  function formatDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? "Unknown date"
      : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  }

  function csvCell(value) {
    return '"' + String(value ?? "").replaceAll('"', '""') + '"';
  }

  function downloadCampaignCsv(campaign) {
    const rows = [
      ["email", "creator_access_link", "link_expires_at", "email_status"],
      ...campaign.invites.map((invite) => [invite.email, invite.url, campaign.expiresAt, invite.emailStatus])
    ];
    const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `creator-access-${campaign.campaignId}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
})();
