// assets/js/a11y/dialog.js
// 桌面端锚定 Popover 定位降级、顶层离场过渡降级（Firefox/Safari）、移动端 <dialog> 模态交互与 Safari 轻关闭降级

const DESKTOP_MQ = "(min-width: 853px)";
const supportsPopover = Object.hasOwn(HTMLElement.prototype, "popover");
export const supportsAnchorPosition = Boolean(
    window.CSS &&
        typeof window.CSS.supports === "function" &&
        window.CSS.supports("position-area: block-end"),
);

const trackedPanels = [];
let supportsDisplayTransition;

// 惰性探测浏览器是否真正支持 display 离散过渡（避免 Firefox 129+ bug 1882408 假阳性）
function canTransitionDisplay() {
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
    supportsDisplayTransition = window.getComputedStyle(probe).display === "block";
    probe.remove();
    return supportsDisplayTransition;
}

function supportsTopLayerExit() {
    return (
        Boolean(window.CSS?.supports?.("overlay", "auto")) &&
        canTransitionDisplay()
    );
}

function closePanelImmediate(panel, isPopover) {
    panel.removeAttribute("data-closing");
    if (isPopover && supportsPopover) {
        if (panel.matches(":popover-open")) panel.hidePopover();
    } else if (panel.open) {
        panel.close();
    }
}

async function closeTopLayer(panel, isPopover) {
    if (supportsTopLayerExit()) {
        closePanelImmediate(panel, isPopover);
        return;
    }

    if (panel.hasAttribute("data-closing")) return;
    panel.setAttribute("data-closing", "");

    const animations =
        typeof panel.getAnimations === "function"
            ? panel
                  .getAnimations({ subtree: true })
                  .filter((anim) => anim.effect?.target === panel)
            : [];

    if (animations.length > 0) {
        await Promise.race([
            Promise.allSettled(animations.map((anim) => anim.finished)),
            new Promise((resolve) => window.setTimeout(resolve, 400)),
        ]);
    }

    // 若用户在离场途中重新打开了面板，则取消关闭
    if (!panel.hasAttribute("data-closing")) return;
    closePanelImmediate(panel, isPopover);
}

function getPopoverMinTop(toggle, rect) {
    const headerBar = toggle.closest("header, .fixed");
    const headerBottom = headerBar
        ? headerBar.getBoundingClientRect().bottom
        : rect.bottom;
    return Math.max(rect.bottom + 12, headerBottom + 8);
}

function positionPopoverFallback(panel, toggle, { preOpen = false } = {}) {
    if (supportsAnchorPosition || !toggle) return;

    const rect = toggle.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
        closePanelImmediate(panel, true);
        return;
    }

    const vw = document.documentElement.clientWidth || window.innerWidth;
    const gap = 8;
    const pad = 12;
    const minTop = getPopoverMinTop(toggle, rect);

    if (preOpen) {
        const right = Math.max(pad, Math.round(vw - rect.right));
        panel.style.position = "fixed";
        panel.style.margin = "0";
        panel.style.inset = "auto";
        panel.style.top = `${Math.round(minTop)}px`;
        panel.style.right = `${right}px`;
        return;
    }

    const panelW = panel.offsetWidth || 352;
    const panelH = panel.offsetHeight || 400;

    const maxLeft = Math.max(pad, vw - panelW - pad);
    const left = Math.min(maxLeft, Math.max(pad, rect.right - panelW));

    let top = minTop;
    if (
        top + panelH > window.innerHeight - pad &&
        rect.top - gap - panelH >= pad
    ) {
        top = rect.top - gap - panelH;
    } else {
        const maxTop = Math.max(pad, window.innerHeight - panelH - pad);
        top = Math.min(maxTop, Math.max(pad, top));
    }

    panel.style.position = "fixed";
    panel.style.margin = "0";
    panel.style.inset = "auto";
    panel.style.top = `${Math.round(top)}px`;
    panel.style.left = `${Math.round(left)}px`;
}

export function repositionOpenPopovers() {
    if (supportsAnchorPosition) return;
    trackedPanels.forEach(({ panel, toggle, isPopover }) => {
        if (!isPopover) return;
        const isOpen = supportsPopover
            ? panel.matches(":popover-open")
            : panel.open;
        if (isOpen) positionPopoverFallback(panel, toggle);
    });
}

export function setupViewportSync() {
    const desktopMq = window.matchMedia?.(DESKTOP_MQ);
    desktopMq?.addEventListener?.("change", (e) => {
        trackedPanels.forEach(({ panel, isPopover }) => {
            if ((isPopover && !e.matches) || (!isPopover && e.matches)) {
                closePanelImmediate(panel, isPopover);
            }
        });
    });

    // 移动端菜单键盘开合焦点管理：打开时聚焦关闭按钮，关闭时若焦点仍在菜单内则归还至触发按钮
    const mobileToggle = document.getElementById("mobile-menu-toggle");
    if (mobileToggle && !mobileToggle.dataset.bfFocusBound) {
        mobileToggle.dataset.bfFocusBound = "true";
        mobileToggle.addEventListener("change", () => {
            const trigger = document.querySelector(
                'label[role="button"][for="mobile-menu-toggle"]',
            );
            const menuDialog = document.getElementById("mobile-menu-dialog");
            if (mobileToggle.checked) {
                if (document.activeElement === trigger) {
                    menuDialog
                        ?.querySelector(".bf-mobile-menu-close")
                        ?.focus?.({ preventScroll: true });
                }
            } else if (menuDialog?.contains(document.activeElement)) {
                trigger?.focus?.({ preventScroll: true });
            }
        });
    }

    if (supportsAnchorPosition) return;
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

const isOpenSelect = (el) => {
    if (!(el instanceof HTMLSelectElement)) return false;
    try {
        return el.matches(":open");
    } catch {
        return false;
    }
};

export function bindPanelLifecycle({ panel, toggle, closeBtn, resetBtn, onReset }) {
    const syncExpanded = (open) => {
        toggle?.setAttribute("aria-expanded", String(Boolean(open)));
    };

    resetBtn?.addEventListener("click", onReset);

    const isPopover = panel.hasAttribute("popover");
    trackedPanels.push({ panel, toggle, isPopover });

    if (isPopover) {
        if (supportsPopover) {
            let returnFocusOnClose = false;
            syncExpanded(panel.matches(":popover-open"));

            toggle?.addEventListener("click", (e) => {
                if (
                    !supportsTopLayerExit() &&
                    panel.matches(":popover-open") &&
                    panel.hasAttribute("data-closing")
                ) {
                    e.preventDefault();
                    panel.removeAttribute("data-closing");
                    syncExpanded(true);
                }
            });

            closeBtn?.addEventListener("click", (e) => {
                returnFocusOnClose = true;
                if (!supportsTopLayerExit()) {
                    e.preventDefault();
                    closeTopLayer(panel, true);
                }
            });

            panel.addEventListener("keydown", (e) => {
                if (e.key === "Escape" && !isOpenSelect(e.target)) {
                    returnFocusOnClose = true;
                    // 若 Escape 仅关闭了内部原生 <select> 而未关闭 Popover（如 Firefox/Safari 无 :open），下帧重置标记
                    window.requestAnimationFrame(() => {
                        if (
                            panel.matches(":popover-open") &&
                            !panel.hasAttribute("data-closing")
                        ) {
                            returnFocusOnClose = false;
                        }
                    });
                }
            });

            // beforetoggle 同步触发，保证 aria-expanded 与首帧定位零延迟更新
            panel.addEventListener("beforetoggle", (e) => {
                const opening = e.newState === "open";
                if (opening) {
                    panel.removeAttribute("data-closing");
                    if (!supportsAnchorPosition) {
                        positionPopoverFallback(panel, toggle, { preOpen: true });
                    }
                }
                if (!e.defaultPrevented) {
                    syncExpanded(opening);
                }
            });

            panel.addEventListener("toggle", (e) => {
                const open = e.newState === "open" || panel.matches(":popover-open");
                syncExpanded(open);
                if (open) {
                    panel.removeAttribute("data-closing");
                    returnFocusOnClose = false;
                    positionPopoverFallback(panel, toggle);
                } else {
                    panel.removeAttribute("data-closing");
                    if (returnFocusOnClose) {
                        returnFocusOnClose = false;
                        toggle?.focus();
                    }
                }
            });
        } else {
            syncExpanded(panel.open);
            toggle?.addEventListener("click", () => {
                if (panel.open) {
                    if (panel.hasAttribute("data-closing")) {
                        panel.removeAttribute("data-closing");
                        syncExpanded(true);
                    } else {
                        closeTopLayer(panel, false);
                    }
                } else {
                    panel.removeAttribute("data-closing");
                    panel.show();
                    syncExpanded(true);
                    positionPopoverFallback(panel, toggle);
                }
            });
            closeBtn?.addEventListener("click", () => {
                closeTopLayer(panel, false);
                toggle?.focus();
            });
            panel.addEventListener("close", () => {
                panel.removeAttribute("data-closing");
                syncExpanded(false);
            });
            document.addEventListener("keydown", (e) => {
                if (e.key === "Escape" && panel.open) {
                    closeTopLayer(panel, false);
                    toggle?.focus();
                }
            });
            document.addEventListener("click", (e) => {
                if (
                    !panel.open ||
                    panel.contains(e.target) ||
                    toggle?.contains(e.target)
                ) {
                    return;
                }
                closeTopLayer(panel, false);
            });
        }
        return;
    }

    syncExpanded(panel.open);

    toggle?.addEventListener("click", () => {
        if (panel.open) {
            if (panel.hasAttribute("data-closing")) {
                panel.removeAttribute("data-closing");
                syncExpanded(true);
            } else {
                closeTopLayer(panel, false);
            }
            return;
        }
        const menuToggle = document.getElementById("mobile-menu-toggle");
        if (menuToggle?.checked) {
            menuToggle.checked = false;
            document
                .querySelectorAll(
                    'label[role="button"][for="mobile-menu-toggle"]',
                )
                .forEach((label) => {
                    label.setAttribute("aria-expanded", "false");
                });
        }
        panel.removeAttribute("data-closing");
        panel.showModal();
        syncExpanded(true);
    });

    closeBtn?.addEventListener("click", () => closeTopLayer(panel, false));

    panel.addEventListener("cancel", (e) => {
        if (!supportsTopLayerExit() && e.cancelable) {
            e.preventDefault();
            closeTopLayer(panel, false);
        }
    });

    let pressedOutside = false;

    panel.addEventListener("close", () => {
        pressedOutside = false;
        panel.removeAttribute("data-closing");
        syncExpanded(false);
        const menuOpen = Boolean(
            document.getElementById("mobile-menu-toggle")?.checked,
        );
        const isToggleHidden =
            !toggle ||
            !toggle.offsetParent ||
            window.getComputedStyle(toggle).visibility === "hidden";
        if (
            !window.matchMedia?.(DESKTOP_MQ)?.matches &&
            (!menuOpen || isToggleHidden)
        ) {
            document
                .querySelector('label[role="button"][for="mobile-menu-toggle"]')
                ?.focus();
        }
    });

    // 为不支持 <dialog closedby="any"> 的浏览器（如 Safari）提供外部点击轻关闭降级
    if (!("closedBy" in HTMLDialogElement.prototype)) {
        const isOutside = (e) => {
            const r = panel.getBoundingClientRect();
            return (
                e.clientX < r.left ||
                e.clientX > r.right ||
                e.clientY < r.top ||
                e.clientY > r.bottom
            );
        };
        panel.addEventListener("pointerdown", (e) => {
            pressedOutside =
                e.isPrimary &&
                (e.pointerType !== "mouse" || e.button === 0) &&
                e.target === panel &&
                isOutside(e);
        });
        panel.addEventListener("pointerup", (e) => {
            const wasPressedOutside = pressedOutside;
            pressedOutside = false;
            if (
                wasPressedOutside &&
                e.isPrimary &&
                (e.pointerType !== "mouse" || e.button === 0) &&
                e.target === panel &&
                isOutside(e)
            ) {
                closeTopLayer(panel, false);
            }
        });
        panel.addEventListener("pointercancel", () => {
            pressedOutside = false;
        });
    }
}
