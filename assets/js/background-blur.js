// assets/js/background-blur.js
// 顶栏与背景模糊的高性能平滑透明度控制（支持 data-blur-target 声明式发现与旧 script[data-blur-id] 兼容，含 rAF 清理与 pageshow 同步）

import {
    getReducedMotionQuery,
    onDomReady,
    supportsScrollTimeline,
} from "./shared/top-layer.js";

function readInitialDisableBlur() {
    const attr = document.documentElement.dataset.disableBlur;
    if (attr === "true" || attr === "false") {
        return attr === "true";
    }
    try {
        const settings = JSON.parse(
            localStorage.getItem("a11ySettings") || "{}",
        );
        return Boolean(settings.disableBlur);
    } catch (_) {
        return false;
    }
}

function initBlurManager() {
    if (!window.__bfBlurManager) {
        const activeHandlers = new Map();
        const registeredConfigs = new Map();
        const hasScrollTimeline = supportsScrollTimeline(true);
        const reducedMotionMq = getReducedMotionQuery();

        function teardownTarget(targetId) {
            const prev = activeHandlers.get(targetId);
            if (prev?.cleanup) {
                prev.cleanup();
            }
            activeHandlers.delete(targetId);
        }

        function setBackgroundBlur(
            targetId,
            scrollDivisor = 300,
            disableBlur = false,
            isMenuBlur = false,
        ) {
            if (!targetId) return;

            const blurElement = document.getElementById(targetId);
            if (!blurElement) return;

            const safeDivisor =
                Number.isFinite(scrollDivisor) && scrollDivisor > 0
                    ? scrollDivisor
                    : 300;
            const reduced = Boolean(reducedMotionMq?.matches);
            registeredConfigs.set(targetId, {
                scrollDivisor: safeDivisor,
                isMenuBlur: Boolean(isMenuBlur),
            });

            const stateKey = `${safeDivisor}|${Boolean(disableBlur)}|${Boolean(isMenuBlur)}|${reduced}`;
            const prev = activeHandlers.get(targetId);
            if (prev && prev.key === stateKey) return;

            teardownTarget(targetId);

            if (disableBlur && !isMenuBlur) {
                blurElement.style.display = "none";
                blurElement.style.opacity = "0";
                activeHandlers.set(targetId, { cleanup: null, key: stateKey });
                return;
            }

            if (blurElement.style.display !== "") {
                blurElement.style.display = "";
            }

            if (isMenuBlur && (hasScrollTimeline || reduced)) {
                if (blurElement.style.opacity !== "") {
                    blurElement.style.opacity = "";
                }
                activeHandlers.set(targetId, { cleanup: null, key: stateKey });
                return;
            }

            let lastOpacity = -1;
            let rafId = null;
            const updateBlur = () => {
                rafId = null;
                const scroll =
                    window.scrollY ?? document.documentElement.scrollTop ?? 0;
                const opacity = Math.min(1, Math.max(0, scroll / safeDivisor));
                const rounded = Math.round(opacity * 100) / 100;
                if (rounded !== lastOpacity) {
                    blurElement.style.opacity = String(rounded);
                    lastOpacity = rounded;
                }
            };

            const requestBlurUpdate = () => {
                if (rafId !== null) return;
                rafId = window.requestAnimationFrame(updateBlur);
            };

            const onPageShow = () => {
                lastOpacity = -1;
                requestBlurUpdate();
            };

            const cleanup = () => {
                window.removeEventListener("scroll", requestBlurUpdate);
                window.removeEventListener("pageshow", onPageShow);
                if (rafId !== null) {
                    window.cancelAnimationFrame(rafId);
                    rafId = null;
                }
            };

            activeHandlers.set(targetId, { cleanup, key: stateKey });
            window.addEventListener("scroll", requestBlurUpdate, {
                passive: true,
            });
            window.addEventListener("pageshow", onPageShow);
            requestBlurUpdate();
        }

        function setBackgroundBlurDisabled(disabled) {
            registeredConfigs.forEach((cfg, targetId) => {
                setBackgroundBlur(
                    targetId,
                    cfg.scrollDivisor,
                    disabled,
                    cfg.isMenuBlur,
                );
            });
        }

        function bindTargetElement(el) {
            if (!el || !el.id || el.dataset.bfBlurBound === "true") return;
            el.dataset.bfBlurBound = "true";
            const defaultDivisor = el.id === "menu-blur" ? 80 : 300;
            const scrollDivisor = Number(
                el.dataset.scrollDivisor || defaultDivisor,
            );
            setBackgroundBlur(
                el.id,
                scrollDivisor,
                readInitialDisableBlur(),
                el.id === "menu-blur",
            );
        }

        function bindScriptTag(script) {
            if (!script || script.dataset.bfBlurBound === "true") return;
            const targetId = script.getAttribute("data-blur-id");
            if (!targetId) return;
            script.dataset.bfBlurBound = "true";
            const defaultDivisor = targetId === "menu-blur" ? 80 : 300;
            const scrollDivisor = Number(
                script.getAttribute("data-scroll-divisor") || defaultDivisor,
            );
            setBackgroundBlur(
                targetId,
                scrollDivisor,
                readInitialDisableBlur(),
                targetId === "menu-blur",
            );
        }

        if (reducedMotionMq?.addEventListener) {
            reducedMotionMq.addEventListener("change", () => {
                const disabled = readInitialDisableBlur();
                registeredConfigs.forEach((cfg, targetId) => {
                    if (cfg.isMenuBlur) {
                        setBackgroundBlur(
                            targetId,
                            cfg.scrollDivisor,
                            disabled,
                            true,
                        );
                    }
                });
            });
        }

        window.setBackgroundBlur = setBackgroundBlur;
        window.setBackgroundBlurDisabled = setBackgroundBlurDisabled;
        window.__bfBlurManager = { bindTargetElement, bindScriptTag };
    }

    document
        .querySelectorAll('[data-blur-target="true"]')
        .forEach(window.__bfBlurManager.bindTargetElement);

    document
        .querySelectorAll("script[data-blur-id]")
        .forEach(window.__bfBlurManager.bindScriptTag);
}

onDomReady(initBlurManager);
