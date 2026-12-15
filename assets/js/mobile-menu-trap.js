// assets/js/mobile-menu-trap.js
// 移动端下拉菜单无障碍焦点陷阱、背景页面 inert 锁定、键盘开关与桌面断点自动收敛

import { onDomReady } from "./shared/top-layer.js";

const DESKTOP_MQ = "(min-width: 853px)";
const FOCUSABLE_SELECTOR = [
    "a[href]",
    "button:not([disabled])",
    "input:not([disabled]):not([type='hidden'])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    '[tabindex]:not([tabindex="-1"])',
].join(", ");

function isElementVisible(el) {
    if (!el || el.hidden || el.closest("[hidden], [inert]")) return false;
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
}

function initMobileMenuTrap() {
    const toggle = document.getElementById("mobile-menu-toggle");
    const menuDialog = document.getElementById("mobile-menu-dialog");
    if (!toggle || !menuDialog) return;

    const header = menuDialog.closest("header");
    const opener = document.querySelector(
        'label[role="button"][for="mobile-menu-toggle"]:not(.bf-mobile-menu-close)',
    );
    const inertedElements = [];
    let active = false;

    function getFocusableItems() {
        return Array.from(
            menuDialog.querySelectorAll(FOCUSABLE_SELECTOR),
        ).filter(isElementVisible);
    }

    function lockBackground() {
        if (inertedElements.length > 0) return;
        Array.from(document.body.children).forEach((child) => {
            if (
                child === header ||
                child.contains(menuDialog) ||
                child.tagName === "SCRIPT" ||
                child.tagName === "STYLE" ||
                child.inert
            ) {
                return;
            }
            child.inert = true;
            inertedElements.push(child);
        });
    }

    function unlockBackground() {
        while (inertedElements.length > 0) {
            const el = inertedElements.pop();
            if (el) el.inert = false;
        }
    }

    function syncExpanded(open) {
        document
            .querySelectorAll(
                'label[role="button"][for="mobile-menu-toggle"]:not(.bf-mobile-menu-close)',
            )
            .forEach((label) => {
                if (label.closest('[role="dialog"]')) return;
                label.setAttribute("aria-expanded", String(Boolean(open)));
            });
    }

    function syncState({ restoreFocus = true } = {}) {
        const isOpen = Boolean(toggle.checked);
        if (isOpen === active) return;
        active = isOpen;
        syncExpanded(isOpen);

        if (isOpen) {
            lockBackground();
            if (document.activeElement === opener) {
                menuDialog
                    .querySelector(".bf-mobile-menu-close")
                    ?.focus?.({ preventScroll: true });
            }
        } else {
            unlockBackground();
            if (
                restoreFocus &&
                menuDialog.contains(document.activeElement)
            ) {
                opener?.focus?.({ preventScroll: true });
            }
        }
    }

    toggle.addEventListener("change", () => {
        syncState({ restoreFocus: true });
    });

    // 与 shared/top-layer.js 的 closeMobileMenuIfOpen 协作：切向设置弹窗/搜索弹窗时只解除 inert 不抢回焦点
    window.addEventListener("bf:mobile-menu-closed", (event) => {
        syncState({ restoreFocus: Boolean(event.detail?.restoreFocus) });
    });

    // 拦截 Tab / Shift+Tab 将键盘焦点严格限制在移动端菜单抽屉内
    document.addEventListener("keydown", (event) => {
        if (!toggle.checked) return;

        if (event.key === "Escape") {
            // menu-a11y.js 可能直接改写 toggle.checked = false，微任务确保解除 inert
            queueMicrotask(() => syncState({ restoreFocus: true }));
            return;
        }

        if (event.key !== "Tab") return;

        const focusables = getFocusableItems();
        if (focusables.length === 0) {
            event.preventDefault();
            return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const current = document.activeElement;

        if (!menuDialog.contains(current)) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus({ preventScroll: true });
        } else if (event.shiftKey && current === first) {
            event.preventDefault();
            last.focus({ preventScroll: true });
        } else if (!event.shiftKey && current === last) {
            event.preventDefault();
            first.focus({ preventScroll: true });
        }
    });

    // 兼容 menu-a11y.js 外部点击直接写入 toggle.checked = false 的场景
    document.addEventListener("click", () => {
        if (active && !toggle.checked) {
            syncState({ restoreFocus: false });
        } else if (active) {
            queueMicrotask(() => {
                if (active && !toggle.checked) {
                    syncState({ restoreFocus: false });
                }
            });
        }
    });

    const desktopMq = window.matchMedia?.(DESKTOP_MQ);
    desktopMq?.addEventListener?.("change", (event) => {
        if (event.matches && (toggle.checked || active)) {
            toggle.checked = false;
            syncState({ restoreFocus: false });
        }
    });

    window.addEventListener("pagehide", () => {
        if (active) {
            toggle.checked = false;
            syncState({ restoreFocus: false });
        }
    });

    if (toggle.checked) {
        syncState({ restoreFocus: false });
    }
}

onDomReady(initMobileMenuTrap);
