/* dismcp — landing page: copy buttons. */
(function () {
  "use strict";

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
    button.textContent = "Copied";
    window.setTimeout(function () {
      button.textContent = original;
    }, 1600);
  }

  function copyWithFeedback(text, button) {
    var done = function (ok) {
      if (ok) flashCopied(button);
      else window.alert("Could not copy to the clipboard. Select and copy manually.");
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

  Array.prototype.slice.call(document.querySelectorAll(".copy-btn")).forEach(function (button) {
    button.addEventListener("click", function () {
      var target = document.getElementById(button.getAttribute("data-copy"));
      copyWithFeedback(target ? target.textContent || "" : "", button);
    });
  });
})();
