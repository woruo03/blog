// assets/js/share.js
// 文章底部分享栏交互：复制链接与系统原生分享（Web Share API），
// 优先通过 Invoker Commands (command/commandfor) 分派，低版本浏览器降级为单条 click 委托

import { copyText, reportCopyFeedback } from "./shared/clipboard.js";
import { onDomReady } from "./shared/top-layer.js";

let isSharing = false;

async function copyLink(button, container) {
    const url = container.dataset.shareUrl || window.location.href;
    const okLabel = container.dataset.copiedLabel || "Copied";
    const failLabel = container.dataset.copyFailedLabel || "Copy failed";
    if (!url) return;

    const ok = await copyText(url);
    reportCopyFeedback(button, ok, ok ? okLabel : failLabel);
}

function getShareData(container) {
    return {
        title: container.dataset.shareTitle || document.title,
        url: container.dataset.shareUrl || window.location.href,
    };
}

async function nativeShare(button, container) {
    if (isSharing) return;
    const shareData = getShareData(container);
    const failLabel = container.dataset.shareFailedLabel || "Share failed";

    isSharing = true;
    try {
        await navigator.share(shareData);
    } catch (err) {
        if (err && err.name === "AbortError") return;
        reportCopyFeedback(button, false, failLabel);
    } finally {
        isSharing = false;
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

function initShare() {
    const container = document.getElementById("article-sharing");
    if (!container) return;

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

    const nativeWrap = container.querySelector("[data-native-share-wrap]");
    if (!nativeWrap || typeof navigator.share !== "function") return;

    const shareData = getShareData(container);
    let canShare = true;
    if (typeof navigator.canShare === "function") {
        try {
            canShare = navigator.canShare(shareData);
        } catch (_) {
            canShare = false;
        }
    }
    if (canShare) {
        nativeWrap.hidden = false;
    }
}

onDomReady(initShare);
