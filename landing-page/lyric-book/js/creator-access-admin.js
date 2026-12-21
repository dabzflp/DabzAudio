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
  const marketingForm = document.getElementById("marketingForm");
  const marketingResult = document.getElementById("marketingResult");
  const marketingKind = document.getElementById("marketingKind");
  const marketingSubjectField = document.getElementById("marketingSubjectField");
  const sendMarketingOneButton = document.getElementById("sendMarketingOneBtn");
  const sendMarketingCsvButton = document.getElementById("sendMarketingCsvBtn");
  const marketingProgress = document.getElementById("marketingProgress");
  const marketingProgressLabel = document.getElementById("marketingProgressLabel");
  const marketingProgressTrack = document.getElementById("marketingProgressTrack");
  const marketingProgressBar = document.getElementById("marketingProgressBar");
  const marketingProgressMeta = document.getElementById("marketingProgressMeta");
  const updateSummary = document.getElementById("updateSummary");
  const updateFunnel = document.getElementById("updateFunnel");
  const updateHealth = document.getElementById("updateHealth");
  const updateRows = document.getElementById("updateRows");
  const updateEmpty = document.getElementById("updateEmpty");
  const updateLimit = document.getElementById("updateLimit");
  const updateStatus = document.getElementById("updateStatus");
  const updateSearch = document.getElementById("updateSearch");
  const updateFilter = document.getElementById("updateFilter");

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
  const MARKETING_CAMPAIGN_STORAGE_KEY = "lb_marketing_active_campaign";
  const CAMPAIGN_POLL_INTERVAL_MS = 1500;
  const updateMetrics = [
    { key: "recipients", label: "Updates queued", note: "Creator updates only", icon: "✦", tone: "orange" },
    { key: "sent", label: "Sent via Resend", note: "Accepted by email provider", icon: "↗", tone: "blue" },
    { key: "delivered", label: "Delivered", note: "Confirmed by Resend", icon: "✓", tone: "green" },
    { key: "opened", label: "Opened", note: "Update opens only", icon: "◉", tone: "violet" }
  ];
  const updateFunnelStages = [
    { key: "sent", label: "Sent" },
    { key: "delivered", label: "Delivered" },
    { key: "opened", label: "Opened" },
    { key: "clicked", label: "Clicked" }
  ];
  const updateAttentionItems = [
    { key: "delayed", label: "Delivery delayed", tone: "warn" },
    { key: "failed", label: "Failed to send", tone: "bad" },
    { key: "bounced", label: "Bounced", tone: "bad" },
    { key: "complained", label: "Spam complaints", tone: "bad" },
    { key: "suppressed", label: "Suppressed", tone: "warn" }
  ];
  const updateKindLabels = {
    artist_of_week: "Artist of the week",
    new_release: "New release on the way",
    custom: "Custom note"
  };
  let latestActivity = null;
  let latestMarketing = null;
  let analyticsRange = "30d";
  let marketingPreviewUrl = "";
  let activeCampaignPollTimer = null;
  let activeMarketingPollTimer = null;

  window.LB.apiFetch("/api/admin/creator-access/status")
    .then(() => {
      setAdminStatus("is-ok", "Administrator access confirmed");
      dashboardContent.hidden = false;
      loadActivity();
      loadMarketingSummary();
      loadAnalytics();
      const pendingCampaignId = getSavedActiveCampaignId();
      if (pendingCampaignId) {
        resumeCampaignPolling(pendingCampaignId);
      }
      const pendingMarketingId = getSavedMarketingCampaignId();
      if (pendingMarketingId) {
        resumeMarketingPolling(pendingMarketingId);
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

  refreshActivityButton.addEventListener("click", () => {
    loadActivity();
    loadMarketingSummary();
    loadAnalytics();
  });
  document.querySelectorAll(".analytics-range-btn").forEach((button) => {
    button.addEventListener("click", () => {
      analyticsRange = button.dataset.range || "30d";
      document.querySelectorAll(".analytics-range-btn").forEach((item) => {
        item.classList.toggle("is-active", item === button);
      });
      loadAnalytics();
    });
  });
  activitySearch.addEventListener("input", renderActivityRows);
  activityFilter.addEventListener("change", renderActivityRows);
  marketingKind.addEventListener("change", syncMarketingComposer);
  marketingForm.addEventListener("input", updateMarketingPreview);
  document.getElementById("marketingImage").addEventListener("change", updateMarketingPreview);
  marketingForm.addEventListener("submit", submitMarketingForm);
  document.getElementById("hubUnlockBtn").addEventListener("click", unlockHubPublisher);
  document.getElementById("hubUploadBtn").addEventListener("click", uploadHubImage);
  document.getElementById("hubPublishBtn").addEventListener("click", publishHubArticle);
  updateSearch.addEventListener("input", renderUpdateRows);
  updateFilter.addEventListener("change", renderUpdateRows);
  syncMarketingComposer();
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

  function renderEmailCell(invite, emptyLabel = "Link only") {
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
      eventList.append(statePill(emptyLabel, "neutral"));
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

  function syncMarketingComposer() {
    marketingSubjectField.hidden = marketingKind.value !== "custom";
    updateMarketingPreview();
  }

  function marketingFields() {
    return {
      kind: marketingKind.value,
      name: document.getElementById("marketingName").value.trim(),
      artistName: document.getElementById("marketingArtist").value.trim(),
      featureTitle: document.getElementById("marketingTitle").value.trim(),
      body: document.getElementById("marketingBody").value.trim(),
      subject: document.getElementById("marketingSubject").value.trim(),
      ctaUrl: document.getElementById("marketingCtaUrl").value.trim(),
      ctaLabel: document.getElementById("marketingCtaLabel").value.trim()
    };
  }

  function updateMarketingPreview() {
    const fields = marketingFields();
    const subject = document.getElementById("marketingPreviewSubject");
    const body = document.getElementById("marketingPreviewBody");
    let headline = "Artist of the week";
    let line = fields.subject || "A note from DabzAudio";
    if (fields.kind === "artist_of_week") {
      headline = "Artist of the week";
      line = fields.artistName ? `Artist of the week: ${fields.artistName}` : "Artist of the week";
    } else if (fields.kind === "new_release") {
      headline = "New release on the way";
      line = fields.featureTitle ? `New release on the way: ${fields.featureTitle}` : "New release on the way";
    } else if (fields.subject) {
      headline = fields.subject;
      line = fields.subject;
    }
    subject.textContent = line;
    const who = [fields.artistName, fields.featureTitle].filter(Boolean).join(" · ");
    const button = fields.ctaUrl && fields.ctaLabel ? `\n\n${fields.ctaLabel}` : "";
    body.textContent = [headline, who, fields.body].filter(Boolean).join("\n") + button
      + "\n\nUnsubscribe";
    showMarketingPreviewImage(document.getElementById("marketingImage").files[0]);
  }

  function showMarketingPreviewImage(file) {
    const image = document.getElementById("marketingPreviewImage");
    if (marketingPreviewUrl) {
      URL.revokeObjectURL(marketingPreviewUrl);
      marketingPreviewUrl = "";
    }
    if (!file) {
      image.hidden = true;
      image.removeAttribute("src");
      return;
    }
    marketingPreviewUrl = URL.createObjectURL(file);
    image.src = marketingPreviewUrl;
    image.alt = file.name || "Update image";
    image.hidden = false;
  }

  function validateMarketingFields(fields, pdf, image) {
    if (!fields.body) return "Enter the update message.";
    if (fields.kind !== "custom" && !fields.artistName) return "Enter the artist name.";
    if (fields.kind === "artist_of_week" && !fields.featureTitle) return "Enter what this artist is being featured for.";
    if (fields.kind === "new_release" && !fields.featureTitle) return "Enter the release title.";
    if (fields.kind === "custom" && !fields.subject) return "Enter a subject.";
    if (fields.ctaUrl && !/^https:\/\//i.test(fields.ctaUrl)) return "The button link must be an https URL.";
    if (fields.ctaUrl && !fields.ctaLabel) return "Enter a button label.";
    if (pdf && !pdf.name.toLowerCase().endsWith(".pdf")) return "Choose a PDF file to attach.";
    if (pdf && pdf.size > 5 * 1024 * 1024) return "The PDF attachment must be 5 MB or smaller.";
    if (image && !/\.(jpe?g|png|webp|gif|heic|heif)$/i.test(image.name)) return "Choose a JPEG, PNG, WebP, GIF, or HEIC image.";
    if (image && image.size > 6 * 1024 * 1024) return "The image must be 6 MB or smaller.";
    return "";
  }

  function appendMarketingFields(formData, fields, pdf, image) {
    formData.append("kind", fields.kind);
    formData.append("name", fields.name);
    formData.append("artistName", fields.artistName);
    formData.append("featureTitle", fields.featureTitle);
    formData.append("body", fields.body);
    formData.append("subject", fields.subject);
    formData.append("ctaUrl", fields.ctaUrl);
    formData.append("ctaLabel", fields.ctaLabel);
    if (pdf) formData.append("pdf", pdf);
    if (image) formData.append("image", image);
  }

  async function submitMarketingForm(event) {
    event.preventDefault();
    clearResult(marketingResult);
    const csvSubmit = event.submitter === sendMarketingCsvButton;
    const fields = marketingFields();
    const pdf = document.getElementById("marketingPdf").files[0];
    const image = document.getElementById("marketingImage").files[0];
    const validationError = validateMarketingFields(fields, pdf, image);
    if (validationError) {
      showResult(marketingResult, "err", validationError);
      return;
    }

    if (csvSubmit) {
      const file = document.getElementById("marketingCsv").files[0];
      if (!file) {
        showResult(marketingResult, "err", "Choose a recipient CSV.");
        return;
      }
      stopMarketingPolling();
      setButtonLoading(sendMarketingCsvButton, true, "Preparing CSV update…");
      showMarketingProgress({
        label: "Preparing CSV update…",
        percent: 0,
        meta: "Uploading recipients and sending through Resend…"
      });
      try {
        const formData = new FormData();
        appendMarketingFields(formData, fields, pdf, image);
        formData.append("csv", await file.text());
        formData.append("async", "true");
        const campaign = await window.LB.apiFetch("/api/admin/creator-access/marketing/campaigns", {
          method: "POST",
          body: formData,
          directApi: true
        });
        if (campaign.accepted && campaign.campaignId) {
          saveMarketingCampaignId(campaign.campaignId);
          updateMarketingProgressUi(campaign);
          scheduleMarketingPoll(campaign.campaignId);
          return;
        }
        finishMarketingSuccess(campaign);
      } catch (error) {
        hideMarketingProgress();
        setButtonLoading(sendMarketingCsvButton, false, "Send CSV update ↓");
        const details = error.data || {};
        if (details.updateCreated) document.getElementById("marketingCsv").value = "";
        if (details.updateCreated && Array.isArray(details.recipients)) downloadMarketingCsv(details);
        showResult(marketingResult, "err", marketingErrorMessage(error));
      }
      return;
    }

    const email = document.getElementById("marketingEmail").value.trim();
    if (!email) {
      showResult(marketingResult, "err", "Enter a recipient email address.");
      return;
    }
    setButtonLoading(sendMarketingOneButton, true, "Sending update…");
    try {
      const formData = new FormData();
      appendMarketingFields(formData, fields, pdf, image);
      formData.append("email", email);
      const response = await window.LB.apiFetch("/api/admin/creator-access/marketing/sends", {
        method: "POST",
        body: formData,
        directApi: true
      });
      showResult(
        marketingResult,
        "ok",
        `Update “${response.subject || "creator update"}” sent to ${email}.${response.trackingPending ? " Resend activity may take a moment to appear." : ""}`
      );
      document.getElementById("marketingEmail").value = "";
      loadMarketingSummary();
    } catch (error) {
      showResult(marketingResult, "err", error.message || "Could not send the update.");
    } finally {
      setButtonLoading(sendMarketingOneButton, false, "Send update →");
    }
  }

  function marketingErrorMessage(error) {
    const details = error.data || {};
    const skipped = details.skippedSuppressedCount != null
      ? ` Skipped ${formatCount(details.skippedSuppressedCount)} opted-out addresses, ${formatCount(details.duplicateCount)} duplicates, and ${formatCount(details.invalidCount)} invalid addresses.`
      : "";
    return `${error.message || "Could not send the update."}${skipped}`;
  }

  async function loadMarketingSummary() {
    updateStatus.className = "inline-result";
    updateStatus.textContent = "Refreshing updates…";
    try {
      latestMarketing = await window.LB.apiFetch("/api/admin/creator-access/marketing/summary");
      renderMarketingDashboard(latestMarketing);
      updateStatus.textContent = "";
    } catch (error) {
      updateStatus.className = "inline-result err";
      updateStatus.textContent = error.message || "Could not load creator update activity.";
    }
  }

  function renderMarketingDashboard(data) {
    const summary = data.summary || {};
    renderCountCards(updateSummary, updateMetrics, summary);
    renderCountFunnel(updateFunnel, updateFunnelStages, summary, Number(summary.recipients || 0), "updates");
    renderCountHealth(updateHealth, updateAttentionItems, summary);
    renderUpdateRows();
    updateLimit.textContent = `Showing the latest ${data.shownLimit} updates. Summary totals include all creator updates.`;
  }

  function renderCountCards(container, definitions, summary) {
    container.replaceChildren();
    for (const metric of definitions) {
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
      container.append(card);
    }
  }

  function renderCountFunnel(container, stages, summary, total, noun) {
    container.replaceChildren();
    for (const stage of stages) {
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
      track.setAttribute("aria-label", `${stage.label} ${noun}`);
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
      container.append(row);
    }
  }

  function renderCountHealth(container, items, summary) {
    container.replaceChildren();
    for (const item of items) {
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
      container.append(row);
    }
  }

  function renderUpdateRows() {
    const query = updateSearch.value.trim().toLowerCase();
    const filter = updateFilter.value;
    const recipients = (latestMarketing?.recipients || []).filter((recipient) => {
      const events = Array.isArray(recipient.events) ? recipient.events : [];
      const eventTypes = new Set(events.map((event) => event.type));
      const matchesFilter = filter === "all"
        || (filter === "sent" && (recipient.emailSentAt || eventTypes.has("email.sent")))
        || (filter === "delivered" && eventTypes.has("email.delivered"))
        || (filter === "engaged" && (eventTypes.has("email.opened") || eventTypes.has("email.clicked")))
        || (filter === "attention" && (
          recipient.emailStatus === "failed"
          || eventTypes.has("email.failed")
          || eventTypes.has("email.bounced")
          || eventTypes.has("email.complained")
          || eventTypes.has("email.suppressed")
          || eventTypes.has("email.delivery_delayed")
        ));
      if (!matchesFilter) return false;
      if (!query) return true;
      return [recipient.recipientEmail, recipient.campaignName, recipient.subject]
        .join(" ")
        .toLowerCase()
        .includes(query);
    });
    updateRows.replaceChildren();
    updateEmpty.hidden = recipients.length > 0;
    for (const recipient of recipients) {
      const row = document.createElement("tr");
      row.append(
        textCell(recipient.recipientEmail || "Unavailable"),
        textCell(updateKindLabels[recipient.kind] || recipient.campaignName || "Update"),
        textCell(recipient.subject || recipient.campaignName || "Update"),
        renderEmailCell(recipient, "Not sent yet")
      );
      updateRows.append(row);
    }
  }

  function showMarketingProgress({ label, percent, meta }) {
    const safePercent = Math.max(0, Math.min(100, Math.round(percent || 0)));
    marketingProgress.hidden = false;
    marketingProgressLabel.textContent = label;
    marketingProgressTrack.setAttribute("aria-valuenow", String(safePercent));
    marketingProgressBar.style.width = `${safePercent}%`;
    marketingProgressMeta.textContent = meta;
  }

  function hideMarketingProgress() {
    marketingProgress.hidden = true;
  }

  function saveMarketingCampaignId(campaignId) {
    try {
      sessionStorage.setItem(MARKETING_CAMPAIGN_STORAGE_KEY, String(campaignId));
    } catch {}
  }

  function getSavedMarketingCampaignId() {
    try {
      return sessionStorage.getItem(MARKETING_CAMPAIGN_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  }

  function clearSavedMarketingCampaignId() {
    try {
      sessionStorage.removeItem(MARKETING_CAMPAIGN_STORAGE_KEY);
    } catch {}
  }

  function stopMarketingPolling() {
    if (activeMarketingPollTimer) {
      clearTimeout(activeMarketingPollTimer);
      activeMarketingPollTimer = null;
    }
  }

  function updateMarketingProgressUi(progress) {
    const total = Number(progress.totalCount || 0);
    const processed = Number(progress.processedCount || 0);
    const sent = Number(progress.sentCount || 0);
    const failed = Number(progress.failedCount || 0);
    const remaining = Math.max(0, total - processed);
    const percent = total ? Math.round((processed / total) * 100) : 0;
    setButtonLoading(sendMarketingCsvButton, true, `Sending ${formatCount(processed)} / ${formatCount(total)}…`);
    showMarketingProgress({
      label: `Sending ${formatCount(processed)} of ${formatCount(total)} updates (${percent}%)`,
      percent,
      meta: `${formatCount(sent)} sent · ${formatCount(failed)} failed · ${formatCount(remaining)} remaining.`
    });
  }

  function resumeMarketingPolling(campaignId) {
    clearResult(marketingResult);
    setButtonLoading(sendMarketingCsvButton, true, "Resuming update status…");
    showMarketingProgress({
      label: "Checking ongoing update…",
      percent: 0,
      meta: "Reconnecting to your active creator update…"
    });
    pollMarketingProgress(campaignId, 0);
  }

  function scheduleMarketingPoll(campaignId, consecutiveErrors = 0) {
    stopMarketingPolling();
    activeMarketingPollTimer = setTimeout(() => {
      pollMarketingProgress(campaignId, consecutiveErrors);
    }, CAMPAIGN_POLL_INTERVAL_MS);
  }

  async function pollMarketingProgress(campaignId, consecutiveErrors) {
    try {
      const progress = await window.LB.apiFetch(
        `/api/admin/creator-access/marketing/campaigns/${encodeURIComponent(campaignId)}/progress`,
        { directApi: true }
      );
      if (progress.status === "sending") {
        updateMarketingProgressUi(progress);
        scheduleMarketingPoll(campaignId, 0);
        return;
      }
      clearSavedMarketingCampaignId();
      if (progress.status === "failed") {
        hideMarketingProgress();
        setButtonLoading(sendMarketingCsvButton, false, "Send CSV update ↓");
        if (Array.isArray(progress.recipients)) downloadMarketingCsv(progress);
        showResult(marketingResult, "err", progress.error || "Update sending stopped unexpectedly.");
        loadMarketingSummary();
        return;
      }
      finishMarketingSuccess(progress);
    } catch (error) {
      if (error.status === 404 || consecutiveErrors >= 5) {
        clearSavedMarketingCampaignId();
        hideMarketingProgress();
        setButtonLoading(sendMarketingCsvButton, false, "Send CSV update ↓");
        showResult(marketingResult, "err", error.message || "Lost connection while checking update progress.");
        loadMarketingSummary();
        return;
      }
      scheduleMarketingPoll(campaignId, consecutiveErrors + 1);
    }
  }

  function finishMarketingSuccess(campaign) {
    clearSavedMarketingCampaignId();
    hideMarketingProgress();
    setButtonLoading(sendMarketingCsvButton, false, "Send CSV update ↓");
    document.getElementById("marketingCsv").value = "";
    if (Array.isArray(campaign.recipients)) downloadMarketingCsv(campaign);
    const skipped = ` Skipped ${formatCount(campaign.skippedSuppressedCount)} opted-out addresses, ${formatCount(campaign.duplicateCount)} duplicates, and ${formatCount(campaign.invalidCount)} invalid addresses.`;
    const statusText = campaign.status === "interrupted"
      ? `Update was interrupted before finishing (${formatCount(campaign.sentCount)} sent, ${formatCount(campaign.failedCount)} failed, ${formatCount(campaign.pendingCount)} pending).`
      : `Sent ${formatCount(campaign.sentCount)} creator updates via Resend; ${formatCount(campaign.failedCount)} failed.${skipped}`;
    showResult(marketingResult, campaign.status === "interrupted" ? "err" : "ok", statusText);
    loadMarketingSummary();
  }

  function downloadMarketingCsv(campaign) {
    const rows = [
      ["email", "email_status"],
      ...campaign.recipients.map((recipient) => [recipient.email, recipient.emailStatus])
    ];
    const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `creator-update-${campaign.campaignId}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const HUB_CATEGORIES = ["General", "Mixing", "Mastering", "DAWs", "Errors", "Plugins", "Hardware", "Recording", "Business"];
  fillHubCategories();

  function hubApiBase() {
    if (["localhost", "127.0.0.1"].includes(location.hostname)) return "http://localhost:3000";
    if (location.hostname === "dabzflp.com" || location.hostname === "www.dabzflp.com") return "/community-hub";
    return "https://dabzflp.com/community-hub";
  }

  function hubToken() {
    return document.getElementById("hubToken").value.trim();
  }

  function setHubStatus(state, message) {
    const status = document.getElementById("hubStatus");
    status.className = state ? `inline-result ${state}` : "inline-result";
    status.textContent = message;
  }

  function fillHubCategories() {
    const select = document.getElementById("hubCategory");
    for (const category of HUB_CATEGORIES) {
      const option = document.createElement("option");
      option.value = category;
      option.textContent = category;
      select.append(option);
    }
  }

  async function unlockHubPublisher() {
    const token = hubToken();
    if (!token) {
      setHubStatus("err", "Enter the Community Hub admin code.");
      return;
    }
    setHubStatus("", "Checking code…");
    try {
      const response = await fetch(`${hubApiBase()}/api/admin/verify`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-admin-token": token
        },
        body: "{}"
      });
      if (!response.ok) {
        document.getElementById("hubPublisher").hidden = true;
        setHubStatus("err", "That admin code was not accepted.");
        return;
      }
      document.getElementById("hubPublisher").hidden = false;
      setHubStatus("ok", "Code accepted. Publish the article below.");
    } catch (error) {
      document.getElementById("hubPublisher").hidden = true;
      setHubStatus("err", "Could not reach the Community Hub.");
    }
  }

  async function publishHubArticle() {
    const token = hubToken();
    const title = document.getElementById("hubTitleInput").value.trim();
    const content = document.getElementById("hubContent").value.trim();
    const author = document.getElementById("hubAuthor").value.trim() || "Dabz Audio";
    const imageUrl = document.getElementById("hubImage").value.trim() || null;
    if (!token) return setHubStatus("err", "Enter the Community Hub admin code.");
    if (!title || !content) return setHubStatus("err", "Add a title and the article.");
    setHubStatus("", "Publishing…");
    try {
      const response = await fetch(`${hubApiBase()}/api/posts`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-admin-token": token
        },
        body: JSON.stringify({
          type: "blog",
          category: document.getElementById("hubCategory").value,
          title,
          content,
          author,
          image_url: imageUrl
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return setHubStatus("err", data.error || "Could not publish the article.");
      document.getElementById("hubTitleInput").value = "";
      document.getElementById("hubContent").value = "";
      setHubStatus("ok", "Published. It is on the Community Hub blog.");
    } catch (error) {
      setHubStatus("err", "Could not reach the Community Hub.");
    }
  }

  function hubFileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  async function uploadHubImage() {
    const token = hubToken();
    if (!token) return setHubStatus("err", "Enter the Community Hub admin code.");
    const file = document.getElementById("hubImageFile").files[0];
    if (!file) return setHubStatus("err", "Choose an image.");
    if (file.size > 5 * 1024 * 1024) return setHubStatus("err", "Image must be 5 MB or smaller.");
    setHubStatus("", "Uploading image…");
    try {
      const response = await fetch(`${hubApiBase()}/api/upload`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-admin-token": token
        },
        body: JSON.stringify({ image_base64: await hubFileToBase64(file) })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return setHubStatus("err", data.error || "Could not upload the image.");
      document.getElementById("hubImage").value = data.url || "";
      setHubStatus("ok", "Image uploaded. The URL is set.");
    } catch (error) {
      setHubStatus("err", "Could not reach the Community Hub.");
    }
  }

  async function loadAnalytics() {
    const status = document.getElementById("analyticsStatus");
    if (!status) return;
    status.textContent = "Loading analytics…";
    try {
      const data = await window.LB.apiFetch("/api/admin/creator-access/analytics?range=" + encodeURIComponent(analyticsRange));
      renderAnalytics(data);
      status.textContent = "Visit and click history starts when the analytics beacon is live. Stored user and product counts cover earlier days.";
    } catch (error) {
      status.textContent = error.message || "Could not load DabzAudio analytics.";
    }
  }

  function renderAnalytics(data) {
    const summary = document.getElementById("analyticsSummary");
    const cards = [
      { label: "Total users", value: data.cards?.totalUsers, note: "All Lyric Book accounts" },
      { label: "New users", value: data.cards?.newUsers, note: "Joined in this range" },
      { label: "Active users", value: data.cards?.activeUsers, note: "Signed in during this range" },
      { label: "Page views", value: data.cards?.pageViews, note: "First-party visits" },
      { label: "Clicks", value: data.cards?.clicks, note: "Clicks, likes, views, and plays" }
    ];
    summary.replaceChildren();
    for (const card of cards) {
      const article = document.createElement("article");
      article.className = "metric-card";
      const copy = document.createElement("div");
      copy.className = "metric-copy";
      const label = document.createElement("span");
      label.className = "metric-label";
      label.textContent = card.label;
      const value = document.createElement("strong");
      value.className = "metric-value";
      value.textContent = Number(card.value || 0).toLocaleString();
      const note = document.createElement("span");
      note.className = "metric-note";
      note.textContent = card.note;
      copy.append(label, value, note);
      article.append(copy);
      summary.append(article);
    }

    renderLineChart(document.getElementById("analyticsUsersChart"), [
      { label: "New users", color: "#ff9a3c", points: data.users?.newUsers || [] },
      { label: "Active users", color: "#5b9cff", points: data.users?.activeUsers || [] }
    ]);
    renderLineChart(document.getElementById("analyticsViewsChart"), [
      { label: "Site", color: "#ff9a3c", points: data.pageViews?.site || [] },
      { label: "Lyric Book", color: "#5b9cff", points: data.pageViews?.lyric_book || [] },
      { label: "Community Hub", color: "#35bd78", points: data.pageViews?.hub || [] },
      { label: "Key Scan", color: "#a986ff", points: data.pageViews?.key_scan || [] }
    ]);
    renderBarChart(document.getElementById("analyticsActionsChart"), data.actions || []);
    renderBarChart(document.getElementById("analyticsClicksChart"), data.clickBreakdown || []);
  }

  function renderLineChart(container, series) {
    if (!container) return;
    const width = 560;
    const height = 180;
    const pad = 18;
    const days = Math.max(...series.map((item) => item.points.length), 1);
    const max = Math.max(1, ...series.flatMap((item) => item.points.map((point) => Number(point.value || 0))));
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.setAttribute("role", "img");
    for (const item of series) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
      const coords = item.points.map((point, index) => {
        const x = pad + (index * (width - pad * 2)) / Math.max(days - 1, 1);
        const y = height - pad - (Number(point.value || 0) / max) * (height - pad * 2);
        return `${x},${y}`;
      });
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", item.color);
      path.setAttribute("stroke-width", "2.5");
      path.setAttribute("points", coords.join(" "));
      svg.append(path);
    }
    const legend = document.createElement("div");
    legend.className = "analytics-legend";
    for (const item of series) {
      const label = document.createElement("span");
      label.style.color = item.color;
      label.textContent = item.label;
      legend.append(label);
    }
    container.replaceChildren(svg, legend);
  }

  function renderBarChart(container, rows) {
    if (!container) return;
    const max = Math.max(1, ...rows.map((row) => Number(row.value || 0)));
    container.replaceChildren();
    for (const row of rows) {
      const line = document.createElement("div");
      line.className = "analytics-bar-row";
      const label = document.createElement("span");
      label.textContent = row.label;
      const track = document.createElement("div");
      track.className = "funnel-track";
      const bar = document.createElement("div");
      bar.className = "funnel-bar";
      const amount = Number(row.value || 0);
      bar.style.width = amount ? `${Math.max(2, (amount / max) * 100)}%` : "0%";
      track.append(bar);
      const value = document.createElement("span");
      value.textContent = amount.toLocaleString();
      line.append(label, track, value);
      container.append(line);
    }
  }
})();
