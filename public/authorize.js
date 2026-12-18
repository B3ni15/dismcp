/* dismcp — OAuth sign-in page. The Discord token lives only in this tab's memory
 * and is sent once, to issue the authorization code after the user presses Allow.
 */
(function () {
  "use strict";

  var $ = function (id) {
    return document.getElementById(id);
  };

  var authPanel = $("auth-panel");
  var consentPanel = $("consent-panel");
  var requestInfo = $("request-info");
  var authError = $("auth-error");

  var tabQr = $("tab-qr");
  var tabToken = $("tab-token");
  var panelQr = $("panel-qr");
  var panelToken = $("panel-token");

  var qrIdle = $("qr-idle");
  var qrActive = $("qr-active");
  var qrStartBtn = $("qr-start");
  var qrImage = $("qr-image");
  var qrStatus = $("qr-status");
  var qrCancelBtn = $("qr-cancel");
  var qrRestartBtn = $("qr-restart");

  var tokenInput = $("token-input");
  var tokenToggle = $("token-toggle");
  var tokenSubmit = $("token-submit");

  var allowBtn = $("allow");

  var params = new URLSearchParams(window.location.search);
  var redirectUri = params.get("redirect_uri") || "";

  // In-memory state only.
  var currentToken = null;
  var qrId = null;
  var pollGen = 0;
  var pollTimer = null;

  function displayName(user) {
    if (!user || typeof user !== "object") return "Discord user";
    var globalName = typeof user.global_name === "string" ? user.global_name.trim() : "";
    if (globalName) return globalName;
    var username = typeof user.username === "string" ? user.username.trim() : "";
    if (username) {
      var disc = typeof user.discriminator === "string" ? user.discriminator.trim() : "";
      if (disc && disc !== "0") return username + "#" + disc;
      return username;
    }
    return "Discord user";
  }

  /* ---------- Errors & tabs ---------- */

  function showError(message) {
    authError.textContent = message || "Something went wrong.";
    authError.hidden = false;
  }

  function clearError() {
    authError.hidden = true;
    authError.textContent = "";
  }

  function cancelQrSilently() {
    stopPolling();
    var id = qrId;
    qrId = null;
    showQrIdle();
    if (id) {
      fetch("/api/qr/cancel?id=" + encodeURIComponent(id), { method: "POST" }).catch(function () {});
    }
  }

  function setTab(tab) {
    var isQr = tab !== "token";
    clearError();
    tabQr.classList.toggle("is-active", isQr);
    tabQr.setAttribute("aria-selected", isQr ? "true" : "false");
    tabQr.tabIndex = isQr ? 0 : -1;
    tabToken.classList.toggle("is-active", !isQr);
    tabToken.setAttribute("aria-selected", isQr ? "false" : "true");
    tabToken.tabIndex = isQr ? -1 : 0;
    panelQr.hidden = !isQr;
    panelToken.hidden = isQr;
    if (!isQr && qrId !== null) {
      cancelQrSilently();
    }
  }

  tabQr.addEventListener("click", function () {
    setTab("qr");
  });
  tabToken.addEventListener("click", function () {
    setTab("token");
  });

  function onTabKeydown(event) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    var toToken = event.currentTarget === tabQr;
    setTab(toToken ? "token" : "qr");
    (toToken ? tabToken : tabQr).focus();
  }
  tabQr.addEventListener("keydown", onTabKeydown);
  tabToken.addEventListener("keydown", onTabKeydown);

  /* ---------- QR login ---------- */

  function showQrIdle() {
    qrActive.hidden = true;
    qrIdle.hidden = false;
    qrImage.removeAttribute("src");
    qrRestartBtn.hidden = true;
    qrCancelBtn.hidden = false;
  }

  function showQrActive() {
    qrIdle.hidden = true;
    qrActive.hidden = false;
  }

  function setQrStatus(text, kind) {
    qrStatus.textContent = text;
    qrStatus.classList.toggle("is-error", kind === "error");
    qrStatus.classList.toggle("is-success", kind === "success");
  }

  function showQrFailure(message) {
    setQrStatus(message, "error");
    qrRestartBtn.hidden = false;
    qrCancelBtn.hidden = true;
  }

  function stopPolling() {
    pollGen += 1;
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  function schedulePoll(gen) {
    if (gen !== pollGen) return;
    pollTimer = setTimeout(function () {
      pollTimer = null;
      void pollQrStatus(gen);
    }, 1500);
  }

  function renderQrImage(svg) {
    if (typeof svg === "string" && svg.length > 0 && !qrImage.getAttribute("src")) {
      qrImage.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    }
  }

  function handleQrSnapshot(data, gen) {
    if (gen !== pollGen) return;
    var status = data.status;

    if (status === "ready") {
      stopPolling();
      qrId = null;
      qrRestartBtn.hidden = true;
      qrCancelBtn.hidden = false;
      if (typeof data.token !== "string" || !data.token) {
        showQrFailure("Discord login finished without a token. Generate a new QR code.");
        return;
      }
      setToken(data.token, data.user);
      return;
    }

    if (status === "pending" || status === "scanned" || status === "starting") {
      showQrActive();
      renderQrImage(data.qr_svg);
      qrRestartBtn.hidden = true;
      qrCancelBtn.hidden = false;
      if (status === "scanned") {
        setQrStatus("Scanned. Confirm the sign-in on your phone…", null);
      } else if (status === "pending") {
        setQrStatus("Waiting for you to scan the QR code…", null);
      } else {
        setQrStatus("Connecting to Discord…", null);
      }
      schedulePoll(gen);
      return;
    }

    // Terminal: expired, cancelled or error.
    stopPolling();
    qrId = null;
    var fallback =
      status === "expired"
        ? "QR code expired. Generate a new one."
        : status === "cancelled"
          ? "Login was cancelled. Generate a new QR code."
          : "Discord login failed. Generate a new QR code.";
    showQrFailure(typeof data.error === "string" && data.error ? data.error : fallback);
  }

  async function pollQrStatus(gen) {
    if (gen !== pollGen || !qrId) return;
    var id = qrId;
    try {
      var res = await fetch("/api/qr/status?id=" + encodeURIComponent(id), { cache: "no-store" });
      var data = null;
      try {
        data = await res.json();
      } catch (_error) {
        data = null;
      }
      if (gen !== pollGen || qrId !== id) return;
      if (!res.ok || !data) {
        stopPolling();
        qrId = null;
        showQrFailure((data && data.error) || "Could not check the login status. Generate a new QR code.");
        return;
      }
      handleQrSnapshot(data, gen);
    } catch (_error) {
      if (gen !== pollGen || qrId !== id) return;
      stopPolling();
      qrId = null;
      showQrFailure("Network error while checking the login status. Generate a new QR code.");
    }
  }

  async function startQr() {
    stopPolling();
    clearError();
    setTab("qr");
    qrId = null;
    qrStartBtn.disabled = true;
    qrStartBtn.textContent = "Connecting to Discord…";
    try {
      var res = await fetch("/api/qr/start", { method: "POST" });
      var data = null;
      try {
        data = await res.json();
      } catch (_error) {
        data = null;
      }
      if (!res.ok || !data || typeof data.id !== "string") {
        throw new Error((data && data.error) || "Could not start the QR login. Try again.");
      }
      qrId = data.id;
      showQrActive();
      if (qrImage.getAttribute("src")) qrImage.removeAttribute("src");
      setQrStatus("Connecting to Discord…", null);
      var gen = pollGen;
      handleQrSnapshot(data, gen);
    } catch (error) {
      qrId = null;
      showQrIdle();
      showError(error instanceof Error ? error.message : "Could not start the QR login. Try again.");
    } finally {
      qrStartBtn.disabled = false;
      qrStartBtn.textContent = "Show QR code";
    }
  }

  async function cancelQr() {
    var id = qrId;
    stopPolling();
    qrId = null;
    if (id) {
      try {
        await fetch("/api/qr/cancel?id=" + encodeURIComponent(id), { method: "POST" });
      } catch (_error) {
        // The session will expire on its own.
      }
    }
    showQrIdle();
  }

  qrStartBtn.addEventListener("click", function () {
    void startQr();
  });

  qrRestartBtn.addEventListener("click", function () {
    void startQr();
  });

  qrCancelBtn.addEventListener("click", function () {
    void cancelQr();
  });

  /* ---------- Token fallback ---------- */

  tokenToggle.addEventListener("click", function () {
    var show = tokenInput.type === "password";
    tokenInput.type = show ? "text" : "password";
    tokenToggle.textContent = show ? "Hide" : "Show";
    tokenToggle.setAttribute("aria-label", show ? "Hide token" : "Show token");
  });

  tokenInput.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      event.preventDefault();
      void submitToken();
    }
  });

  async function submitToken() {
    clearError();
    var token = tokenInput.value.trim();
    if (!token) {
      showError("Paste your Discord token first.");
      tokenInput.focus();
      return;
    }
    tokenSubmit.disabled = true;
    tokenSubmit.textContent = "Checking with Discord…";
    try {
      var res = await fetch("/api/token/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token }),
      });
      var data = null;
      try {
        data = await res.json();
      } catch (_error) {
        data = null;
      }
      if (!res.ok || !data) {
        throw new Error((data && data.error) || "Discord rejected that token.");
      }
      if (qrId !== null) cancelQrSilently();
      tokenInput.value = "";
      setToken(token, data);
    } catch (error) {
      showError(error instanceof Error ? error.message : "Discord rejected that token.");
    } finally {
      tokenSubmit.disabled = false;
      tokenSubmit.textContent = "Continue with token";
    }
  }

  tokenSubmit.addEventListener("click", function () {
    void submitToken();
  });

  /* ---------- Consent ---------- */

  function setToken(token, user) {
    currentToken = token;
    var name = displayName(user);
    $("user-avatar").textContent = (name.charAt(0) || "D").toUpperCase();
    $("user-name").textContent = name;
    $("user-id").textContent = user && user.id ? "ID " + user.id : "";
    clearError();
    authPanel.hidden = true;
    consentPanel.hidden = false;
  }

  function deny() {
    var target = new URL(redirectUri);
    target.searchParams.set("error", "access_denied");
    if (params.has("state")) target.searchParams.set("state", params.get("state"));
    window.location.assign(target.href);
  }

  async function allow() {
    clearError();
    allowBtn.disabled = true;
    try {
      var res = await fetch("/api/oauth/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_id: params.get("client_id"),
          redirect_uri: redirectUri,
          state: params.get("state"),
          code_challenge: params.get("code_challenge"),
          code_challenge_method: params.get("code_challenge_method"),
          discord_token: currentToken,
        }),
      });
      var data = await res.json().catch(function () {
        return null;
      });
      if (!res.ok || !data || !data.redirect_to) {
        throw new Error((data && (data.error_description || data.error)) || "Could not finish signing in.");
      }
      currentToken = null;
      $("consent-actions").hidden = true;
      $("consent-done").hidden = false;
      window.location.assign(data.redirect_to);
    } catch (error) {
      allowBtn.disabled = false;
      showError(error instanceof Error ? error.message : "Could not finish signing in.");
    }
  }

  allowBtn.addEventListener("click", function () {
    void allow();
  });
  $("deny").addEventListener("click", deny);
  $("deny-early").addEventListener("click", deny);

  /* ---------- Init ---------- */

  async function init() {
    var problem = "This sign-in link is invalid or incomplete. Start again from your MCP client.";
    try {
      if (params.get("response_type") !== "code" || params.get("code_challenge_method") !== "S256" || !params.get("code_challenge")) {
        throw new Error(problem);
      }
      var res = await fetch("/api/oauth/client?" + new URLSearchParams({ client_id: params.get("client_id") || "", redirect_uri: redirectUri }));
      var data = await res.json().catch(function () {
        return null;
      });
      if (!res.ok || !data) throw new Error((data && data.error_description) || problem);
      $("client-name").textContent = data.client_name;
      $("redirect-host").textContent = data.redirect_host;
      $("untrusted").hidden = data.trusted;
      requestInfo.hidden = false;
      authPanel.hidden = false;
      showQrIdle();
      setTab("qr");
    } catch (error) {
      showError(error instanceof Error ? error.message : problem);
    }
  }

  void init();
})();
