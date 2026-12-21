(function () {
  const button = document.getElementById("unsubscribeBtn");
  const status = document.getElementById("unsubscribeStatus");
  const lead = document.getElementById("unsubscribeLead");
  const token = new URLSearchParams(location.search).get("token") || "";

  function apiBase() {
    return (window.LB_API_BASE || "").replace(/\/$/, "");
  }

  function showStatus(message, isError) {
    status.hidden = false;
    status.textContent = message;
    status.style.color = isError ? "#ff8a8a" : "";
  }

  if (!token) {
    button.disabled = true;
    showStatus("This unsubscribe link is missing or invalid.", true);
    return;
  }

  button.addEventListener("click", async () => {
    button.disabled = true;
    button.textContent = "Unsubscribing…";
    try {
      const res = await fetch(apiBase() + "/api/marketing/unsubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not unsubscribe this address.");
      lead.textContent = "You are unsubscribed from DabzAudio creator updates.";
      button.hidden = true;
      showStatus("You will not receive these emails again.", false);
    } catch (error) {
      button.disabled = false;
      button.textContent = "Unsubscribe";
      showStatus(error.message || "Could not unsubscribe this address.", true);
    }
  });
})();
