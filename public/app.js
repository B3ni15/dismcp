/* dismcp — landing + OAuth-style login UI.
 * The Discord token lives only in this tab's memory (never localStorage/sessionStorage)
 * and is only shown in the generated snippets so the user can copy it into their MCP client.
 */
(function () {
  "use strict";

  var $ = function (id) {
    return document.getElementById(id);
  };

  // Elements
  var authPanel = $("auth-panel");
  var resultPanel = $("result-panel");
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

  var userAvatar = $("user-avatar");
  var userName = $("user-name");
  var userId = $("user-id");
  var outUrl = $("out-url");
  var outHeader = $("out-header");
  var snippetCode = $("snippet-code");
  var copySnippetBtn = $("copy-snippet");
  var clearTokenBtn = $("clear-token");
  var newLoginBtn = $("new-login");

  var snippetTabs = Array.prototype.slice.call(document.querySelectorAll(".snippet-tab"));
  var copyButtons = Array.prototype.slice.call(document.querySelectorAll(".copy-btn"));

  // In-memory state only.
  var currentToken = null;
  var activeSnippet = "claude";
  var qrId = null;
  var pollGen = 0;
  var pollTimer = null;

  function mcpUrl() {
    return window.location.origin + "/mcp";
  }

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
        setQrStatus("Scanned! Confirm the login on your phone…", null);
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
      qrStartBtn.textContent = "Generate QR code";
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
      tokenSubmit.textContent = "Validate token & continue";
    }
  }

  tokenSubmit.addEventListener("click", function () {
    void submitToken();
  });

  /* ---------- Connected state & snippets ---------- */

  function buildSnippets(token) {
    var url = mcpUrl();
    return {
      claude:
        'claude mcp add --transport http dismcp "' + url + '" --header "X-Discord-Token: ' + token + '"',
      cursor: JSON.stringify(
        {
          mcpServers: {
            dismcp: {
              url: url,
              headers: { "X-Discord-Token": token },
            },
          },
        },
        null,
        2,
      ),
      vscode: JSON.stringify(
        {
          servers: {
            dismcp: {
              type: "http",
              url: url,
              headers: { "X-Discord-Token": token },
            },
          },
        },
        null,
        2,
      ),
      opencode: JSON.stringify(
        {
          $schema: "https://opencode.ai/config.json",
          mcp: {
            dismcp: {
              type: "remote",
              url: url,
              headers: { "X-Discord-Token": token },
              enabled: true,
            },
          },
        },
        null,
        2,
      ),
      mcpremote: JSON.stringify(
        {
          mcpServers: {
            dismcp: {
              command: "npx",
              args: ["-y", "mcp-remote", url, "--header", "X-Discord-Token: " + token],
            },
          },
        },
        null,
        2,
      ),
    };
  }

  function renderSnippet() {
    if (!currentToken) {
      snippetCode.textContent = "";
      return;
    }
    var snippets = buildSnippets(currentToken);
    snippetCode.textContent = snippets[activeSnippet] || snippets.claude;
  }

  function setSnippetTab(name) {
    activeSnippet = snippetsByKey(name) ? name : "claude";
    snippetTabs.forEach(function (tab) {
      var active = tab.getAttribute("data-snippet") === activeSnippet;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", active ? "true" : "false");
    });
    renderSnippet();
  }

  function snippetsByKey(name) {
    return (
      name === "claude" ||
      name === "cursor" ||
      name === "vscode" ||
      name === "opencode" ||
      name === "mcpremote"
    );
  }

  snippetTabs.forEach(function (tab) {
    tab.addEventListener("click", function () {
      setSnippetTab(tab.getAttribute("data-snippet"));
    });
  });

  function setToken(token, user) {
    currentToken = token;
    var name = displayName(user);
    userAvatar.textContent = (name.charAt(0) || "D").toUpperCase();
    userName.textContent = name;
    userId.textContent = user && user.id ? "ID " + user.id : "";

    var url = mcpUrl();
    outUrl.textContent = url + "?token=" + encodeURIComponent(token);
    outHeader.textContent = url + "\nX-Discord-Token: " + token;

    setSnippetTab(activeSnippet);
    clearError();
    authPanel.hidden = true;
    resultPanel.hidden = false;
  }

  function resetToAuth(tab) {
    currentToken = null;
    outUrl.textContent = "";
    outHeader.textContent = "";
    snippetCode.textContent = "";
    tokenInput.value = "";
    tokenInput.type = "password";
    tokenToggle.textContent = "Show";
    tokenToggle.setAttribute("aria-label", "Show token");
    resultPanel.hidden = true;
    authPanel.hidden = false;
    showQrIdle();
    setTab(tab);
    if (tab === "qr") {
      qrStartBtn.focus();
    } else {
      tokenInput.focus();
    }
  }

  clearTokenBtn.addEventListener("click", function () {
    resetToAuth("token");
  });

  newLoginBtn.addEventListener("click", function () {
    resetToAuth("qr");
  });

  /* ---------- Copy helpers ---------- */

  function fallbackCopy(text) {
    var area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (_error) {
      ok = false;
    }
    document.body.removeChild(area);
    return ok;
  }

  function flashCopied(button) {
    var original = button.getAttribute("data-label") || button.textContent;
    button.setAttribute("data-label", original);
    button.textContent = "Copied!";
    window.setTimeout(function () {
      button.textContent = original;
    }, 1600);
  }

  function copyWithFeedback(text, button, failureMessage) {
    if (!text) return;
    var done = function (ok) {
      if (ok) {
        flashCopied(button);
      } else {
        showError(failureMessage || "Could not copy to the clipboard. Select and copy manually.");
        if (!resultPanel.hidden) {
          // Errors are rendered in the auth panel; keep the result view usable.
          window.alert(failureMessage || "Could not copy to the clipboard. Select and copy manually.");
        }
      }
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(
        function () {
          done(true);
        },
        function () {
          done(fallbackCopy(text));
        },
      );
    } else {
      done(fallbackCopy(text));
    }
  }

  copySnippetBtn.addEventListener("click", function () {
    copyWithFeedback(snippetCode.textContent || "", copySnippetBtn);
  });

  copyButtons.forEach(function (button) {
    button.addEventListener("click", function () {
      var target = $(button.getAttribute("data-copy"));
      copyWithFeedback(target ? target.textContent || "" : "", button);
    });
  });

  /* ---------- Init ---------- */

  showQrIdle();
  setTab(window.location.hash === "#login-token" ? "token" : "qr");
})();
