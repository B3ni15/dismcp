/* mcp.devbeni.lol docs — copy buttons and sidebar scrollspy. No storage, no tracking. */
(function () {
  "use strict";

  /* ---------- Copy buttons for code blocks ---------- */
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

  function flash(button, text) {
    var original = button.getAttribute("data-label") || button.textContent;
    button.setAttribute("data-label", original);
    button.textContent = text || "Copied";
    window.setTimeout(function () {
      button.textContent = original;
    }, 1600);
  }

  var blocks = document.querySelectorAll(".doc-content pre");
  Array.prototype.forEach.call(blocks, function (pre) {
    if (pre.classList.contains("diagram")) return;
    if (pre.parentElement && pre.parentElement.classList.contains("code-block")) return;
    var wrapper = document.createElement("div");
    wrapper.className = "code-block";
    pre.parentNode.insertBefore(wrapper, pre);
    wrapper.appendChild(pre);

    var button = document.createElement("button");
    button.type = "button";
    button.className = "copy-code";
    button.textContent = "Copy";
    button.setAttribute("aria-label", "Copy code block");
    button.addEventListener("click", function () {
      var text = pre.textContent || "";
      var done = function (ok) {
        if (ok) {
          flash(button, "Copied");
        } else {
          flash(button, "Press Ctrl+C");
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
    });
    wrapper.appendChild(button);
  });

  /* ---------- Sidebar scrollspy ---------- */
  var links = Array.prototype.slice.call(
    document.querySelectorAll('.doc-sidebar a[href^="#"]'),
  );
  var entries = [];
  links.forEach(function (link) {
    var id = decodeURIComponent(link.getAttribute("href").slice(1));
    var target = id ? document.getElementById(id) : null;
    if (target) entries.push({ id: id, link: link, target: target });
  });

  if (entries.length === 0) return;

  function setActive(id) {
    entries.forEach(function (entry) {
      var active = entry.id === id;
      entry.link.classList.toggle("is-active", active);
      if (active) {
        entry.link.setAttribute("aria-current", "location");
      } else {
        entry.link.removeAttribute("aria-current");
      }
    });
  }

  var ticking = false;

  function update() {
    ticking = false;
    var threshold = 130;
    var doc = document.documentElement;
    var atBottom = window.innerHeight + window.scrollY >= doc.scrollHeight - 4;
    var current = entries[0].id;
    if (atBottom) {
      current = entries[entries.length - 1].id;
    } else {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].target.getBoundingClientRect().top <= threshold) {
          current = entries[i].id;
        }
      }
    }
    setActive(current);
  }

  function onScroll() {
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(update);
    }
  }

  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
  entries.forEach(function (entry) {
    entry.link.addEventListener("click", function () {
      setActive(entry.id);
    });
  });
  update();
})();
