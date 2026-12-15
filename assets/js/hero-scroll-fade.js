// assets/js/hero-scroll-fade.js
// 优先交由 CSS Scroll-Driven Animation 驱动（同步 --bf-hero-fade-dist），仅对不支持该特性的浏览器提供 rAF 降级，并在减弱动效下停用

import {
    getReducedMotionQuery,
    onDomReady,
    supportsScrollTimeline,
} from "./shared/top-layer.js";

function initHeroScrollFade() {
    const legacyScript = document.querySelector("script[data-hero-id]");
    const target =
        document.querySelector('#hero-background[data-scroll-fade="true"]') ||
        (legacyScript
            ? document.getElementById(legacyScript.getAttribute("data-hero-id"))
            : null);
    if (!target) return;

    const rawDistance = Number(
        target.dataset.fadeDistance ||
            legacyScript?.getAttribute("data-fade-distance"),
    );
    const distance =
        Number.isFinite(rawDistance) && rawDistance > 0 ? rawDistance : 500;

    target.style.setProperty("--bf-hero-fade-dist", `${distance}px`);

    if (supportsScrollTimeline(true)) {
        return;
    }

    const reducedMotionMq = getReducedMotionQuery();
    let rafId = null;
    let lastOpacity = -1;
    let active = false;

    const update = () => {
        rafId = null;
        if (!active || document.documentElement.dataset.heroBg === "off") {
            return;
        }

        const scrollY =
            window.scrollY ?? document.documentElement.scrollTop ?? 0;
        const opacity = Math.max(0, 1 - scrollY / distance);
        const rounded = Math.round(opacity * 100) / 100;

        if (rounded !== lastOpacity) {
            target.style.opacity = String(rounded);
            target.style.visibility = rounded === 0 ? "hidden" : "visible";
            lastOpacity = rounded;
        }
    };

    const requestUpdate = () => {
        if (!active || rafId !== null) return;
        rafId = window.requestAnimationFrame(update);
    };

    const onRefresh = () => {
        if (!active) return;
        lastOpacity = -1;
        if (rafId !== null) {
            window.cancelAnimationFrame(rafId);
            rafId = null;
        }
        update();
    };

    const enable = () => {
        if (active) return;
        active = true;
        lastOpacity = -1;
        window.addEventListener("scroll", requestUpdate, { passive: true });
        window.addEventListener("pageshow", onRefresh);
        window.addEventListener("bf:hero-settings-change", onRefresh);
        requestUpdate();
    };

    const disable = () => {
        if (!active) return;
        active = false;
        window.removeEventListener("scroll", requestUpdate);
        window.removeEventListener("pageshow", onRefresh);
        window.removeEventListener("bf:hero-settings-change", onRefresh);
        if (rafId !== null) {
            window.cancelAnimationFrame(rafId);
            rafId = null;
        }
        lastOpacity = -1;
        target.style.opacity = "";
        target.style.visibility = "";
    };

    if (!reducedMotionMq?.matches) {
        enable();
    }

    reducedMotionMq?.addEventListener?.("change", (event) => {
        if (event.matches) disable();
        else enable();
    });
}

onDomReady(initHeroScrollFade);
