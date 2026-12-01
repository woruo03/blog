// assets/js/code.js
// 代码块一键复制：无障碍键盘/触屏可达、图标切换与描边对勾动效、失败显式反馈与 VoiceOver 播报去重
(function () {
    "use strict";

    const timers = new WeakMap();
    const rafIds = new WeakMap();
    let lastMessage = "";
    let labels = { copy: "Copy", copied: "Copied", failed: "Copy failed" };

    const ICON_TEMPLATE_HTML =
        '<span class="t-icon-swap bf-code-copy-swap" data-state="a" aria-hidden="true">' +
        '<span class="t-icon" data-icon="a">' +
        '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
        '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/>' +
        '<path d="M3.5 10.5H3A1.5 1.5 0 0 1 1.5 9V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5"/>' +
        "</svg>" +
        "</span>" +
        '<span class="t-icon" data-icon="b">' +
        '<svg class="bf-check-svg" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">' +
        '<path class="bf-check-path" d="M3.25 8.5L6.5 11.75L12.75 4.75"/>' +
        "</svg>" +
        "</span>" +
        "</span>";

    function getCodeText(highlightWrapper) {
        const highlightDiv = highlightWrapper.querySelector(".highlight");
        const codeBlock =
            highlightDiv?.querySelector(".lntable .lntd:last-child code") ||
            highlightDiv?.querySelector("code");
        if (!codeBlock) return "";

        const inlineLines = codeBlock.querySelectorAll(".cl");
        if (inlineLines.length > 0) {
            return Array.from(inlineLines)
                .map((line) => line.textContent.replace(/\n$/, ""))
                .join("\n");
        }

        return codeBlock.textContent.replace(/\n$/, "");
    }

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

    async function handleCopyClick(button) {
        const highlightWrapper = button.closest(".highlight-wrapper");
        if (!highlightWrapper) return;
        const codeToCopy = getCodeText(highlightWrapper);
        if (!codeToCopy) return;

        let ok = false;
        try {
            await navigator.clipboard.writeText(codeToCopy);
            ok = true;
        } catch (_) {
            ok = legacyCopy(codeToCopy);
        }

        report(button, ok, ok ? labels.copied : labels.failed);
    }

    function initCodeCopy() {
        const wrappers = document.querySelectorAll(".highlight-wrapper");
        if (!wrappers.length) return;

        const scriptBundle = document.getElementById("script-bundle");
        labels = {
            copy: scriptBundle?.getAttribute("data-copy") || "Copy",
            copied: scriptBundle?.getAttribute("data-copied") || "Copied",
            failed:
                scriptBundle?.getAttribute("data-copy-failed") || "Copy failed",
        };

        const tpl = document.createElement("template");
        tpl.innerHTML = ICON_TEMPLATE_HTML;

        wrappers.forEach((highlightWrapper) => {
            if (highlightWrapper.querySelector(":scope > .bf-code-copy")) {
                return;
            }
            const container = document.createElement("span");
            container.className = "bf-code-copy";

            const button = document.createElement("button");
            button.className = "bf-code-copy-btn";
            button.type = "button";
            button.setAttribute("aria-label", labels.copy);
            button.appendChild(tpl.content.cloneNode(true));

            const tip = document.createElement("span");
            tip.className = "bf-code-copy-tip";
            tip.setAttribute("role", "status");

            container.append(button, tip);
            highlightWrapper.insertBefore(
                container,
                highlightWrapper.firstChild,
            );
        });

        document.addEventListener("click", (event) => {
            if (event.defaultPrevented || !(event.target instanceof Element)) {
                return;
            }
            const button = event.target.closest(".bf-code-copy-btn");
            if (button) {
                handleCopyClick(button);
            }
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initCodeCopy, {
            once: true,
        });
    } else {
        initCodeCopy();
    }
})();
