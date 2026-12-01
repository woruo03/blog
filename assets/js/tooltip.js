// assets/js/tooltip.js
// 共享旅行提示气泡引擎 (transitions-dev 17-tooltip)
// 自动增强页面内所有 .t-tt-group 中的 .t-tt-trigger[data-tooltip]（支持顶栏 bottom 与正文分享栏 top）
(function () {
    "use strict";

    const finePointerMq =
        typeof window.matchMedia === "function"
            ? window.matchMedia("(hover: hover) and (pointer: fine)")
            : null;
    const hideAllCallbacks = new Set();

    function isFinePointer() {
        return finePointerMq ? finePointerMq.matches : true;
    }

    function isFocusVisible(el) {
        try {
            return el.matches(":focus-visible");
        } catch (_) {
            return true;
        }
    }

    function shouldSuppress(trigger) {
        if (!trigger) return true;
        if (
            trigger.hasAttribute("data-copied") ||
            trigger.hasAttribute("data-failed")
        ) {
            return true;
        }
        const label = trigger.getAttribute("data-tooltip");
        return !label || !label.trim();
    }

    function normalizeTriggerTitle(trigger) {
        if (!trigger.hasAttribute("title")) return;
        if (!trigger.hasAttribute("data-tooltip")) {
            const title = trigger.getAttribute("title");
            if (title) trigger.setAttribute("data-tooltip", title);
        }
        trigger.removeAttribute("title");
    }

    function enhanceGroup(group) {
        if (!group || group.dataset.bfTooltipBound === "true") return;
        group.dataset.bfTooltipBound = "true";

        let tip = group.querySelector(":scope > .t-tt");
        if (!tip) {
            tip = document.createElement("span");
            tip.className = "t-tt";
            group.appendChild(tip);
        }
        tip.setAttribute("aria-hidden", "true");
        tip.setAttribute("data-show", "false");

        let text = tip.querySelector(".t-tt-text");
        if (!text) {
            text = document.createElement("span");
            text.className = "t-tt-text";
            tip.appendChild(text);
        }

        group.querySelectorAll(".t-tt-trigger").forEach(normalizeTriggerTitle);

        let activeTrigger = null;

        function hide() {
            activeTrigger = null;
            if (tip.getAttribute("data-show") !== "false") {
                tip.setAttribute("data-show", "false");
            }
        }

        hideAllCallbacks.add(hide);

        function place(trigger) {
            if (shouldSuppress(trigger)) {
                hide();
                return;
            }
            normalizeTriggerTitle(trigger);

            const label = trigger.getAttribute("data-tooltip") || "";
            const showing = tip.getAttribute("data-show") === "true";
            activeTrigger = trigger;
            text.textContent = label;

            const cs = getComputedStyle(tip);
            const padX =
                (parseFloat(cs.paddingLeft) || 0) +
                (parseFloat(cs.paddingRight) || 0) +
                (parseFloat(cs.borderLeftWidth) || 0) +
                (parseFloat(cs.borderRightWidth) || 0);
            const scale = parseFloat(cs.scale) || 1;
            const textWidth = Math.max(
                text.scrollWidth,
                text.getBoundingClientRect().width / scale,
            );
            const width = Math.ceil(textWidth + padX);

            const g = group.getBoundingClientRect();
            const r = trigger.getBoundingClientRect();
            const vw =
                document.documentElement.clientWidth || window.innerWidth;
            const rawX = r.left - g.left + r.width / 2 - width / 2;
            const minX = 8 - g.left;
            const maxX = Math.max(minX, vw - 8 - width - g.left);
            const x = Math.round(Math.max(minX, Math.min(maxX, rawX)));

            const isBottom =
                group.getAttribute("data-tt-placement") === "bottom";
            const y = Math.round(
                isBottom ? r.bottom - g.bottom : r.top - g.top,
            );

            if (!showing) tip.style.transition = "none";
            tip.style.width = `${width}px`;
            tip.style.setProperty("--tt-x", `${x}px`);
            tip.style.setProperty("--tt-y", `${y}px`);
            if (!showing) {
                void tip.offsetWidth;
                tip.style.transition = "";
            }
            tip.setAttribute("data-show", "true");
        }

        group.addEventListener("pointerover", (event) => {
            if (event.pointerType === "touch" || !isFinePointer()) return;
            const trigger = event.target?.closest?.(".t-tt-trigger");
            if (!trigger || !group.contains(trigger)) return;
            if (
                trigger !== activeTrigger ||
                tip.getAttribute("data-show") !== "true"
            ) {
                place(trigger);
            }
        });

        group.addEventListener("pointerleave", hide);

        group.addEventListener("focusin", (event) => {
            const trigger = event.target?.closest?.(".t-tt-trigger");
            if (
                !trigger ||
                !group.contains(trigger) ||
                !isFocusVisible(trigger)
            ) {
                hide();
                return;
            }
            place(trigger);
        });

        group.addEventListener("focusout", (event) => {
            if (!event.relatedTarget || !group.contains(event.relatedTarget)) {
                hide();
            }
        });

        group.addEventListener("click", (event) => {
            const trigger = event.target?.closest?.(".t-tt-trigger");
            if (!trigger || !group.contains(trigger)) return;
            if (
                trigger.tagName === "A" ||
                trigger.hasAttribute("popovertarget") ||
                trigger.hasAttribute("aria-haspopup") ||
                trigger.id === "search-button"
            ) {
                hide();
            }
        });

        new MutationObserver((mutations) => {
            let activeMutated = false;
            for (const m of mutations) {
                const target = m.target;
                if (
                    m.attributeName === "title" &&
                    target instanceof Element &&
                    target.classList.contains("t-tt-trigger")
                ) {
                    normalizeTriggerTitle(target);
                }
                if (target === activeTrigger) {
                    activeMutated = true;
                }
            }
            if (activeMutated && activeTrigger) {
                if (shouldSuppress(activeTrigger)) {
                    hide();
                } else if (tip.getAttribute("data-show") === "true") {
                    place(activeTrigger);
                }
            }
        }).observe(group, {
            subtree: true,
            attributes: true,
            attributeFilter: ["data-tooltip", "data-copied", "data-failed", "title"],
        });
    }

    function hideAll() {
        hideAllCallbacks.forEach((fn) => fn());
    }

    function init() {
        const groups = document.querySelectorAll(".t-tt-group");
        if (!groups.length) return;
        groups.forEach(enhanceGroup);

        document.addEventListener("keydown", (event) => {
            if (event.key === "Escape") hideAll();
        });
        document.addEventListener("visibilitychange", () => {
            if (document.hidden) hideAll();
        });
        window.addEventListener("scroll", hideAll, { passive: true });
        window.addEventListener("resize", hideAll, { passive: true });
        window.addEventListener("blur", hideAll);
        window.addEventListener("pagehide", hideAll);
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init, { once: true });
    } else {
        init();
    }
})();
