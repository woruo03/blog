// assets/js/zen-mode-sync.js
// 完整专注阅读模式引擎：接管原主题 zen-mode.js（修复 scrollY 缺失）、零 CLS 根属性同步、无障碍状态与设置面板双向联动

import { onDomReady, prefersReducedMotion } from "./shared/top-layer.js";

function applyZenDomClasses(enable) {
    const body = document.body;
    const header = document.getElementById("single_header");
    const articleContent = document.querySelector(".article-content");
    if (!body || !header || !articleContent) return;

    const articleFooter =
        document.querySelector("article > footer") ||
        document.querySelector("footer");
    const tocRight = document.querySelector(".toc-right");
    const tocInside = document.querySelector(".toc-inside");

    body.classList.toggle("zen-mode-enable", enable);
    document.documentElement.dataset.zenMode = enable ? "true" : "false";

    if (tocRight) tocRight.classList.toggle("lg:block", !enable);
    if (tocInside) tocInside.classList.toggle("lg:hidden", !enable);

    articleContent.classList.toggle("max-w-fit", enable);
    articleContent.classList.toggle("max-w-prose", !enable);

    header.classList.toggle("max-w-full", enable);
    header.classList.toggle("max-w-prose", !enable);

    if (articleFooter) {
        articleFooter.classList.toggle("max-w-full", enable);
        articleFooter.classList.toggle("max-w-prose", !enable);
    }
}

function toggleZenMode(
    btn,
    { scrollToHeader = true, force = undefined } = {},
) {
    const body = document.body;
    const header = document.getElementById("single_header");
    const articleContent = document.querySelector(".article-content");
    if (!body || !header || !articleContent) return;

    const current = body.classList.contains("zen-mode-enable");
    const next = typeof force === "boolean" ? force : !current;
    applyZenDomClasses(next);

    const targetBtn = btn || document.getElementById("zen-mode-button");
    if (targetBtn) {
        targetBtn.setAttribute("aria-pressed", String(next));
        const hoverTitle = targetBtn.getAttribute(
            next ? "data-title-i18n-enable" : "data-title-i18n-disable",
        );
        if (hoverTitle) {
            targetBtn.setAttribute("title", hoverTitle);
        }
    }

    if (scrollToHeader) {
        const behavior = prefersReducedMotion() ? "auto" : "smooth";
        if (next) {
            const targetTop = Math.max(
                0,
                header.getBoundingClientRect().top + window.scrollY - 90,
            );
            window.scrollTo({ left: window.scrollX, top: targetTop, behavior });
        } else {
            window.scrollTo({ left: window.scrollX, top: 0, behavior });
        }
    }
}

window._toggleZenMode = toggleZenMode;

function initZenModeSync() {
    const body = document.body;
    const header = document.getElementById("single_header");
    const articleContent = document.querySelector(".article-content");
    if (!body || !header || !articleContent) return;

    const btn = document.getElementById("zen-mode-button");

    function syncButtonAndPanel(isZen) {
        if (btn) {
            btn.setAttribute("aria-pressed", String(isZen));
            // 保持静态 aria-label 不与 aria-pressed 冲突，仅更新视觉悬停 title
            const hoverTitle = btn.getAttribute(
                isZen ? "data-title-i18n-enable" : "data-title-i18n-disable",
            );
            if (hoverTitle) {
                btn.setAttribute("title", hoverTitle);
            }
        }
        if (
            window.A11yPanel &&
            typeof window.A11yPanel.getSettings === "function" &&
            typeof window.A11yPanel.updateSetting === "function"
        ) {
            if (Boolean(window.A11yPanel.getSettings().zenMode) !== isZen) {
                window.A11yPanel.updateSetting("zenMode", isZen);
            }
        } else {
            const cb = document.getElementById("zen-mode");
            if (cb && cb.type === "checkbox") cb.checked = isZen;
        }
    }

    if (btn && btn.dataset.bfZenBound !== "true") {
        btn.dataset.bfZenBound = "true";
        btn.addEventListener("click", (event) => {
            event.preventDefault();
            toggleZenMode(btn, { scrollToHeader: true });
        });
    }

    // 启动即同步：兼容 boot-script.html 首帧预写入的 data-zen-mode="true" 与外部提前写入的 zen-mode-enable
    const initialZen =
        document.documentElement.dataset.zenMode === "true" ||
        body.classList.contains("zen-mode-enable");
    if (initialZen) {
        applyZenDomClasses(true);
    }
    syncButtonAndPanel(initialZen);

    let prevIsZen = initialZen;
    new MutationObserver(() => {
        const isZen = body.classList.contains("zen-mode-enable");
        if (isZen === prevIsZen) return;
        prevIsZen = isZen;
        document.documentElement.dataset.zenMode = isZen ? "true" : "false";
        syncButtonAndPanel(isZen);
    }).observe(body, {
        attributes: true,
        attributeFilter: ["class"],
    });
}

onDomReady(initZenModeSync);
