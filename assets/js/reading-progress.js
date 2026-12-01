// assets/js/reading-progress.js
// 零重排阅读进度条：优先交由 CSS Scroll-Driven Animations 驱动；仅在不支持的旧浏览器中降级为 rAF + scaleX
(function () {
    "use strict";

    if (
        typeof CSS !== "undefined" &&
        typeof CSS.supports === "function" &&
        CSS.supports("animation-timeline", "scroll()")
    ) {
        return;
    }

    const reducedMotionMq =
        window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)");

    function init() {
        const bar = document.getElementById("reading-progress");
        if (!bar) return;

        let rafId = null;
        let lastRatio = -1;
        let active = false;

        function updateReadingProgress() {
            rafId = null;
            if (!active) return;
            const scrollable =
                document.documentElement.scrollHeight - window.innerHeight;
            const ratio =
                scrollable > 0
                    ? Math.min(1, Math.max(0, window.scrollY / scrollable))
                    : 0;
            const rounded = Math.round(ratio * 1000) / 1000;
            if (rounded !== lastRatio) {
                lastRatio = rounded;
                bar.style.transform = `scaleX(${rounded})`;
            }
        }

        function requestUpdate() {
            if (rafId !== null) return;
            rafId = window.requestAnimationFrame(updateReadingProgress);
        }

        function enable() {
            if (active) return;
            active = true;
            window.addEventListener("scroll", requestUpdate, { passive: true });
            window.addEventListener("resize", requestUpdate, { passive: true });
            if (document.readyState !== "complete") {
                window.addEventListener("load", updateReadingProgress, {
                    once: true,
                });
            }
            requestUpdate();
        }

        function disable() {
            if (!active) return;
            active = false;
            window.removeEventListener("scroll", requestUpdate);
            window.removeEventListener("resize", requestUpdate);
            window.removeEventListener("load", updateReadingProgress);
            if (rafId !== null) {
                window.cancelAnimationFrame(rafId);
                rafId = null;
            }
            lastRatio = -1;
            bar.style.transform = "scaleX(0)";
        }

        if (!reducedMotionMq?.matches) {
            enable();
        }

        if (reducedMotionMq?.addEventListener) {
            reducedMotionMq.addEventListener("change", (event) => {
                if (event.matches) disable();
                else enable();
            });
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init, { once: true });
    } else {
        init();
    }
})();
