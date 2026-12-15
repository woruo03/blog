// assets/js/reading-progress.js
// 零重排阅读进度条：优先交由 CSS Scroll-Driven Animations 驱动；降级模式支持 ResizeObserver、details 折叠与 BFCache pageshow 同步

import {
    getReducedMotionQuery,
    onDomReady,
    supportsScrollTimeline,
} from "./shared/top-layer.js";

function initReadingProgress() {
    if (supportsScrollTimeline(false)) {
        return;
    }

    const bar = document.getElementById("reading-progress");
    if (!bar) return;

    const reducedMotionMq = getReducedMotionQuery();
    let rafId = null;
    let lastRatio = -1;
    let active = false;
    let resizeObserver = null;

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
        if (!active || rafId !== null) return;
        rafId = window.requestAnimationFrame(updateReadingProgress);
    }

    function enable() {
        if (active) return;
        active = true;
        window.addEventListener("scroll", requestUpdate, { passive: true });
        window.addEventListener("resize", requestUpdate, { passive: true });
        window.addEventListener("pageshow", requestUpdate);
        document.addEventListener("toggle", requestUpdate, { capture: true });
        if (document.readyState !== "complete") {
            window.addEventListener("load", updateReadingProgress, {
                once: true,
            });
        }
        if ("ResizeObserver" in window && document.body) {
            resizeObserver = new ResizeObserver(requestUpdate);
            resizeObserver.observe(document.body);
        }
        requestUpdate();
    }

    function disable() {
        if (!active) return;
        active = false;
        window.removeEventListener("scroll", requestUpdate);
        window.removeEventListener("resize", requestUpdate);
        window.removeEventListener("pageshow", requestUpdate);
        document.removeEventListener("toggle", requestUpdate, {
            capture: true,
        });
        window.removeEventListener("load", updateReadingProgress);
        if (resizeObserver) {
            resizeObserver.disconnect();
            resizeObserver = null;
        }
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

    reducedMotionMq?.addEventListener?.("change", (event) => {
        if (event.matches) disable();
        else enable();
    });
}

onDomReady(initReadingProgress);
