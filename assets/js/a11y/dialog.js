// assets/js/a11y/dialog.js
// 单一响应式设置弹窗 (#a11y-panel)：桌面端锚定 Popover 定位降级、移动端 <dialog> 模态切换与顶层离场过渡兼容

import {
    bindLightDismissFallback,
    closeMobileMenuIfOpen,
    closePanelImmediate,
    closeTopLayer,
    supportsPopover,
    supportsTopLayerExit,
} from "../shared/top-layer.js";

const DESKTOP_MQ = "(min-width: 853px)";

export const supportsAnchorPosition = Boolean(
    window.CSS &&
        typeof window.CSS.supports === "function" &&
        window.CSS.supports("position-area: block-end"),
);

let activePanel = null;
let activeDesktopToggle = null;

function isDesktopViewport() {
    return window.matchMedia
        ? window.matchMedia(DESKTOP_MQ).matches
        : window.innerWidth >= 853;
}

function isRtlDoc() {
    return (
        (document.documentElement.getAttribute("dir") || "").toLowerCase() ===
        "rtl"
    );
}

function clearInlinePosition(panel) {
    panel.style.position = "";
    panel.style.margin = "";
    panel.style.inset = "";
    panel.style.top = "";
    panel.style.left = "";
    panel.style.right = "";
    panel.style.maxBlockSize = "";
}

function getPopoverMinTop(toggle, rect) {
    const headerBar = toggle.closest("header, .fixed");
    const headerBottom = headerBar
        ? headerBar.getBoundingClientRect().bottom
        : rect.bottom;
    return Math.max(rect.bottom + 12, headerBottom + 8);
}

function positionPopoverFallback(panel, toggle, { preOpen = false } = {}) {
    if (supportsAnchorPosition || !toggle || !isDesktopViewport()) return;

    const rect = toggle.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
        closePanelImmediate(panel, { isPopover: panel.hasAttribute("popover") });
        return;
    }

    const vw = document.documentElement.clientWidth || window.innerWidth;
    const pad = 12;
    const minTop = Math.round(getPopoverMinTop(toggle, rect));
    const maxBlock = Math.max(200, Math.floor(window.innerHeight - minTop - pad));
    const rtl = isRtlDoc();

    panel.style.position = "fixed";
    panel.style.margin = "0";
    panel.style.inset = "auto";
    panel.style.top = `${minTop}px`;
    panel.style.maxBlockSize = `${maxBlock}px`;

    if (preOpen) {
        if (rtl) {
            panel.style.left = `${Math.max(pad, Math.round(rect.left))}px`;
        } else {
            panel.style.right = `${Math.max(pad, Math.round(vw - rect.right))}px`;
        }
        return;
    }

    const panelW = panel.offsetWidth || 352;
    const maxLeft = Math.max(pad, vw - panelW - pad);
    const idealLeft = rtl ? rect.left : rect.right - panelW;
    const left = Math.min(maxLeft, Math.max(pad, idealLeft));
    panel.style.left = `${Math.round(left)}px`;
}

export function repositionOpenPopovers() {
    if (supportsAnchorPosition || !activePanel || !activeDesktopToggle) return;
    if (!isDesktopViewport()) return;
    const isOpen =
        supportsPopover && activePanel.hasAttribute("popover")
            ? activePanel.matches(":popover-open")
            : Boolean(activePanel.open);
    if (isOpen) {
        positionPopoverFallback(activePanel, activeDesktopToggle);
    }
}

const isOpenSelect = (el) => {
    if (!(el instanceof HTMLSelectElement)) return false;
    try {
        return el.matches(":open");
    } catch {
        return false;
    }
};

export function bindSettingsDialog({
    panel,
    desktopToggle,
    mobileToggle,
    closeBtn,
    resetBtn,
    onReset,
}) {
    activePanel = panel;
    activeDesktopToggle = desktopToggle;

    const isPopoverMode = () =>
        supportsPopover && panel.hasAttribute("popover");
    const isPopoverOpen = () =>
        isPopoverMode() && panel.matches(":popover-open");
    const isModalOpen = () => Boolean(panel.open) && !isPopoverOpen();

    const syncExpanded = (open, mode) => {
        if (!open) {
            desktopToggle?.setAttribute("aria-expanded", "false");
            mobileToggle?.setAttribute("aria-expanded", "false");
            return;
        }
        const desktop = mode ? mode === "desktop" : isDesktopViewport();
        desktopToggle?.setAttribute("aria-expanded", String(desktop));
        mobileToggle?.setAttribute("aria-expanded", String(!desktop));
    };

    const syncModeAttribute = (desktop) => {
        if (desktop) {
            if (!panel.hasAttribute("popover")) {
                panel.setAttribute("popover", "auto");
            }
        } else {
            clearInlinePosition(panel);
            if (panel.hasAttribute("popover")) {
                panel.removeAttribute("popover");
            }
        }
    };

    syncModeAttribute(isDesktopViewport());
    syncExpanded(false);

    resetBtn?.addEventListener("click", onReset);

    let returnFocusOnClose = false;

    // 外部点击时立即取消“关闭后焦点归还至触发按钮”，防止 Firefox/Safari 离场动画期间误抢外部链接焦点
    document.addEventListener(
        "pointerdown",
        (e) => {
            if (
                returnFocusOnClose &&
                isPopoverOpen() &&
                !panel.contains(e.target)
            ) {
                returnFocusOnClose = false;
            }
        },
        true,
    );

    // 桌面端按钮：支持 Popover 时交由 popovertarget 驱动，仅拦截离场中重开与非顶层退出的优雅关闭
    if (supportsPopover) {
        desktopToggle?.addEventListener("click", (e) => {
            if (!isDesktopViewport()) return;
            syncModeAttribute(true);
            if (!supportsTopLayerExit() && isPopoverOpen()) {
                e.preventDefault();
                if (panel.hasAttribute("data-closing")) {
                    panel.removeAttribute("data-closing");
                    syncExpanded(true, "desktop");
                } else {
                    returnFocusOnClose = false;
                    closeTopLayer(panel, { isPopover: true });
                }
            }
        });

        panel.addEventListener("keydown", (e) => {
            if (!isPopoverOpen()) return;
            if (e.key === "Escape" && !isOpenSelect(e.target)) {
                returnFocusOnClose = true;
                // 若 Escape 仅关闭了内部原生 <select> 而未关闭 Popover，下帧重置标记
                window.requestAnimationFrame(() => {
                    if (isPopoverOpen() && !panel.hasAttribute("data-closing")) {
                        returnFocusOnClose = false;
                    }
                });
            }
        });

        // beforetoggle 同步触发，保证 aria-expanded 与首帧定位零延迟更新
        panel.addEventListener("beforetoggle", (e) => {
            if (!isPopoverMode()) return;
            const opening = e.newState === "open";
            if (opening) {
                panel.removeAttribute("data-closing");
                if (!supportsAnchorPosition) {
                    positionPopoverFallback(panel, desktopToggle, {
                        preOpen: true,
                    });
                }
            }
            if (!e.defaultPrevented) {
                syncExpanded(opening, "desktop");
            }
        });

        panel.addEventListener("toggle", (e) => {
            if (!isPopoverMode()) return;
            const open = e.newState === "open" || isPopoverOpen();
            syncExpanded(open, "desktop");
            if (open) {
                panel.removeAttribute("data-closing");
                returnFocusOnClose = false;
                positionPopoverFallback(panel, desktopToggle);
            } else {
                panel.removeAttribute("data-closing");
                const shouldReturn = returnFocusOnClose;
                returnFocusOnClose = false;
                if (
                    shouldReturn &&
                    (document.activeElement === document.body ||
                        !document.activeElement ||
                        panel.contains(document.activeElement))
                ) {
                    desktopToggle?.focus({ preventScroll: true });
                }
            }
        });
    } else {
        // 不支持原生 Popover API 的旧浏览器桌面降级：非模态 dialog.show()
        desktopToggle?.addEventListener("click", () => {
            if (!isDesktopViewport()) return;
            if (panel.open) {
                if (panel.hasAttribute("data-closing")) {
                    panel.removeAttribute("data-closing");
                    syncExpanded(true, "desktop");
                } else {
                    closeTopLayer(panel, { isPopover: false });
                }
            } else {
                panel.removeAttribute("data-closing");
                panel.show();
                syncExpanded(true, "desktop");
                positionPopoverFallback(panel, desktopToggle);
            }
        });
        document.addEventListener("keydown", (e) => {
            if (
                e.defaultPrevented ||
                e.key !== "Escape" ||
                !isDesktopViewport() ||
                !panel.open ||
                isOpenSelect(e.target)
            ) {
                return;
            }
            returnFocusOnClose = true;
            closeTopLayer(panel, { isPopover: false });
        });
        document.addEventListener("click", (e) => {
            if (
                !isDesktopViewport() ||
                !panel.open ||
                panel.contains(e.target) ||
                desktopToggle?.contains(e.target)
            ) {
                return;
            }
            returnFocusOnClose = false;
            closeTopLayer(panel, { isPopover: false });
        });
    }

    // 移动端触发按钮：关闭移动菜单并切换为原生模态 <dialog>
    mobileToggle?.addEventListener("click", () => {
        if (isModalOpen()) {
            if (panel.hasAttribute("data-closing")) {
                panel.removeAttribute("data-closing");
                syncExpanded(true, "mobile");
            } else {
                closeTopLayer(panel, { isPopover: false });
            }
            return;
        }
        closeMobileMenuIfOpen({ restoreFocus: false });
        syncModeAttribute(false);
        panel.removeAttribute("data-closing");
        panel.showModal();
        syncExpanded(true, "mobile");
    });

    // 单一关闭按钮 #a11y-close：统一处理桌面 Popover 与移动模态两种关闭路径
    closeBtn?.addEventListener("click", () => {
        if (isPopoverOpen()) {
            returnFocusOnClose = true;
            closeTopLayer(panel, { isPopover: true });
        } else if (panel.open) {
            returnFocusOnClose = isDesktopViewport();
            closeTopLayer(panel, { isPopover: false });
        }
    });

    panel.addEventListener("cancel", (e) => {
        if (!isModalOpen()) return;
        if (!supportsTopLayerExit() && e.cancelable) {
            e.preventDefault();
            closeTopLayer(panel, { isPopover: false });
        }
    });

    panel.addEventListener("close", () => {
        panel.removeAttribute("data-closing");
        syncExpanded(false);

        if (isDesktopViewport()) {
            const shouldReturn = returnFocusOnClose;
            returnFocusOnClose = false;
            if (
                shouldReturn &&
                (document.activeElement === document.body ||
                    !document.activeElement ||
                    panel.contains(document.activeElement))
            ) {
                desktopToggle?.focus({ preventScroll: true });
            }
            return;
        }

        const menuOpen = Boolean(
            document.getElementById("mobile-menu-toggle")?.checked,
        );
        const isToggleHidden =
            !mobileToggle ||
            !mobileToggle.offsetParent ||
            window.getComputedStyle(mobileToggle).visibility === "hidden";
        if (!menuOpen || isToggleHidden) {
            document
                .querySelector(
                    'label[role="button"][for="mobile-menu-toggle"]:not(.bf-mobile-menu-close)',
                )
                ?.focus({ preventScroll: true });
        }
    });

    // Safari 移动端模态轻关闭降级
    bindLightDismissFallback(
        panel,
        () => closeTopLayer(panel, { isPopover: false }),
        { shouldHandle: isModalOpen },
    );

    // 断点切换时立刻关闭打开中的面板并同步 popover 属性
    const desktopMq = window.matchMedia?.(DESKTOP_MQ);
    desktopMq?.addEventListener?.("change", (e) => {
        closePanelImmediate(panel, { isPopover: isPopoverOpen() });
        syncExpanded(false);
        syncModeAttribute(e.matches);
    });

    if (!supportsAnchorPosition) {
        let resizeFrame = false;
        window.addEventListener(
            "resize",
            () => {
                if (resizeFrame) return;
                resizeFrame = true;
                window.requestAnimationFrame(() => {
                    resizeFrame = false;
                    repositionOpenPopovers();
                });
            },
            { passive: true },
        );
    }
}
