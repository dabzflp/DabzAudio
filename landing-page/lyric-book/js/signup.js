(function () {
  window.LB.ready().then((signedIn) => {
    if (signedIn) location.replace("app.html");
  });
  const form = document.getElementById("signupForm");
  const msg = document.getElementById("msg");
  const btn = document.getElementById("submitBtn");
  const countrySelect = document.getElementById("countryCode");

  window.LB.apiFetch("/api/countries").then(({ countries }) => {
    countrySelect.replaceChildren(new Option("Select your country…", ""));
    countries.forEach(({ code, name }) => countrySelect.add(new Option(name, code)));
  }).catch(() => {
    countrySelect.replaceChildren(new Option("Could not load countries. Refresh to retry.", ""));
  });

  // If the user arrived from a collaboration invite, prefill their email and
  // carry the token through so the lyric is accepted right after signup.
  const params = new URLSearchParams(location.search);
  const inviteToken = params.get("invite") || "";
  const creatorAccessToken = params.get("creatorAccess")
    || new URLSearchParams(location.hash.slice(1)).get("creatorAccess")
    || "";
  const invitedEmail = params.get("email") || "";
  if (invitedEmail) {
    const emailInput = document.getElementById("email");
    emailInput.value = invitedEmail;
  }
  if (inviteToken) {
    const note = document.createElement("p");
    note.className = "msg ok invite-note";
    note.textContent = "You've been invited to collaborate on a lyric — create your account to open it.";
    form.insertBefore(note, form.firstChild);
  }

  let creatorAccessReady = !creatorAccessToken;
  if (creatorAccessToken) {
    const note = document.createElement("p");
    note.className = "msg";
    note.setAttribute("role", "status");
    note.textContent = "Checking your Creator Access invitation…";
    form.insertBefore(note, form.querySelector(".field"));
    btn.disabled = true;

    window.LB.apiFetch("/api/creator-access/invites/" + encodeURIComponent(creatorAccessToken))
      .then(({ expiresAt }) => {
        creatorAccessReady = true;
        const expiry = new Date(expiresAt);
        note.className = "msg ok";
        note.textContent = `Your 30-day Creator Access starts when you create your account. Use the email address that received this invitation. Redeem by ${expiry.toLocaleDateString()}.`;
        btn.disabled = false;
      })
      .catch((error) => {
        note.className = "msg err";
        note.textContent = error.message || "This Creator Access invitation is invalid or has expired.";
        btn.disabled = true;
      });
  }

  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    msg.className = "msg";
    msg.textContent = "";

    if (!creatorAccessReady) return fail("This Creator Access invitation could not be verified.");

    const email = document.getElementById("email").value.trim();
    const password = document.getElementById("password").value;
    const password2 = document.getElementById("password2").value;
    const countryCode = countrySelect.value;

    if (!email) return fail("Enter a valid email address.");
    if (!countryCode) return fail("Select your country to continue.");
    if (password.length < 8) return fail("Password must be at least 8 characters.");
    if (password !== password2) return fail("Passwords do not match.");

    const payload = {
      email,
      password,
      displayName: document.getElementById("displayName").value.trim(),
      artistName: document.getElementById("artistName").value.trim(),
      genre: document.getElementById("genre").value,
      influences: document.getElementById("influences").value.trim(),
      experience: document.getElementById("experience").value,
      countryCode
    };
    if (creatorAccessToken) payload.creatorAccessToken = creatorAccessToken;

    btn.disabled = true;
    btn.textContent = "Creating account…";
    try {
      const data = await window.LB.apiFetch("/api/auth/signup", {
        method: "POST",
        body: JSON.stringify(payload)
      });
      window.LB.setToken(data.token);
      location.replace(inviteToken ? "app.html?invite=" + encodeURIComponent(inviteToken) : "app.html");
    } catch (err) {
      fail(err.message || "Could not create account.");
      btn.disabled = false;
      btn.textContent = "Create account";
    }
  });

  function fail(text) {
    msg.className = "msg err";
    msg.textContent = text;
  }
})();
