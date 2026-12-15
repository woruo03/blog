// assets/js/shared/clipboard.js
// 共享剪贴板写入与复制反馈（供 code.js 与 share.js 复用）：即时视觉状态 + 后台切页安全清理 + VoiceOver 去重播报

const timers = new WeakMap();
const pendingTipRafs = new Map();
let lastMessage = "";
let lifecycleBound = false;

function cancelAllPendingTipRafs() {
    pendingTipRafs.forEach((rafId) => window.cancelAnimationFrame(rafId));
    pendingTipRafs.clear();
}

function ensureLifecycleCleanup() {
    if (lifecycleBound) return;
    lifecycleBound = true;
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) cancelAllPendingTipRafs();
    });
    window.addEventListener("pagehide", cancelAllPendingTipRafs);
}

export function legacyCopy(text) {
    const previousFocus = document.activeElement;
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
    document.body.append(field);
    field.select();
    field.setSelectionRange(0, text.length);
    try {
        return document.execCommand("copy");
    } catch (_) {
        return false;
    } finally {
        field.remove();
        previousFocus?.focus?.({ preventScroll: true });
    }
}

export async function copyText(text) {
    if (!text) return false;
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch (_) {
        return legacyCopy(text);
    }
}

export function reportCopyFeedback(button, ok, rawMessage) {
    ensureLifecycleCleanup();

    const tip = button.nextElementSibling;
    const swap = button.querySelector(".t-icon-swap");

    window.clearTimeout(timers.get(button));
    const existingRaf = pendingTipRafs.get(button);
    if (existingRaf) {
        window.cancelAnimationFrame(existingRaf);
        pendingTipRafs.delete(button);
    }

    button.removeAttribute("data-copied");
    button.removeAttribute("data-failed");
    if (swap) swap.setAttribute("data-state", "a");
    if (tip) tip.textContent = "";

    let message = rawMessage;
    if (message === lastMessage) {
        message += "\u00A0";
    }
    lastMessage = message;

    // 单次重排重置重复点击动画后，同步写入视觉状态并立即启动清除定时器，避免切后台导致 rAF 延迟弹出过时气泡
    void button.offsetWidth;
    button.setAttribute(ok ? "data-copied" : "data-failed", "");
    if (swap && ok) swap.setAttribute("data-state", "b");

    if (tip) {
        const rafId = window.requestAnimationFrame(() => {
            pendingTipRafs.delete(button);
            if (
                button.hasAttribute("data-copied") ||
                button.hasAttribute("data-failed")
            ) {
                tip.textContent = message;
            }
        });
        pendingTipRafs.set(button, rafId);
    }

    timers.set(
        button,
        window.setTimeout(() => {
            const staleRaf = pendingTipRafs.get(button);
            if (staleRaf) {
                window.cancelAnimationFrame(staleRaf);
                pendingTipRafs.delete(button);
            }
            button.removeAttribute("data-copied");
            button.removeAttribute("data-failed");
            if (swap) swap.setAttribute("data-state", "a");
            if (tip) tip.textContent = "";
        }, 2000),
    );
}
