// assets/js/scroll-to-top.js
// 覆写 Blowfish 原生非 passive 滚动监听：passive + rAF 节流、隐藏前安全移出焦点、平滑回顶不污染 URL 哈希

import { onDomReady, prefersReducedMotion } from "./shared/top-layer.js";

function initScrollToTop() {
    const container = document.getElementById("scroll-to-top");
    if (!container) return;

    container.classList.remove(
        "translate-y-4",
        "translate-y-0",
        "opacity-0",
        "opacity-100",
        "duration-200",
    );

    const link = container.querySelector("a");
    let lastVisible = null;
    let rafId = null;

    function applyVisibility(visible) {
        if (visible === lastVisible) return;
        lastVisible = visible;

        // 隐藏前先将焦点迁出，避免触发 aria-hidden/inert 后代仍持焦点的无障碍违规
        if (!visible && container.contains(document.activeElement)) {
            const skipLink = document.querySelector("#the-top a");
            if (skipLink) {
                skipLink.focus({ preventScroll: true });
            } else {
                document.activeElement?.blur?.();
            }
        }

        container.dataset.visible = visible ? "true" : "false";
        container.setAttribute("aria-hidden", String(!visible));
        container.inert = !visible;
    }

    function update() {
        rafId = null;
        const threshold = Math.max(240, window.innerHeight * 0.5);
        applyVisibility(window.scrollY > threshold);
    }

    function requestUpdate() {
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(update);
    }

    if (link) {
        link.addEventListener("click", (event) => {
            if (
                event.defaultPrevented ||
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
            ) {
                return;
            }
            event.preventDefault();
            window.scrollTo({
                top: 0,
                behavior: prefersReducedMotion() ? "auto" : "smooth",
            });
        });
    }

    window.addEventListener("scroll", requestUpdate, { passive: true });
    window.addEventListener("resize", requestUpdate, { passive: true });
    window.addEventListener("pageshow", requestUpdate);
    update();
}

onDomReady(initScrollToTop);
