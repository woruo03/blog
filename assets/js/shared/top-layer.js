// assets/js/shared/top-layer.js
// 共享顶层弹窗工具、媒体特性探测与 DOM 通用辅助（供 search.js、a11y/*、mobile-menu-trap.js 及滚动脚本复用）

const reducedMotionMq =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

export function onDomReady(fn) {
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", fn, { once: true });
    } else {
        fn();
    }
}

export function prefersReducedMotion() {
    return Boolean(reducedMotionMq?.matches);
}

export function getReducedMotionQuery() {
    return reducedMotionMq;
}

export function safeDecode(str) {
    if (!str) return "";
    try {
        return decodeURIComponent(str);
    } catch (_) {
        return str;
    }
}

export function supportsScrollTimeline(requireRange = true) {
    if (typeof window.CSS?.supports !== "function") return false;
    return requireRange
        ? window.CSS.supports(
              "(animation-timeline: scroll()) and (animation-range: 0% 100%)",
          )
        : window.CSS.supports("animation-timeline", "scroll()");
}

let supportsDisplayTransition;

// 惰性探测浏览器是否真正支持 display 离散过渡（避免 Firefox 129+ bug 1882408 假阳性）
export function canTransitionDisplay() {
    if (supportsDisplayTransition !== undefined) {
        return supportsDisplayTransition;
    }
    if (
        !window.CSS?.supports?.("transition-behavior", "allow-discrete") ||
        !document.body
    ) {
        return false;
    }
    const probe = document.createElement("div");
    probe.style.cssText =
        "transition: display 1s allow-discrete !important; display: block;";
    document.body.appendChild(probe);
    window.getComputedStyle(probe).display;
    probe.style.display = "none";
    supportsDisplayTransition =
        window.getComputedStyle(probe).display === "block";
    probe.remove();
    return supportsDisplayTransition;
}

export function supportsTopLayerExit() {
    return (
        Boolean(window.CSS?.supports?.("overlay", "auto")) &&
        canTransitionDisplay()
    );
}

export const supportsPopover =
    typeof HTMLElement !== "undefined" &&
    Object.hasOwn(HTMLElement.prototype, "popover");

export function closePanelImmediate(panel, { isPopover = false } = {}) {
    panel.removeAttribute("data-closing");
    if (isPopover && supportsPopover) {
        if (panel.matches(":popover-open")) panel.hidePopover();
    } else if (panel.open) {
        panel.close();
    }
}

export async function closeTopLayer(
    panel,
    { isPopover = false, timeoutMs = 400 } = {},
) {
    const currentlyOpen =
        isPopover && supportsPopover
            ? panel.matches(":popover-open")
            : Boolean(panel.open);
    if (!currentlyOpen) return;

    if (supportsTopLayerExit()) {
        closePanelImmediate(panel, { isPopover });
        return;
    }

    if (panel.hasAttribute("data-closing")) return;
    panel.setAttribute("data-closing", "");

    // getAnimations() 直接返回目标元素及其 ::backdrop 动画，无需遍历整个子树
    const animations =
        typeof panel.getAnimations === "function" ? panel.getAnimations() : [];

    if (animations.length > 0) {
        await Promise.race([
            Promise.allSettled(animations.map((anim) => anim.finished)),
            new Promise((resolve) => window.setTimeout(resolve, timeoutMs)),
        ]);
    }

    // 若用户在离场途中重新打开了面板，则中止关闭
    if (!panel.hasAttribute("data-closing")) return;
    closePanelImmediate(panel, { isPopover });
}

// 为不支持 <dialog closedby="any"> 的浏览器（如 Safari）提供按下+抬起均在外部才关闭的轻关闭降级
export function bindLightDismissFallback(
    dialog,
    onDismiss,
    { shouldHandle = () => Boolean(dialog.open) } = {},
) {
    if ("closedBy" in HTMLDialogElement.prototype) return;

    let pressedOutside = false;
    const isOutside = (event) => {
        const rect = dialog.getBoundingClientRect();
        return (
            event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom
        );
    };

    dialog.addEventListener("pointerdown", (event) => {
        pressedOutside =
            shouldHandle() &&
            event.isPrimary &&
            (event.pointerType !== "mouse" || event.button === 0) &&
            event.target === dialog &&
            isOutside(event);
    });
    dialog.addEventListener("pointerup", (event) => {
        const wasPressedOutside = pressedOutside;
        pressedOutside = false;
        if (
            wasPressedOutside &&
            shouldHandle() &&
            event.isPrimary &&
            (event.pointerType !== "mouse" || event.button === 0) &&
            event.target === dialog &&
            isOutside(event)
        ) {
            onDismiss();
        }
    });
    dialog.addEventListener("pointercancel", () => {
        pressedOutside = false;
    });
    dialog.addEventListener("close", () => {
        pressedOutside = false;
    });
}

// 统一关闭移动端下拉菜单，并通知 mobile-menu-trap 立即解除页面 inert
export function closeMobileMenuIfOpen({ restoreFocus = false } = {}) {
    const menuToggle = document.getElementById("mobile-menu-toggle");
    if (!menuToggle || !menuToggle.checked) return false;
    menuToggle.checked = false;
    document
        .querySelectorAll(
            'label[role="button"][for="mobile-menu-toggle"]:not(.bf-mobile-menu-close)',
        )
        .forEach((label) => {
            if (label.closest('[role="dialog"]')) return;
            label.setAttribute("aria-expanded", "false");
        });
    window.dispatchEvent(
        new CustomEvent("bf:mobile-menu-closed", {
            detail: { restoreFocus },
        }),
    );
    return true;
}

export function hideOpenPopovers(except = null) {
    if (!supportsPopover) return;
    document.querySelectorAll("[popover]:popover-open").forEach((el) => {
        if (el !== except) {
            try {
                el.hidePopover();
            } catch (_) {}
        }
    });
}
