// assets/js/search.js
// 原生 <dialog> 搜索弹窗：快捷键零延迟瞬开、顶层离场兼容、首次索引补查、中文 IME 安全提交与 WAI-ARIA Combobox 导航
(function () {
    "use strict";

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
    if (shortcutHint && !/Mac|iPhone|iPad|iPod/i.test(platform)) {
        shortcutHint.textContent = "Ctrl K";
    }

    if (!dialog || !modal || !input || !output) return;

    const idleHint = dialog.dataset.idleHint || "";
    const emptyTemplate = dialog.dataset.emptyTemplate || "%s";
    const countTemplate = dialog.dataset.countTemplate || "%d";
    const isRtl =
        (document.documentElement.getAttribute("dir") || "").toLowerCase() ===
        "rtl";

    let fuse = null;
    let indexed = false;
    let indexLoading = false;
    let resultLinks = [];
    let activeIndex = -1;
    let lastPointerX = null;
    let lastPointerY = null;
    let cleanupTimer = null;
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
        supportsDisplayTransition =
            window.getComputedStyle(probe).display === "block";
        probe.remove();
        return supportsDisplayTransition;
    }

    function supportsTopLayerExit() {
        return (
            Boolean(window.CSS?.supports?.("overlay", "auto")) &&
            canTransitionDisplay()
        );
    }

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

    function stripHtmlSafe(raw) {
        if (!raw) return "";
        const str = String(raw);
        if (!/[<&]/.test(str)) return str.trim();
        try {
            const doc = new DOMParser().parseFromString(str, "text/html");
            return (doc.body?.textContent || "").trim();
        } catch (_) {
            return str.replace(/<[^>]*>/g, "").trim();
        }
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
        output.textContent = "";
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
        if (statusEl) {
            statusEl.textContent = state === "empty" ? message : "";
        }
    }

    function resetSearchState() {
        input.value = "";
        updateClearButton();
        showEmptyState("idle", idleHint);
    }

    function buildIndex() {
        if (indexed || indexLoading) return;
        indexLoading = true;
        const baseURL = (dialog.getAttribute("data-url") || "/").replace(
            /\/?$/,
            "/",
        );

        fetch(`${baseURL}index.json`, { credentials: "same-origin" })
            .then((res) => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return res.json();
            })
            .then((data) => {
                if (typeof window.Fuse !== "function") {
                    indexLoading = false;
                    return;
                }
                fuse = new window.Fuse(data, {
                    shouldSort: true,
                    ignoreLocation: true,
                    threshold: 0.0,
                    includeMatches: true,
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
            });
    }

    function buildResultItem(item, index) {
        const li = document.createElement("li");
        li.setAttribute("role", "presentation");

        const link = document.createElement("a");
        link.id = `search-result-${index}`;
        link.className = "bf-search-item";
        link.setAttribute("role", "option");
        link.setAttribute("aria-selected", "false");
        if (item.externalUrl) {
            link.href = item.externalUrl;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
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

        const cleanSummary = stripHtmlSafe(item.summary);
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

        link.appendChild(main);
        link.appendChild(arrow);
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

        if (!indexed) {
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

        const fragment = document.createDocumentFragment();
        const links = [];
        for (let i = 0; i < results.length; i++) {
            const { li, link } = buildResultItem(results[i].item, i);
            fragment.appendChild(li);
            links.push(link);
        }

        output.textContent = "";
        output.appendChild(fragment);
        output.hidden = false;
        if (emptyBox) emptyBox.hidden = true;

        resultLinks = links;
        activeIndex = -1;
        input.setAttribute("aria-expanded", "true");
        setActiveIndex(0, { scroll: false });

        const body = output.parentElement;
        if (body) body.scrollTop = 0;

        if (statusEl) {
            statusEl.textContent = countTemplate.replace(
                "%d",
                String(results.length),
            );
        }
    }

    function closeMobileMenuIfOpen() {
        const menuToggle = document.getElementById("mobile-menu-toggle");
        if (menuToggle && menuToggle.checked) {
            menuToggle.checked = false;
            document
                .querySelectorAll(
                    'label[role="button"][for="mobile-menu-toggle"]',
                )
                .forEach((label) => {
                    label.setAttribute("aria-expanded", "false");
                });
        }
    }

    function openSearch({ instant = false } = {}) {
        if (!indexed) buildIndex();

        if (cleanupTimer !== null) {
            window.clearTimeout(cleanupTimer);
            cleanupTimer = null;
        }

        if (dialog.open) {
            if (dialog.hasAttribute("data-closing")) {
                dialog.removeAttribute("data-closing");
                input.focus({ preventScroll: true });
            }
            return;
        }

        closeMobileMenuIfOpen();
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
            window.requestAnimationFrame(() => {
                window.requestAnimationFrame(() => {
                    dialog.removeAttribute("data-instant");
                });
            });
        }
    }

    async function closeSearch({ instant = false } = {}) {
        if (!dialog.open) return;

        if (instant) {
            dialog.setAttribute("data-instant", "");
            dialog.removeAttribute("data-closing");
            dialog.close();
            return;
        }

        if (supportsTopLayerExit()) {
            dialog.removeAttribute("data-closing");
            dialog.close();
            return;
        }

        if (dialog.hasAttribute("data-closing")) return;
        dialog.setAttribute("data-closing", "");

        const animations =
            typeof dialog.getAnimations === "function"
                ? dialog
                      .getAnimations({ subtree: true })
                      .filter((anim) => anim.effect?.target === dialog)
                : [];

        if (animations.length > 0) {
            await Promise.race([
                Promise.allSettled(animations.map((anim) => anim.finished)),
                new Promise((resolve) => window.setTimeout(resolve, 350)),
            ]);
        }

        if (!dialog.hasAttribute("data-closing")) return;
        dialog.removeAttribute("data-closing");
        if (dialog.open) dialog.close();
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
            if (activeIndex >= 0 && resultLinks[activeIndex]) {
                resultLinks[activeIndex].click();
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
        const idx = resultLinks.indexOf(item);
        if (idx !== -1 && idx !== activeIndex) {
            setActiveIndex(idx, { scroll: false });
        }
    });

    // Tab 切到某条结果链接时同步高亮状态
    output.addEventListener("focusin", (event) => {
        const item = event.target?.closest?.(".bf-search-item");
        if (!item) return;
        const idx = resultLinks.indexOf(item);
        if (idx !== -1 && idx !== activeIndex) {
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

    // Safari 轻关闭降级：仅当按下与抬起均落在弹窗外部时才关闭（避免拖选文本误关）
    if (!("closedBy" in HTMLDialogElement.prototype)) {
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
                event.isPrimary &&
                (event.pointerType !== "mouse" || event.button === 0) &&
                event.target === dialog &&
                isOutside(event)
            ) {
                closeSearch({ instant: false });
            }
        });
        dialog.addEventListener("pointercancel", () => {
            pressedOutside = false;
        });
    }

    // 全局键盘快捷键：/ 打开，Cmd/Ctrl + K 开关（零延迟瞬开）
    document.addEventListener("keydown", (event) => {
        if (event.isComposing || event.keyCode === 229) return;

        if (
            event.key === "/" &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey
        ) {
            if (!dialog.open && !isEditableTarget(document.activeElement)) {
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
            event.preventDefault();
            if (dialog.open && !dialog.hasAttribute("data-closing")) {
                closeSearch({ instant: true });
            } else {
                openSearch({ instant: true });
            }
        }
    });
})();
