// assets/js/search.js
// 原生 <dialog> 搜索弹窗：快捷键零延迟瞬开、顶层离场兼容、首次索引补查、中文 IME 安全提交与 WAI-ARIA Combobox 导航

import {
    bindLightDismissFallback,
    closeMobileMenuIfOpen,
    closeTopLayer,
    hideOpenPopovers,
    onDomReady,
    supportsTopLayerExit,
} from "./shared/top-layer.js";

const MAX_RENDERED_RESULTS = 40;
const STATUS_DEBOUNCE_MS = 250;

function isEditableTarget(el) {
    if (!el) return false;
    const tag = el.tagName;
    return (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        el.isContentEditable
    );
}

function initSearch() {
    const dialog = document.getElementById("search-wrapper");
    const modal = document.getElementById("search-modal");
    const input = document.getElementById("search-query");
    const output = document.getElementById("search-results");
    const emptyBox = document.getElementById("search-empty");
    const emptyText = document.getElementById("search-empty-text");
    const statusEl = document.getElementById("search-status");
    const clearBtn = document.getElementById("search-clear-button");
    const closeBtn = document.getElementById("close-search-button");
    const showButton = document.getElementById("search-button");
    const showButtonMobile = document.getElementById("search-button-mobile");
    const searchForm = dialog?.querySelector(".bf-search-form");

    // 保留顶栏快捷键徽章跨平台自适应（非 Apple 平台显示 Ctrl K）
    const shortcutHint = document.getElementById("search-shortcut-hint");
    const platform =
        navigator.userAgentData?.platform || navigator.platform || "";
    if (shortcutHint && !/Mac|iPhone|iPad|iPod|iOS/i.test(platform)) {
        shortcutHint.textContent = "Ctrl K";
    }

    if (!dialog || !modal || !input || !output) return;

    const idleHint = dialog.dataset.idleHint || "";
    const emptyTemplate = dialog.dataset.emptyTemplate || "%s";
    const countTemplate = dialog.dataset.countTemplate || "%d";
    const loadingHint = dialog.dataset.loadingHint || "正在加载搜索索引…";
    const errorHint =
        dialog.dataset.errorHint || "搜索索引加载失败，请稍后重试";
    const isRtl =
        (document.documentElement.getAttribute("dir") || "").toLowerCase() ===
        "rtl";

    let fuse = null;
    let indexed = false;
    let indexLoading = false;
    let fuseMissing = false;
    let resultLinks = [];
    let activeIndex = -1;
    let lastPointerX = null;
    let lastPointerY = null;
    let cleanupTimer = null;
    let statusTimer = null;
    let instantRafOuter = null;
    let instantRafInner = null;

    function cancelInstantRaf() {
        if (instantRafOuter !== null) {
            window.cancelAnimationFrame(instantRafOuter);
            instantRafOuter = null;
        }
        if (instantRafInner !== null) {
            window.cancelAnimationFrame(instantRafInner);
            instantRafInner = null;
        }
    }

    function clearStatusTimer() {
        if (statusTimer !== null) {
            window.clearTimeout(statusTimer);
            statusTimer = null;
        }
    }

    function announceStatus(message, { immediate = false } = {}) {
        if (!statusEl) return;
        clearStatusTimer();
        if (immediate || !message) {
            statusEl.textContent = message;
            return;
        }
        statusTimer = window.setTimeout(() => {
            statusTimer = null;
            statusEl.textContent = message;
        }, STATUS_DEBOUNCE_MS);
    }

    function updateClearButton() {
        if (!clearBtn) return;
        clearBtn.hidden = input.value.length === 0;
    }

    function setActiveIndex(nextIndex, { scroll = true } = {}) {
        if (resultLinks.length === 0) {
            activeIndex = -1;
            input.removeAttribute("aria-activedescendant");
            return;
        }

        const clamped =
            ((nextIndex % resultLinks.length) + resultLinks.length) %
            resultLinks.length;

        if (activeIndex >= 0 && resultLinks[activeIndex]) {
            resultLinks[activeIndex].setAttribute("aria-selected", "false");
        }

        activeIndex = clamped;
        const current = resultLinks[activeIndex];
        if (!current) return;

        current.setAttribute("aria-selected", "true");
        input.setAttribute("aria-activedescendant", current.id);

        if (scroll) {
            current.scrollIntoView({ block: "nearest" });
        }
    }

    function showEmptyState(state, message) {
        output.hidden = true;
        output.replaceChildren();
        resultLinks = [];
        activeIndex = -1;
        input.setAttribute("aria-expanded", "false");
        input.removeAttribute("aria-activedescendant");

        if (emptyBox) {
            emptyBox.hidden = false;
            emptyBox.dataset.state = state;
        }
        if (emptyText) {
            emptyText.textContent = message;
        }
        if (state === "empty" || state === "error") {
            announceStatus(message, { immediate: state === "error" });
        } else {
            announceStatus("", { immediate: true });
        }
    }

    function resetSearchState() {
        input.value = "";
        updateClearButton();
        showEmptyState("idle", idleHint);
    }

    function buildIndex() {
        if (indexed || indexLoading || fuseMissing) return;
        if (typeof window.Fuse !== "function") {
            fuseMissing = true;
            if (dialog.open && input.value.trim().length > 0) {
                showEmptyState("error", errorHint);
            }
            return;
        }
        indexLoading = true;
        const baseURL = (dialog.getAttribute("data-url") || "/").replace(
            /\/?$/,
            "/",
        );
        const fetchOptions = { credentials: "same-origin" };
        if ("timeout" in AbortSignal) {
            fetchOptions.signal = AbortSignal.timeout(8000);
        }

        fetch(`${baseURL}index.json`, fetchOptions)
            .then((res) => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return res.json();
            })
            .then((data) => {
                if (typeof window.Fuse !== "function") {
                    fuseMissing = true;
                    indexLoading = false;
                    if (dialog.open && input.value.trim().length > 0) {
                        showEmptyState("error", errorHint);
                    }
                    return;
                }
                fuse = new window.Fuse(data, {
                    shouldSort: true,
                    ignoreLocation: true,
                    threshold: 0.0,
                    keys: [
                        { name: "title", weight: 0.8 },
                        { name: "section", weight: 0.2 },
                        { name: "summary", weight: 0.6 },
                        { name: "content", weight: 0.4 },
                    ],
                });
                indexed = true;
                indexLoading = false;

                // 修复首次加载索引期间用户已输入关键词却无结果的竞态问题
                if (dialog.open && input.value.trim().length > 0) {
                    executeQuery(input.value);
                }
            })
            .catch(() => {
                indexLoading = false;
                if (dialog.open && input.value.trim().length > 0) {
                    showEmptyState("error", errorHint);
                }
            });
    }

    function buildResultItem(item, index) {
        const li = document.createElement("li");
        li.setAttribute("role", "presentation");

        const link = document.createElement("a");
        link.id = `search-result-${index}`;
        link.className = "bf-search-item";
        link.dataset.index = String(index);
        link.setAttribute("role", "option");
        link.setAttribute("aria-selected", "false");
        if (item.externalUrl) {
            link.href = item.externalUrl;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.dataset.external = "true";
        } else {
            link.href = item.permalink || "#";
        }

        const main = document.createElement("div");
        main.className = "bf-search-item-main";

        const titleRow = document.createElement("div");
        titleRow.className = "bf-search-item-title-row";

        const titleEl = document.createElement("span");
        titleEl.className = "bf-search-item-title";
        titleEl.textContent = item.title || "";
        titleRow.appendChild(titleEl);

        if (item.externalUrl) {
            const extEl = document.createElement("span");
            extEl.className = "bf-search-item-external";
            extEl.textContent = item.externalUrl;
            titleRow.appendChild(extEl);
        }
        main.appendChild(titleRow);

        const sectionText = item.section || "";
        const dateText = item.date || "";
        if (sectionText || dateText) {
            const meta = document.createElement("div");
            meta.className = "bf-search-item-meta";

            if (sectionText) {
                const badge = document.createElement("span");
                badge.className = "bf-search-item-badge";
                badge.textContent = sectionText;
                meta.appendChild(badge);
            }
            if (sectionText && dateText) {
                const dot = document.createElement("span");
                dot.className = "bf-search-item-dot";
                dot.setAttribute("aria-hidden", "true");
                dot.textContent = "·";
                meta.appendChild(dot);
            }
            if (dateText) {
                const dateEl = document.createElement("span");
                dateEl.className = "bf-search-item-date";
                dateEl.textContent = dateText;
                meta.appendChild(dateEl);
            }
            main.appendChild(meta);
        }

        // index.json 摘要在构建期已 plainify | htmlUnescape 为纯文本，直接写入 textContent 避免破坏 <dialog>/泛型等技术词条
        const cleanSummary = String(item.summary || "").trim();
        if (cleanSummary) {
            const summaryEl = document.createElement("p");
            summaryEl.className = "bf-search-item-summary";
            summaryEl.textContent = cleanSummary;
            main.appendChild(summaryEl);
        }

        const arrow = document.createElement("span");
        arrow.className = "bf-search-item-arrow";
        arrow.setAttribute("aria-hidden", "true");
        arrow.textContent = isRtl ? "←" : "→";

        link.append(main, arrow);
        li.appendChild(link);
        return { li, link };
    }

    function executeQuery(rawTerm) {
        const term = rawTerm.trim();
        updateClearButton();

        if (!term) {
            showEmptyState("idle", idleHint);
            return;
        }

        if (fuseMissing) {
            showEmptyState("error", errorHint);
            return;
        }

        if (!indexed) {
            showEmptyState("loading", loadingHint);
            buildIndex();
            return;
        }
        if (!fuse) return;

        const results = fuse.search(term);
        if (results.length === 0) {
            const msg = emptyTemplate.replace("%s", term);
            showEmptyState("empty", msg);
            return;
        }

        const renderCount = Math.min(results.length, MAX_RENDERED_RESULTS);
        const fragment = document.createDocumentFragment();
        const links = [];
        for (let i = 0; i < renderCount; i++) {
            const { li, link } = buildResultItem(results[i].item, i);
            fragment.appendChild(li);
            links.push(link);
        }

        output.replaceChildren(fragment);
        output.hidden = false;
        if (emptyBox) emptyBox.hidden = true;

        resultLinks = links;
        activeIndex = -1;
        input.setAttribute("aria-expanded", "true");
        setActiveIndex(0, { scroll: false });

        const body = output.parentElement;
        if (body) body.scrollTop = 0;

        announceStatus(countTemplate.replace("%d", String(results.length)));
    }

    function openSearch({ instant = false } = {}) {
        if (!indexed) buildIndex();

        if (cleanupTimer !== null) {
            window.clearTimeout(cleanupTimer);
            cleanupTimer = null;
        }
        cancelInstantRaf();

        if (dialog.open) {
            if (dialog.hasAttribute("data-closing")) {
                dialog.removeAttribute("data-closing");
                input.focus({ preventScroll: true });
            }
            return;
        }

        hideOpenPopovers();
        closeMobileMenuIfOpen({ restoreFocus: false });
        resetSearchState();
        dialog.removeAttribute("data-closing");

        if (instant) {
            dialog.setAttribute("data-instant", "");
        } else {
            dialog.removeAttribute("data-instant");
        }

        dialog.showModal();
        input.focus({ preventScroll: true });

        if (instant) {
            instantRafOuter = window.requestAnimationFrame(() => {
                instantRafOuter = null;
                instantRafInner = window.requestAnimationFrame(() => {
                    instantRafInner = null;
                    dialog.removeAttribute("data-instant");
                });
            });
        }
    }

    function closeSearch({ instant = false } = {}) {
        if (!dialog.open) return;
        cancelInstantRaf();

        if (instant) {
            dialog.setAttribute("data-instant", "");
            dialog.removeAttribute("data-closing");
            dialog.close();
            return;
        }

        closeTopLayer(dialog, { isPopover: false, timeoutMs: 350 });
    }

    // 触发按钮：点击走平滑过渡
    showButton?.addEventListener("click", () => openSearch({ instant: false }));
    showButtonMobile?.addEventListener("click", () =>
        openSearch({ instant: false }),
    );
    closeBtn?.addEventListener("click", () => closeSearch({ instant: false }));

    // 清除按钮：清空输入并保持焦点在搜索框
    clearBtn?.addEventListener("click", () => {
        resetSearchState();
        input.focus({ preventScroll: true });
    });

    searchForm?.addEventListener("submit", (event) => {
        event.preventDefault();
    });

    // 实时输入检索（兼容粘贴、剪切、拖拽与 IME 上屏）
    input.addEventListener("input", () => {
        executeQuery(input.value);
    });

    // 外链结果点击打开新标签页后主动收起搜索框
    output.addEventListener("click", (event) => {
        const item = event.target?.closest?.('.bf-search-item[data-external="true"]');
        if (item) {
            closeSearch({ instant: true });
        }
    });

    // 键盘在弹窗内的列表导航与 IME 安全提交
    dialog.addEventListener("keydown", (event) => {
        if (event.key === "ArrowDown" && resultLinks.length > 0) {
            event.preventDefault();
            if (document.activeElement !== input) {
                input.focus({ preventScroll: true });
            }
            setActiveIndex(activeIndex + 1, { scroll: true });
            return;
        }

        if (event.key === "ArrowUp" && resultLinks.length > 0) {
            event.preventDefault();
            if (document.activeElement !== input) {
                input.focus({ preventScroll: true });
            }
            setActiveIndex(activeIndex - 1, { scroll: true });
            return;
        }

        if (event.key === "Escape" && document.activeElement === input) {
            // 仅在非 IME 组合态下屏蔽 Chromium <input type="search"> 首次按 Esc 只清文本的行为，与底栏「Esc 关闭」一致
            if (event.isComposing || event.keyCode === 229) {
                return;
            }
            event.preventDefault();
            closeSearch({ instant: false });
            return;
        }

        if (event.key === "Enter" && document.activeElement === input) {
            // 中文/日文/韩文 IME 组合确认期间不劫持 Enter（含 Safari keyCode 229 兼容）
            if (event.isComposing || event.keyCode === 229) {
                return;
            }
            event.preventDefault();
            const activeLink = activeIndex >= 0 ? resultLinks[activeIndex] : null;
            if (activeLink) {
                activeLink.click();
                if (activeLink.dataset.external === "true") {
                    closeSearch({ instant: true });
                }
            }
        }
    });

    // 细指针真实移动时才同步选中态，避免键盘滚动触发静止鼠标误抢焦点
    output.addEventListener("pointermove", (event) => {
        if (event.pointerType !== "mouse") return;
        if (
            event.clientX === lastPointerX &&
            event.clientY === lastPointerY
        ) {
            return;
        }
        lastPointerX = event.clientX;
        lastPointerY = event.clientY;

        const item = event.target?.closest?.(".bf-search-item");
        if (!item) return;
        const idx = Number(item.dataset.index);
        if (Number.isInteger(idx) && idx >= 0 && idx !== activeIndex) {
            setActiveIndex(idx, { scroll: false });
        }
    });

    // Tab 切到某条结果链接时同步高亮状态
    output.addEventListener("focusin", (event) => {
        const item = event.target?.closest?.(".bf-search-item");
        if (!item) return;
        const idx = Number(item.dataset.index);
        if (Number.isInteger(idx) && idx >= 0 && idx !== activeIndex) {
            setActiveIndex(idx, { scroll: false });
        }
    });

    // 拦截 Esc / cancel 以便在不支持 overlay 离场的浏览器中走优雅关闭
    dialog.addEventListener("cancel", (event) => {
        if (!supportsTopLayerExit() && event.cancelable) {
            event.preventDefault();
            closeSearch({ instant: false });
        }
    });

    // 关闭完成后延迟清理状态，避免离场淡出期间内容突然坍缩
    dialog.addEventListener("close", () => {
        cancelInstantRaf();
        clearStatusTimer();
        const wasInstant = dialog.hasAttribute("data-instant");
        dialog.removeAttribute("data-closing");
        dialog.removeAttribute("data-instant");

        if (wasInstant) {
            resetSearchState();
            return;
        }

        if (cleanupTimer !== null) window.clearTimeout(cleanupTimer);
        cleanupTimer = window.setTimeout(() => {
            cleanupTimer = null;
            if (!dialog.open) resetSearchState();
        }, 200);
    });

    // Safari 轻关闭降级
    bindLightDismissFallback(dialog, () => closeSearch({ instant: false }));

    // 全局键盘快捷键：/ 打开，Cmd/Ctrl + K 开关（零延迟瞬开；避免与其他已打开模态框重叠）
    document.addEventListener("keydown", (event) => {
        if (event.isComposing || event.keyCode === 229) return;

        if (
            event.key === "/" &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey
        ) {
            if (
                !dialog.open &&
                !isEditableTarget(document.activeElement) &&
                !document.querySelector("dialog:modal")
            ) {
                event.preventDefault();
                openSearch({ instant: true });
            }
            return;
        }

        if (
            event.key &&
            event.key.toLowerCase() === "k" &&
            (event.metaKey || event.ctrlKey) &&
            !event.altKey
        ) {
            const otherModal = document.querySelector("dialog:modal");
            if (otherModal && otherModal !== dialog) return;
            event.preventDefault();
            if (dialog.open && !dialog.hasAttribute("data-closing")) {
                closeSearch({ instant: true });
            } else {
                openSearch({ instant: true });
            }
        }
    });
}

onDomReady(initSearch);
