// assets/js/share.js
// 文章底部分享栏交互：复制链接（Async Clipboard + legacyCopy 降级）与系统原生分享（Web Share API），
// 优先通过 Invoker Commands (command/commandfor) 分派，低版本浏览器自动降级为单条 click 委托。
(function () {
    "use strict";

    const timers = new WeakMap();
    const rafIds = new WeakMap();
    let lastMessage = "";

    function legacyCopy(text) {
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

    function report(button, ok, rawMessage) {
        const tip = button.nextElementSibling;
        const swap = button.querySelector(".t-icon-swap");
        clearTimeout(timers.get(button));
        const pendingRaf = rafIds.get(button);
        if (pendingRaf) {
            window.cancelAnimationFrame(pendingRaf.outer);
            window.cancelAnimationFrame(pendingRaf.inner);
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

        // 双 rAF 确保清除态先提交一帧，再写入状态并启动清除定时器（避免切后台导致 rAF 滞后冻结提示）
        const handle = { outer: 0, inner: 0 };
        handle.outer = window.requestAnimationFrame(() => {
            handle.inner = window.requestAnimationFrame(() => {
                rafIds.delete(button);
                button.setAttribute(ok ? "data-copied" : "data-failed", "");
                if (swap && ok) swap.setAttribute("data-state", "b");
                if (tip) tip.textContent = message;

                timers.set(
                    button,
                    window.setTimeout(() => {
                        button.removeAttribute("data-copied");
                        button.removeAttribute("data-failed");
                        if (swap) swap.setAttribute("data-state", "a");
                        if (tip) tip.textContent = "";
                    }, 2000),
                );
            });
        });
        rafIds.set(button, handle);
    }

    async function copyLink(button, container) {
        const url = container.dataset.shareUrl || window.location.href;
        const okLabel = container.dataset.copiedLabel || "Copied";
        const failLabel = container.dataset.copyFailedLabel || "Copy failed";
        if (!url) return;

        let ok = false;
        try {
            await navigator.clipboard.writeText(url);
            ok = true;
        } catch (_) {
            ok = legacyCopy(url);
        }
        report(button, ok, ok ? okLabel : failLabel);
    }

    function getShareData(container) {
        return {
            title: container.dataset.shareTitle || document.title,
            url: container.dataset.shareUrl || window.location.href,
        };
    }

    async function nativeShare(button, container) {
        const shareData = getShareData(container);
        const failLabel = container.dataset.shareFailedLabel || "Share failed";

        try {
            await navigator.share(shareData);
        } catch (err) {
            if (err && err.name === "AbortError") return;
            report(button, false, failLabel);
        }
    }

    function handleCommand(button, target, command) {
        if (!button || !target) return;
        if (command === "--copy-link") {
            copyLink(button, target);
        } else if (command === "--native-share") {
            nativeShare(button, target);
        }
    }

    // Invoker Commands 优先（command 事件不冒泡，需在捕获阶段监听）；仅注册一条路径，避免双触发
    if ("commandForElement" in HTMLButtonElement.prototype) {
        document.addEventListener(
            "command",
            (event) => {
                if (
                    event.command === "--copy-link" ||
                    event.command === "--native-share"
                ) {
                    handleCommand(event.source, event.target, event.command);
                }
            },
            true,
        );
    } else {
        document.addEventListener("click", (event) => {
            if (event.defaultPrevented || !(event.target instanceof Element)) {
                return;
            }
            const button = event.target.closest(
                'button[command="--copy-link"], button[command="--native-share"]',
            );
            if (!button) return;
            const targetId = button.getAttribute("commandfor");
            const target = targetId ? document.getElementById(targetId) : null;
            if (target) {
                handleCommand(button, target, button.getAttribute("command"));
            }
        });
    }

    function initNativeShare() {
        const container = document.getElementById("article-sharing");
        if (!container) return;
        const nativeWrap = container.querySelector("[data-native-share-wrap]");
        if (!nativeWrap || typeof navigator.share !== "function") return;

        const shareData = getShareData(container);
        if (
            typeof navigator.canShare !== "function" ||
            navigator.canShare(shareData)
        ) {
            nativeWrap.hidden = false;
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initNativeShare, {
            once: true,
        });
    } else {
        initNativeShare();
    }
})();
