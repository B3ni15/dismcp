/* mcp.devbeni.lol — OAuth sign-in page. The credential lives only in this tab's memory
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
  var tabPassword = $("tab-password");
  var tabToken = $("tab-token");
  var panelQr = $("panel-qr");
  var panelPassword = $("panel-password");
  var panelToken = $("panel-token");

  var igUsername = $("ig-username");
  var igPassword = $("ig-password");
  var igPasswordToggle = $("ig-password-toggle");
  var igPasswordSubmit = $("ig-password-submit");
  var igTwoFactor = $("ig-two-factor");
  var igTwoFactorText = $("ig-two-factor-text");
  var igCode = $("ig-code");

  var qrIdle = $("qr-idle");
  var qrActive = $("qr-active");
  var qrStartBtn = $("qr-start");
  var qrImage = $("qr-image");
  var qrStatus = $("qr-status");
  var qrCaptcha = $("qr-captcha");
  var qrCaptchaWidget = $("qr-captcha-widget");
  var qrCaptchaError = $("qr-captcha-error");
  var qrCancelBtn = $("qr-cancel");
  var qrRestartBtn = $("qr-restart");
  var qrVerify = $("qr-verify");
  var qrVerifyText = $("qr-verify-text");
  var qrVerifyInput = $("qr-verify-code");
  var qrVerifySubmit = $("qr-verify-submit");
  var qrVerifyError = $("qr-verify-error");

  var tokenInput = $("token-input");
  var tokenToggle = $("token-toggle");
  var tokenSubmit = $("token-submit");

  var allowBtn = $("allow");

  var params = new URLSearchParams(window.location.search);
  var redirectUri = params.get("redirect_uri") || "";

  // The address decides the service; /authorize is the original Discord page.
  var known = /^(discord|unifi|tiktok|instagram)$/;
  var service = [window.location.pathname.split("/")[1], window.location.hostname.split(".")[0]].filter(function (part) {
    return known.test(part);
  })[0] || "discord";

  if (service === "unifi") {
    document.title = "Sign in with UniFi – mcp.devbeni.lol";
    $("service-icon").src = "/icons/unifi.svg";
    $("service-title").textContent = "Sign in with UniFi";
    $("service-sub").textContent = "Paste an API key from UniFi Site Manager.";
    $("service-name").textContent = "UniFi";
    $("service-risk").hidden = true;
    $("auth-tabs").hidden = true;
    panelToken.removeAttribute("role");
    panelToken.removeAttribute("aria-labelledby");
    $("token-label").textContent = "UniFi API key";
    tokenInput.placeholder = "Paste your API key";
    tokenToggle.setAttribute("aria-label", "Show API key");
    $("token-help").textContent =
      "Create one at unifi.ui.com under Settings → API Keys. It is checked with UniFi and not stored here.";
    $("consent-hint").textContent =
      "Allowing lets this client use UniFi with everything this key can do, including changes to your network.";
  }
  if (service === "tiktok") {
    document.title = "Sign in with TikTok – mcp.devbeni.lol";
    $("service-icon").src = "/icons/tiktok.svg";
    $("service-title").textContent = "Sign in with TikTok";
    $("service-sub").textContent = "Scan a QR code with the TikTok app on your phone.";
    $("service-name").textContent = "TikTok";
    $("service-risk").hidden = true;
    qrImage.alt = "TikTok sign-in QR code";
    $("qr-hint").textContent = "Scan it with the TikTok app, then confirm the sign-in on your phone.";
    tabToken.textContent = "Cookies";
    $("token-label").textContent = "TikTok cookies or cURL";
    tokenInput.placeholder = "Paste Cookie header or Copy as cURL";
    tokenToggle.setAttribute("aria-label", "Show TikTok cookies");
    $("token-help").textContent =
      "Paste the Cookie header of a signed-in tiktok.com tab, or a DevTools \"Copy as cURL\" command (must include sessionid). It is checked with TikTok and not stored here.";
    var cookieHelp = $("tiktok-cookie-help");
    if (cookieHelp) cookieHelp.hidden = false;
    var copyCommand = $("copy-tiktok-cookie-command");
    if (copyCommand) {
      copyCommand.addEventListener("click", function () {
        var command = $("tiktok-cookie-command").textContent;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(command).then(
            function () {
              copyCommand.textContent = "Copied!";
              setTimeout(function () {
                copyCommand.textContent = "Copy console command";
              }, 1500);
            },
            function () {
              copyCommand.textContent = "Copy failed – select and copy manually";
            },
          );
        } else {
          var range = document.createRange();
          range.selectNodeContents($("tiktok-cookie-command"));
          var selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        }
      });
    }
    tokenSubmit.textContent = "Continue with cookies";
    $("consent-hint").textContent =
      "Allowing lets this client act as your TikTok account: read your profile, videos, comments, feed and direct messages; " +
      "like, comment, follow, send messages, and upload videos through TikTok Studio. Confirm each change in the chat.";
  }
  if (service === "instagram") {
    document.title = "Sign in with Instagram – mcp.devbeni.lol";
    $("service-icon").src = "/icons/instagram.svg";
    $("service-title").textContent = "Sign in with Instagram";
    $("service-sub").textContent = "Use your Instagram username and password, or paste cookies.";
    $("service-name").textContent = "Instagram";
    $("service-risk").hidden = true;
    tabPassword.hidden = false;
    tabQr.hidden = true;
    tabToken.textContent = "Cookies";
    $("token-label").textContent = "Instagram cookies or cURL";
    tokenInput.placeholder = "Paste Cookie header or Copy as cURL";
    tokenToggle.setAttribute("aria-label", "Show Instagram cookies");
    $("token-help").textContent =
      "Paste the Cookie header of a signed-in instagram.com tab, or a DevTools \"Copy as cURL\" command (must include sessionid). It is checked with Instagram and not stored here.";
    var igCookieHelp = $("instagram-cookie-help");
    if (igCookieHelp) igCookieHelp.hidden = false;
    var igCopyCommand = $("copy-instagram-cookie-command");
    if (igCopyCommand) {
      igCopyCommand.addEventListener("click", function () {
        var command = $("instagram-cookie-command").textContent;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(command).then(
            function () {
              igCopyCommand.textContent = "Copied!";
              setTimeout(function () {
                igCopyCommand.textContent = "Copy console command";
              }, 1500);
            },
            function () {
              igCopyCommand.textContent = "Copy failed – select and copy manually";
            },
          );
        } else {
          var range = document.createRange();
          range.selectNodeContents($("instagram-cookie-command"));
          var selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        }
      });
    }
    tokenSubmit.textContent = "Continue with cookies";
    $("consent-hint").textContent =
      "Allowing lets this client act as your Instagram account: read your profile, posts, Reels, stories, feed, comments, " +
      "followers and direct messages; like, save, follow, comment, delete comments and send messages. Confirm each change in the chat.";
  }
  document.body.classList.add("svc-" + service);

  // In-memory state only.
  var currentToken = null;
  var qrId = null;
  var pollGen = 0;
  var pollTimer = null;
  // TikTok hands over a finished sign-in instead of a token.
  var readyRedirect = null;
  var title = { discord: "Discord", unifi: "UniFi", tiktok: "TikTok", instagram: "Instagram" }[service];
  var hcaptchaPromise = null;
  var captchaWidgetId = null;
  var captchaSignature = null;
  var captchaBusy = false;
  // Discord's hCaptcha sitekey is issued for discord.com, so the widget is told it runs there.
  var CAPTCHA_HOST = "discord.com";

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

  function showAccount(prefix, name, detail, avatarUrl) {
    var image = $(prefix + "-avatar");
    $(prefix + "-initial").textContent = name.charAt(0).toUpperCase();
    $(prefix + "-name").textContent = name;
    $(prefix + "-detail").textContent = detail;
    image.hidden = !avatarUrl;
    image.onerror = function () {
      image.hidden = true;
    };
    if (avatarUrl) image.src = avatarUrl;
    else image.removeAttribute("src");
  }

  function showDiscordAccount(prefix, user) {
    var id = String((user && user.id) || "");
    var avatar = String((user && user.avatar) || "");
    var known = /^\d+$/.test(id) && /^(a_)?[0-9a-f]{32}$/.test(avatar);
    showAccount(
      prefix,
      displayName(user),
      id ? "ID " + id : "",
      known ? "https://cdn.discordapp.com/avatars/" + id + "/" + avatar + ".png?size=128" : null,
    );
  }

  function showUnifiKey(prefix, whoami) {
    var data = (whoami && whoami.data) || {};
    var grants = data.grants || {};
    var hosts = grants.hosts || {};
    var parts = [];
    if (hosts.wildcard) parts.push("All consoles");
    else if (hosts.count) parts.push(hosts.count + (hosts.count === 1 ? " console" : " consoles"));
    if (Array.isArray(grants.appScope) && grants.appScope.length) parts.push(grants.appScope.join(", "));
    if (data.key && data.key.id) parts.push("Key ID " + data.key.id);
    var organization = data.key && data.key.type === "ORG";
    showAccount(prefix, organization ? "UniFi organization key" : "UniFi API key", parts.join(" · "), null);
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
      requestQrCancel(id).catch(function () {});
    }
  }

  function signInRequest() {
    return {
      service: service,
      client_id: params.get("client_id"),
      redirect_uri: redirectUri,
      state: params.get("state"),
      code_challenge: params.get("code_challenge"),
      code_challenge_method: params.get("code_challenge_method"),
    };
  }

  function postJson(path, body) {
    return fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  }

  /* Discord codes live in a session on our server; a TikTok code is carried by this page. */
  function requestQrStart() {
    return service === "tiktok" ? postJson("/api/oauth/qr/start", signInRequest()) : fetch("/api/qr/start", { method: "POST" });
  }

  function requestQrStatus(id, code) {
    if (service !== "tiktok") return fetch("/api/qr/status?id=" + encodeURIComponent(id), { cache: "no-store" });
    var body = { service: service, id: id };
    if (typeof code === "string" && code) body.code = code;
    return postJson("/api/oauth/qr/status", body);
  }

  function requestQrCancel(id) {
    if (service === "tiktok") return Promise.resolve();
    return fetch("/api/qr/cancel?id=" + encodeURIComponent(id), { method: "POST" });
  }

  function setTab(tab) {
    if (service === "unifi") tab = "token";
    if (service === "instagram" && tab === "qr") tab = "password";
    if ((tab === "password" && tabPassword.hidden) || (tab === "qr" && tabQr.hidden)) tab = "token";
    clearError();
    var tabs = { qr: tabQr, password: tabPassword, token: tabToken };
    var panels = { qr: panelQr, password: panelPassword, token: panelToken };
    ["qr", "password", "token"].forEach(function (name) {
      var isActive = name === tab;
      var button = tabs[name];
      var panel = panels[name];
      if (!button || !panel) return;
      button.classList.toggle("is-active", isActive);
      button.setAttribute("aria-selected", isActive ? "true" : "false");
      button.tabIndex = isActive ? 0 : -1;
      panel.hidden = !isActive;
    });
    if (tab !== "qr" && qrId !== null) {
      cancelQrSilently();
    }
  }

  tabQr.addEventListener("click", function () {
    setTab("qr");
  });
  tabPassword.addEventListener("click", function () {
    setTab("password");
  });
  tabToken.addEventListener("click", function () {
    setTab("token");
  });

  function visibleTabs() {
    return [tabQr, tabPassword, tabToken].filter(function (button) {
      return !button.hidden;
    });
  }

  function onTabKeydown(event) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    var list = visibleTabs();
    var index = list.indexOf(event.currentTarget);
    if (index < 0) return;
    var step = event.key === "ArrowRight" ? 1 : -1;
    var next = list[(index + step + list.length) % list.length];
    var name = next === tabToken ? "token" : next === tabPassword ? "password" : "qr";
    setTab(name);
    next.focus();
  }
  tabQr.addEventListener("keydown", onTabKeydown);
  tabPassword.addEventListener("keydown", onTabKeydown);
  tabToken.addEventListener("keydown", onTabKeydown);

  /* ---------- QR login ---------- */

  function showQrIdle() {
    clearCaptchaWidget();
    hideQrVerify();
    qrActive.hidden = true;
    qrIdle.hidden = false;
    qrImage.removeAttribute("src");
    showPreview(null);
    qrRestartBtn.hidden = true;
    qrCancelBtn.hidden = false;
  }

  function hideQrVerify() {
    if (!qrVerify) return;
    qrVerify.hidden = true;
    qrVerifyError.hidden = true;
    qrVerifyError.textContent = "";
    qrVerifyInput.value = "";
    qrVerifyInput.disabled = false;
    qrVerifySubmit.disabled = false;
  }

  function showQrVerifyError(message) {
    qrVerifyError.textContent = message || "Something went wrong.";
    qrVerifyError.hidden = false;
  }

  function showQrVerifyPanel(message, error) {
    qrActive.hidden = false;
    qrIdle.hidden = true;
    $("qr-frame").hidden = true;
    $("qr-hint").hidden = true;
    $("qr-preview").hidden = true;
    clearCaptchaWidget();
    qrVerify.hidden = false;
    qrRestartBtn.hidden = true;
    qrCancelBtn.hidden = false;
    qrVerifyText.textContent = message || "TikTok asked to verify it's you. Enter the code TikTok sent.";
    qrVerifyInput.disabled = false;
    qrVerifySubmit.disabled = false;
    if (error) showQrVerifyError(error);
    else {
      qrVerifyError.hidden = true;
      qrVerifyError.textContent = "";
    }
    setQrStatus("TikTok asked to verify it's you.", null);
    try {
      qrVerifyInput.focus();
    } catch (_error) {
      // ignore
    }
  }

  async function submitQrVerify() {
    if (!qrId) return;
    var code = qrVerifyInput.value.trim();
    if (!code) {
      showQrVerifyError("Enter the verification code first.");
      qrVerifyInput.focus();
      return;
    }
    qrVerifyInput.disabled = true;
    qrVerifySubmit.disabled = true;
    qrVerifyError.hidden = true;
    setQrStatus("Checking your verification code…", null);
    stopPolling();
    var gen = pollGen;
    var id = qrId;
    try {
      var res = await requestQrStatus(id, code);
      var data = null;
      try {
        data = await res.json();
      } catch (_error) {
        data = null;
      }
      if (gen !== pollGen || qrId !== id) return;
      if (!res.ok || !data) {
        qrVerifyInput.disabled = false;
        qrVerifySubmit.disabled = false;
        showQrVerifyError((data && data.error) || "Could not check the code. Try again.");
        setQrStatus("Could not check the verification code.", "error");
        return;
      }
      if (data.status === "verify") {
        handleQrSnapshot(data, gen);
        return;
      }
      hideQrVerify();
      handleQrSnapshot(data, gen);
    } catch (_error) {
      if (gen !== pollGen || qrId !== id) return;
      qrVerifyInput.disabled = false;
      qrVerifySubmit.disabled = false;
      showQrVerifyError("Network error while checking the code. Try again.");
      setQrStatus("Network error while checking the code.", "error");
    }
  }

  /** Once scanned, the account takes the place of the code. */
  function showPreview(user) {
    $("qr-frame").hidden = !!user;
    $("qr-hint").hidden = !!user;
    $("qr-preview").hidden = !user;
    if (user) showDiscordAccount("preview", user);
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
    clearCaptchaWidget();
    setQrStatus(message, "error");
    $("qr-frame").hidden = true;
    $("qr-hint").hidden = true;
    qrRestartBtn.hidden = false;
    qrCancelBtn.hidden = true;
  }

  /* ---------- CAPTCHA ---------- */

  function clearCaptchaWidget() {
    captchaSignature = null;
    captchaBusy = false;
    if (captchaWidgetId !== null && window.hcaptcha) {
      try {
        window.hcaptcha.remove(captchaWidgetId);
      } catch (_error) {
        // The widget may already be gone.
      }
    }
    captchaWidgetId = null;
    if (qrCaptchaWidget) qrCaptchaWidget.textContent = "";
    if (qrCaptchaError) {
      qrCaptchaError.hidden = true;
      qrCaptchaError.textContent = "";
    }
    if (qrCaptcha) qrCaptcha.hidden = true;
  }

  function loadHcaptcha() {
    if (window.hcaptcha) return Promise.resolve(window.hcaptcha);
    if (hcaptchaPromise) return hcaptchaPromise;
    hcaptchaPromise = new Promise(function (resolve, reject) {
      var script = document.createElement("script");
      script.src = "https://js.hcaptcha.com/1/api.js?render=explicit&host=" + encodeURIComponent(CAPTCHA_HOST);
      script.async = true;
      script.onload = function () {
        if (!window.hcaptcha) {
          reject(new Error("Could not load the CAPTCHA."));
          return;
        }
        resolve(window.hcaptcha);
      };
      script.onerror = function () {
        hcaptchaPromise = null;
        reject(new Error("Could not load the CAPTCHA."));
      };
      document.head.appendChild(script);
    });
    return hcaptchaPromise;
  }

  async function submitCaptcha(token, gen) {
    if (gen !== pollGen || !qrId || captchaBusy) return;
    captchaBusy = true;
    setQrStatus("Checking your CAPTCHA answer…", null);
    try {
      var res = await fetch("/api/qr/captcha?id=" + encodeURIComponent(qrId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ captcha_key: token }),
      });
      var data = await res.json().catch(function () {
        return null;
      });
      if (gen !== pollGen || !qrId) return;
      captchaBusy = false;
      if (!res.ok || !data) {
        if (window.hcaptcha && captchaWidgetId !== null) window.hcaptcha.reset(captchaWidgetId);
        setQrStatus((data && data.error) || "Could not check the CAPTCHA answer. Try again.", "error");
        return;
      }
      if (data.status === "captcha_required") clearCaptchaWidget();
      handleQrSnapshot(data, gen);
    } catch (_error) {
      if (gen !== pollGen) return;
      captchaBusy = false;
      if (window.hcaptcha && captchaWidgetId !== null) window.hcaptcha.reset(captchaWidgetId);
      setQrStatus("Network error while checking the CAPTCHA answer. Try again.", "error");
    }
  }

  function showQrCaptcha(captcha, gen) {
    qrIdle.hidden = true;
    qrActive.hidden = false;
    $("qr-frame").hidden = true;
    $("qr-hint").hidden = true;
    qrRestartBtn.hidden = true;
    qrCancelBtn.hidden = false;
    qrCaptcha.hidden = false;

    if (!captcha || typeof captcha.sitekey !== "string" || !captcha.sitekey) {
      clearCaptchaWidget();
      showQrFailure("Discord asked for a CAPTCHA, but this page cannot show it. Use the Token tab or try a new QR code.");
      return;
    }
    if ((captcha.service || "hcaptcha") !== "hcaptcha") {
      clearCaptchaWidget();
      showQrFailure("Discord asked for a CAPTCHA type this page cannot show. Use the Token tab or try a new QR code.");
      return;
    }
    if (!captchaBusy) setQrStatus("Discord asked for a CAPTCHA. Complete it to continue.", null);

    var signature = [captcha.sitekey, captcha.rqdata || "", captcha.invisible ? "1" : "0"].join("|");
    if (signature === captchaSignature && captchaWidgetId !== null) return;
    captchaSignature = signature;
    qrCaptchaError.hidden = true;

    loadHcaptcha()
      .then(function (hcaptcha) {
        if (gen !== pollGen || qrCaptcha.hidden) return;
        if (captchaWidgetId !== null) {
          try {
            hcaptcha.remove(captchaWidgetId);
          } catch (_error) {
            // The previous widget may already be gone.
          }
          captchaWidgetId = null;
        }
        qrCaptchaWidget.textContent = "";
        var options = {
          sitekey: captcha.sitekey,
          theme: "dark",
          callback: function (token) {
            void submitCaptcha(token, gen);
          },
          "expired-callback": function () {
            if (gen !== pollGen) return;
            setQrStatus("The CAPTCHA expired. Reload it and try again.", "error");
          },
          "error-callback": function () {
            if (gen !== pollGen) return;
            setQrStatus("The CAPTCHA could not be loaded. Check your connection and try again.", "error");
          },
        };
        if (captcha.invisible) options.size = "invisible";
        try {
          captchaWidgetId = hcaptcha.render(qrCaptchaWidget, options);
          if (captcha.rqdata) hcaptcha.setData(captchaWidgetId, { rqdata: captcha.rqdata });
          if (captcha.invisible) {
            hcaptcha.execute(captchaWidgetId, captcha.rqdata ? { rqdata: captcha.rqdata } : undefined);
          }
        } catch (_error) {
          captchaWidgetId = null;
          captchaSignature = null;
          qrCaptchaError.textContent = "Could not load the CAPTCHA. Use the Token tab or generate a new QR code.";
          qrCaptchaError.hidden = false;
        }
      })
      .catch(function (error) {
        if (gen !== pollGen) return;
        captchaSignature = null;
        qrCaptchaError.textContent =
          (error instanceof Error ? error.message : "Could not load the CAPTCHA.") +
          " Use the Token tab or generate a new QR code.";
        qrCaptchaError.hidden = false;
      });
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
    }, service === "tiktok" ? 2500 : 1500);
  }

  function renderQrImage(svg) {
    if (typeof svg === "string" && svg.length > 0 && !qrImage.getAttribute("src")) {
      qrImage.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    }
  }

  function handleQrSnapshot(data, gen) {
    if (gen !== pollGen) return;
    var status = data.status;
    if (typeof data.id === "string" && data.id) qrId = data.id;

    if (status === "verify") {
      stopPolling();
      showQrVerifyPanel(data.message, data.error);
      return;
    }

    if (status === "ready") {
      stopPolling();
      qrId = null;
      hideQrVerify();
      clearCaptchaWidget();
      qrRestartBtn.hidden = true;
      qrCancelBtn.hidden = false;
      if (data.redirect_to) {
        readyRedirect = data.redirect_to;
        showAccount("user", data.account.name, data.account.detail, data.account.avatar);
        showConsent();
        return;
      }
      if (typeof data.token !== "string" || !data.token) {
        showQrFailure("Discord login finished without a token. Generate a new QR code.");
        return;
      }
      setToken(data.token, data.user);
      return;
    }

    if (status === "captcha_required") {
      showQrCaptcha(data.captcha, gen);
      return;
    }

    if (status === "pending" || status === "scanned" || status === "starting") {
      if (!qrCaptcha.hidden) clearCaptchaWidget();
      hideQrVerify();
      showQrActive();
      renderQrImage(data.qr_svg);
      qrRestartBtn.hidden = true;
      qrCancelBtn.hidden = false;
      if (status === "scanned") {
        if (data.user && $("qr-preview").hidden) showPreview(data.user);
        var waitSeconds = data.retry_at ? Math.max(1, Math.ceil((data.retry_at - Date.now()) / 1000)) : 0;
        setQrStatus(
          waitSeconds
            ? "Discord asked us to wait " + waitSeconds + " s. Keep this page open."
            : service === "tiktok"
              ? "Scanned. Allow access on your phone."
              : "Is this you? Confirm on your phone.",
          null,
        );
      } else if (status === "pending") {
        setQrStatus("Waiting for you to scan the QR code…", null);
      } else {
        setQrStatus("Connecting to " + title + "…", null);
      }
      schedulePoll(gen);
      return;
    }

    // Terminal: expired, cancelled or error.
    stopPolling();
    qrId = null;
    hideQrVerify();
    clearCaptchaWidget();
    var fallback =
      status === "expired"
        ? "QR code expired. Generate a new one."
        : status === "cancelled"
          ? "Login was cancelled. Generate a new QR code."
          : title + " login failed. Generate a new QR code.";
    if (data.user && $("qr-preview").hidden) showPreview(data.user);
    showQrFailure(typeof data.error === "string" && data.error ? data.error : fallback);
  }

  async function pollQrStatus(gen) {
    if (gen !== pollGen || !qrId) return;
    var id = qrId;
    try {
      var res = await requestQrStatus(id);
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

  qrVerifySubmit.addEventListener("click", function () {
    void submitQrVerify();
  });

  qrVerifyInput.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      event.preventDefault();
      void submitQrVerify();
    }
  });

  async function startQr() {
    stopPolling();
    clearError();
    setTab("qr");
    hideQrVerify();
    qrId = null;
    qrStartBtn.disabled = true;
    qrStartBtn.textContent = "Connecting to " + title + "…";
    try {
      var res = await requestQrStart();
      var data = null;
      try {
        data = await res.json();
      } catch (_error) {
        data = null;
      }
      if (!res.ok || !data || typeof data.id !== "string") {
        throw new Error((data && (data.error_description || data.error)) || "Could not start the QR login. Try again.");
      }
      qrId = data.id;
      clearCaptchaWidget();
      showQrActive();
      showPreview(null);
      if (qrImage.getAttribute("src")) qrImage.removeAttribute("src");
      setQrStatus("Connecting to " + title + "…", null);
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
        await requestQrCancel(id);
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
    tokenToggle.setAttribute(
      "aria-label",
      (show ? "Hide " : "Show ") +
        (service === "unifi" ? "API key" : service === "tiktok" || service === "instagram" ? "cookies" : "token"),
    );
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
      showError("Paste it here first.");
      tokenInput.focus();
      return;
    }
    tokenSubmit.disabled = true;
    tokenSubmit.textContent = "Checking…";
    try {
      var res = await fetch("/api/token/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ service: service, token: token }),
      });
      var data = null;
      try {
        data = await res.json();
      } catch (_error) {
        data = null;
      }
      if (!res.ok || !data) {
        throw new Error((data && data.error) || "That did not work. Check it and try again.");
      }
      if (qrId !== null) cancelQrSilently();
      tokenInput.value = "";
      setToken(token, (service === "tiktok" || service === "instagram") && data.account ? data.account : data);
    } catch (error) {
      showError(error instanceof Error ? error.message : "That did not work. Check it and try again.");
    } finally {
      tokenSubmit.disabled = false;
      tokenSubmit.textContent = service === "tiktok" || service === "instagram" ? "Continue with cookies" : "Continue";
    }
  }

  tokenSubmit.addEventListener("click", function () {
    void submitToken();
  });

  /* ---------- Instagram password sign-in ---------- */

  var igLoginState = null;

  igPasswordToggle.addEventListener("click", function () {
    var show = igPassword.type === "password";
    igPassword.type = show ? "text" : "password";
    igPasswordToggle.textContent = show ? "Hide" : "Show";
    igPasswordToggle.setAttribute("aria-label", show ? "Hide password" : "Show password");
  });

  igUsername.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      event.preventDefault();
      igPassword.focus();
    }
  });
  igPassword.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      event.preventDefault();
      void submitInstagramPassword();
    }
  });
  igCode.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      event.preventDefault();
      void submitInstagramPassword();
    }
  });
  igPasswordSubmit.addEventListener("click", function () {
    void submitInstagramPassword();
  });

  async function submitInstagramPassword() {
    clearError();
    var username = igUsername.value.trim();
    var password = igPassword.value;
    if (!username || !password) {
      showError("Enter your Instagram username and password.");
      (username ? igPassword : igUsername).focus();
      return;
    }
    var payload = { username: username, password: password };
    if (igLoginState) {
      var code = igCode.value.trim();
      if (!code) {
        showError("Enter the verification code first.");
        igCode.focus();
        return;
      }
      payload.state = igLoginState;
      payload.code = code;
    }
    igPasswordSubmit.disabled = true;
    igPasswordSubmit.textContent = igLoginState ? "Verifying…" : "Signing in…";
    try {
      var res = await postJson("/api/instagram/login", payload);
      var data = await res.json().catch(function () {
        return null;
      });
      if (!res.ok || !data) {
        throw new Error((data && data.error) || "Instagram sign-in failed. Check the username and password.");
      }
      if (data.status === "two_factor") {
        igLoginState = data.state;
        igTwoFactor.hidden = false;
        igTwoFactorText.textContent = data.message || "Instagram asked for a verification code.";
        igCode.focus();
        return;
      }
      if (data.status === "ok" && typeof data.credential === "string") {
        var account = data.account || { name: username, detail: "@" + username, avatar: null };
        igPassword.value = "";
        igCode.value = "";
        igLoginState = null;
        setToken(data.credential, account);
        return;
      }
      throw new Error((data && data.error) || "Instagram sign-in failed. Try cookies instead.");
    } catch (error) {
      showError(error instanceof Error ? error.message : "Instagram sign-in failed.");
    } finally {
      igPasswordSubmit.disabled = false;
      igPasswordSubmit.textContent = igLoginState ? "Verify code" : "Sign in";
    }
  }

  /* ---------- Consent ---------- */

  function setToken(token, user) {
    currentToken = token;
    if (service === "unifi") showUnifiKey("user", user);
    else if (service === "tiktok" || service === "instagram") {
      showAccount(
        "user",
        user.name || (service === "instagram" ? "Instagram user" : "TikTok user"),
        user.detail || "",
        user.avatar || null,
      );
    } else showDiscordAccount("user", user);
    showConsent();
  }

  function showConsent() {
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
    tokenSubmit.disabled = true;
    try {
      if (readyRedirect) {
        $("consent-actions").hidden = true;
        $("consent-done").hidden = false;
        window.location.assign(readyRedirect);
        return;
      }
      var body = signInRequest();
      body.credential = currentToken;
      var res = await postJson("/api/oauth/approve", body);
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
      tokenSubmit.disabled = false;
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
      setTab(service === "unifi" ? "token" : service === "instagram" ? "password" : "qr");
    } catch (error) {
      showError(error instanceof Error ? error.message : problem);
    }
  }

  // Coming back with the browser's Back button must not leave a used-up page.
  window.addEventListener("pageshow", function (event) {
    if (event.persisted) window.location.reload();
  });

  void init();
})();
