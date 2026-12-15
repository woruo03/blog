// assets/js/appearance.js
// 主题外观与 Mermaid 配色同步（覆写主题脚本：避免首屏强制重排、防视图过渡竞态与 Mermaid <br> 换行丢失）
(function () {
  "use strict";

  const root = document.documentElement;
  const getTargetAppearance = () =>
    root.classList.contains("dark") ? "dark" : "light";

  const getSavedAppearance = () => {
    try {
      return localStorage.getItem("appearance");
    } catch (_) {
      return null;
    }
  };
  const setSavedAppearance = (value) => {
    try {
      localStorage.setItem("appearance", value);
    } catch (_) {}
  };
  const removeSavedAppearance = () => {
    try {
      localStorage.removeItem("appearance");
    } catch (_) {}
  };

  const updateMeta = () => {
    const body = document.body;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!body || !meta) return;
    const bg = getComputedStyle(body).backgroundColor;
    if (meta.getAttribute("content") !== bg) {
      meta.setAttribute("content", bg);
    }
  };

  // 遍历节点序列化 Mermaid 源码，保留 safeHTML 渲染的 <br> 节点为 <br/>，防止换肤重绘丢失多行标签
  const serializeMermaidSource = (el) => {
    let out = "";
    el.childNodes.forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        out += node.nodeValue || "";
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.tagName === "BR") {
          out += "<br/>";
        } else {
          out += serializeMermaidSource(node);
        }
      }
    });
    return out;
  };

  const restoreMermaidSource = (el, raw) => {
    const parts = String(raw || "").split(/<br\s*\/?>/i);
    const frag = document.createDocumentFragment();
    parts.forEach((part, idx) => {
      if (idx > 0) frag.appendChild(document.createElement("br"));
      if (part) frag.appendChild(document.createTextNode(part));
    });
    el.replaceChildren(frag);
  };

  let mermaidRendering = false;
  let mermaidPending = false;

  const updateMermaidTheme = () => {
    if (typeof window.mermaid === "undefined") return;
    const blocks = document.querySelectorAll("pre.mermaid");
    if (!blocks.length) return;

    if (mermaidRendering) {
      mermaidPending = true;
      return;
    }
    mermaidRendering = true;

    const isDark = root.classList.contains("dark");
    const lockedHeights = [];

    blocks.forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.height > 0) {
        el.style.minHeight = `${Math.ceil(rect.height)}px`;
        lockedHeights.push(el);
      }
      if (el.getAttribute("data-processed")) {
        el.removeAttribute("data-processed");
        restoreMermaidSource(el, el.getAttribute("data-graph") || "");
      } else if (!el.hasAttribute("data-graph")) {
        el.setAttribute("data-graph", serializeMermaidSource(el));
      }
    });

    if (isDark && typeof window.initMermaidDark === "function") {
      window.initMermaidDark();
    } else if (!isDark && typeof window.initMermaidLight === "function") {
      window.initMermaidLight();
    }

    const finish = () => {
      lockedHeights.forEach((el) => {
        el.style.minHeight = "";
      });
      mermaidRendering = false;
      if (mermaidPending) {
        mermaidPending = false;
        updateMermaidTheme();
      }
    };

    try {
      Promise.resolve(window.mermaid.run()).catch(() => {}).finally(finish);
    } catch (_) {
      finish();
    }
  };

  window.updateMermaidTheme = updateMermaidTheme;

  {{- if and (.Site.Params.Logo) (.Site.Params.SecondaryLogo) }}
  {{- $primaryLogo := resources.Get .Site.Params.Logo }}
  {{- $secondaryLogo := resources.Get .Site.Params.SecondaryLogo }}
  {{- if and ($primaryLogo) ($secondaryLogo) }}
  const updateLogo = (targetAppearance) => {
    const isPrimary = targetAppearance === "{{ .Site.Params.DefaultAppearance }}";
    const targetLogoPath = isPrimary
      ? "{{ $primaryLogo.RelPermalink }}"
      : "{{ $secondaryLogo.RelPermalink }}";
    document.querySelectorAll("img.logo").forEach((elem) => {
      elem.setAttribute("src", targetLogoPath);
    });

    {{- if eq $primaryLogo.MediaType.SubType "svg" }}
    const targetContent = isPrimary
      ? `{{ $primaryLogo.Content | safeHTML }}`
      : `{{ $secondaryLogo.Content | safeHTML }}`;
    document.querySelectorAll("span.logo").forEach((container) => {
      container.innerHTML = targetContent;
    });
    {{- end }}
  };
  {{- else }}
  const updateLogo = null;
  {{- end }}
  {{- else }}
  const updateLogo = null;
  {{- end }}

  const sitePreference = root.getAttribute("data-default-appearance");
  const autoAppearance = root.getAttribute("data-auto-appearance") === "true";
  const colorSchemeMq =
    window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)");
  const reducedMotionMq =
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");

  let transitionSeq = 0;
  let activeTransition = null;
  let pendingIsDark = null;

  const cancelPendingTransition = () => {
    transitionSeq += 1;
    pendingIsDark = null;
    if (activeTransition?.skipTransition) {
      try {
        activeTransition.skipTransition();
      } catch (_) {}
    }
    activeTransition = null;
  };

  const withViewTransition = (mutateDom, afterTransition) => {
    const seq = ++transitionSeq;
    if (activeTransition?.skipTransition) {
      try {
        activeTransition.skipTransition();
      } catch (_) {}
    }
    activeTransition = null;

    const runAfter = () => {
      if (seq === transitionSeq) afterTransition?.();
    };
    const canTransition =
      typeof document.startViewTransition === "function" &&
      !document.hidden &&
      !(reducedMotionMq && reducedMotionMq.matches);
    if (!canTransition) {
      mutateDom();
      runAfter();
      return;
    }
    try {
      // skipTransition 仅跳过动画但仍会执行已入队的更新回调，必须校验 seq 防止旧主题覆写新状态
      const transition = document.startViewTransition(() => {
        if (seq !== transitionSeq) return;
        mutateDom();
      });
      activeTransition = transition;
      transition.ready?.catch(() => {});
      transition.finished
        ?.catch(() => {})
        .finally(() => {
          if (activeTransition === transition) activeTransition = null;
          runAfter();
        });
    } catch (_) {
      if (seq === transitionSeq) {
        mutateDom();
        runAfter();
      }
    }
  };

  const computePreferredDark = (userPreference) =>
    userPreference === "dark" ||
    (userPreference !== "light" &&
      (autoAppearance && colorSchemeMq
        ? colorSchemeMq.matches
        : sitePreference === "dark"));

  const initialSaved = getSavedAppearance();
  root.classList.toggle("dark", computePreferredDark(initialSaved));

  const afterFirstPaint = (fn) => {
    requestAnimationFrame(() => setTimeout(fn, 0));
  };

  let syncAppearanceTooltip = null;

  const syncAppearanceUI = (includeMeta = true) => {
    const current = getTargetAppearance();
    if (includeMeta) updateMeta();
    updateMermaidTheme();
    syncAppearanceTooltip?.(current);
    updateLogo?.(current);
  };

  if (autoAppearance && colorSchemeMq?.addEventListener) {
    colorSchemeMq.addEventListener("change", (event) => {
      if (getSavedAppearance() !== null) return;
      cancelPendingTransition();
      root.classList.toggle("dark", event.matches);
      syncAppearanceUI();
    });
  }

  window.addEventListener("storage", (event) => {
    if (event.key !== "appearance" && event.key !== null) return;
    cancelPendingTransition();
    const saved = event.key === "appearance" ? event.newValue : null;
    root.classList.toggle("dark", computePreferredDark(saved));
    syncAppearanceUI();
  });

  window.addEventListener("bf:color-scheme-change", () => {
    updateMeta();
    // 暗色模式 Mermaid 使用固定 dark 主题，不依赖 CSS 色板变量，避免无意义销毁重绘
    if (!root.classList.contains("dark")) {
      updateMermaidTheme();
    }
  });

  const initSwitchers = () => {
    const switcher = document.getElementById("appearance-switcher");
    const switcherMobile = document.getElementById("appearance-switcher-mobile");
    const darkLabel = {{ i18n "footer.dark_appearance" | jsonify }};
    const lightLabel = {{ i18n "footer.light_appearance" | jsonify }};

    syncAppearanceTooltip = (targetAppearance) => {
      const label = targetAppearance === "dark" ? lightLabel : darkLabel;
      [switcher, switcherMobile].forEach((btn) => {
        if (!btn) return;
        btn.setAttribute("aria-label", label);
        if (
          btn.hasAttribute("data-tooltip") ||
          btn.classList.contains("t-tt-trigger")
        ) {
          btn.setAttribute("data-tooltip", label);
          if (btn.hasAttribute("title")) btn.removeAttribute("title");
        } else {
          btn.setAttribute("title", label);
        }
      });
    };

    syncAppearanceUI(false);
    afterFirstPaint(updateMeta);

    const applyInteractiveAppearance = (nextIsDark) => {
      pendingIsDark = nextIsDark;
      withViewTransition(
        () => {
          pendingIsDark = null;
          root.classList.toggle("dark", nextIsDark);
          const current = getTargetAppearance();
          syncAppearanceTooltip?.(current);
          updateLogo?.(current);
        },
        () => {
          updateMeta();
          updateMermaidTheme();
        },
      );
    };

    const bindSwitcher = (btn) => {
      if (!btn) return;
      btn.addEventListener("click", () => {
        const currentIsDark =
          pendingIsDark !== null
            ? pendingIsDark
            : root.classList.contains("dark");
        const nextIsDark = !currentIsDark;
        const target = nextIsDark ? "dark" : "light";
        if (
          autoAppearance &&
          colorSchemeMq &&
          nextIsDark === colorSchemeMq.matches
        ) {
          removeSavedAppearance();
        } else {
          setSavedAppearance(target);
        }
        applyInteractiveAppearance(nextIsDark);
      });
      btn.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        removeSavedAppearance();
        applyInteractiveAppearance(computePreferredDark(null));
      });
    };

    bindSwitcher(switcher);
    bindSwitcher(switcherMobile);
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initSwitchers, { once: true });
  } else {
    initSwitchers();
  }
})();
