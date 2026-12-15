// assets/js/code.js
// 代码块一键复制：无障碍语言区分、图标切换与描边对勾动效、失败显式反馈与 VoiceOver 播报去重

import { copyText, reportCopyFeedback } from "./shared/clipboard.js";
import { onDomReady } from "./shared/top-layer.js";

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

function getCodeBlock(highlightWrapper) {
    const highlightDiv = highlightWrapper.querySelector(".highlight");
    return (
        highlightDiv?.querySelector(".lntable .lntd:last-child code") ||
        highlightDiv?.querySelector("code") ||
        null
    );
}

function getCodeText(highlightWrapper) {
    const codeBlock = getCodeBlock(highlightWrapper);
    if (!codeBlock) return "";

    const inlineLines = codeBlock.querySelectorAll(".cl");
    if (inlineLines.length > 0) {
        return Array.from(inlineLines)
            .map((line) => line.textContent.replace(/\n$/, ""))
            .join("\n");
    }

    return codeBlock.textContent.replace(/\n$/, "");
}

async function handleCopyClick(button) {
    const highlightWrapper = button.closest(".highlight-wrapper");
    if (!highlightWrapper) return;
    const codeToCopy = getCodeText(highlightWrapper);
    if (!codeToCopy) return;

    const ok = await copyText(codeToCopy);
    reportCopyFeedback(button, ok, ok ? labels.copied : labels.failed);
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

        const lang = getCodeBlock(highlightWrapper)?.dataset.lang?.trim() || "";
        const button = document.createElement("button");
        button.className = "bf-code-copy-btn";
        button.type = "button";
        button.setAttribute(
            "aria-label",
            lang ? `${labels.copy} (${lang})` : labels.copy,
        );
        button.appendChild(tpl.content.cloneNode(true));

        const tip = document.createElement("span");
        tip.className = "bf-code-copy-tip";
        tip.setAttribute("role", "status");

        container.append(button, tip);
        highlightWrapper.insertBefore(container, highlightWrapper.firstChild);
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

onDomReady(initCodeCopy);
