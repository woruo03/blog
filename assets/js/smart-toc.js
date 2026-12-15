// assets/js/smart-toc.js
// 智能大纲 (smartTOC)：桌面端断点门控、零重排偏移缓存、左侧滑轨高亮、inert 无障碍子项折叠与滚动完成判定

import {
    onDomReady,
    prefersReducedMotion,
    safeDecode,
} from "./shared/top-layer.js";

// 视口阅读焦点线：紧随 60px 顶栏 + 20px 留白下方约 30px 处 (110px)
const SCROLL_FOCUS_THRESHOLD = 110;
const ACTIVE_CLASS = "active";
const DESKTOP_TOC_MQ = "(min-width: 1024px)";
const SCROLL_KEYS = new Set([
    "ArrowDown",
    "ArrowUp",
    "PageDown",
    "PageUp",
    "Home",
    "End",
    " ",
]);

function initTOC() {
    const toc = document.getElementById("TableOfContents");
    if (!toc) return;
    const tocView = document.getElementById("TOCView");
    const collapseInactive = tocView?.dataset.collapseUnfocused === "true";

    // 先匹配有效标题锚点，若无有效目标则保持原生展开状态并直接退出
    const linkMap = new Map();
    toc.querySelectorAll('a[href^="#"]').forEach((link) => {
        const targetId = safeDecode(
            (link.getAttribute("href") || "").replace(/^#/, ""),
        );
        if (targetId) linkMap.set(targetId, link);
    });

    const validAnchors = [...document.querySelectorAll(".anchor")]
        .map((anchor) => ({
            el: anchor.parentElement || anchor,
            id: safeDecode(anchor.id),
        }))
        .filter((item) => linkMap.has(item.id));

    if (!validAnchors.length) return;

    let isJumpingToAnchor = false;
    let targetAnchorId = null;
    let jumpIdleTimer = null;
    let jumpMaxTimer = null;
    let currentActiveId = null;
    let prevActiveLink = null;
    let openPanels = new Set();
    let scrollFollowRafId = null;
    let indicatorRafId = null;
    let offsetsRafId = null;
    let scrollRafId = null;
    let visibleAnchors = [];
    let anchorOffsets = [];
    let docScrollHeight = 0;
    let desktopEnabled = false;
    let initializedDom = false;
    let indicator = null;
    let resizeObserver = null;
    let bodyObserver = null;
    let prevIsZen = Boolean(
        document.body?.classList.contains("zen-mode-enable"),
    );

    function cancelPendingIndicator() {
        if (indicatorRafId) {
            cancelAnimationFrame(indicatorRafId);
            indicatorRafId = null;
        }
    }

    function clearJumpTimers() {
        if (jumpIdleTimer) {
            clearTimeout(jumpIdleTimer);
            jumpIdleTimer = null;
        }
        if (jumpMaxTimer) {
            clearTimeout(jumpMaxTimer);
            jumpMaxTimer = null;
        }
    }

    function releaseJumpLock() {
        if (!isJumpingToAnchor) return;
        isJumpingToAnchor = false;
        targetAnchorId = null;
        clearJumpTimers();
    }

    function measureOffsets() {
        if (!desktopEnabled || (tocView && tocView.offsetParent === null)) {
            return;
        }
        const scrollY = window.scrollY;
        visibleAnchors = [];
        anchorOffsets = [];
        for (const item of validAnchors) {
            // 跳过折叠 <details> 或隐藏标签页内的标题，确保偏移数组单调有序
            if (item.el.offsetParent === null) continue;
            visibleAnchors.push(item);
            anchorOffsets.push(item.el.getBoundingClientRect().top + scrollY);
        }
        docScrollHeight = document.documentElement.scrollHeight;
    }

    function getActiveAnchorId() {
        if (isJumpingToAnchor && targetAnchorId) return targetAnchorId;
        if (visibleAnchors.length === 0) {
            measureOffsets();
            if (visibleAnchors.length === 0) return "";
        }

        const scrollY = window.scrollY;
        const viewportHeight = window.innerHeight;
        const canScroll = docScrollHeight > viewportHeight + 1;
        if (!canScroll) {
            const fromHash = safeDecode(window.location.hash.substring(1));
            if (fromHash && visibleAnchors.some((a) => a.id === fromHash)) {
                return fromHash;
            }
        }

        const focusY = scrollY + SCROLL_FOCUS_THRESHOLD;
        let low = 0;
        let high = visibleAnchors.length - 1;
        let candidateIndex = -1;
        while (low <= high) {
            const mid = (low + high) >> 1;
            if (anchorOffsets[mid] <= focusY) {
                candidateIndex = mid;
                low = mid + 1;
            } else {
                high = mid - 1;
            }
        }
        if (candidateIndex === -1) candidateIndex = 0;

        // 物理触底推进：仅当当前标题已滚出视口顶边且下一标题进入视口时自然推进
        const isAtBottom = scrollY + viewportHeight >= docScrollHeight - 20;
        if (isAtBottom) {
            while (candidateIndex < visibleAnchors.length - 1) {
                if (anchorOffsets[candidateIndex] > scrollY) {
                    break;
                }
                if (
                    anchorOffsets[candidateIndex + 1] <
                    scrollY + viewportHeight
                ) {
                    candidateIndex++;
                } else {
                    break;
                }
            }
        }

        return visibleAnchors[candidateIndex].id;
    }

    function wrapCollapsibleSublists() {
        const sublists = [...toc.querySelectorAll("li > ul")];
        sublists.forEach((ul) => {
            if (ul.parentElement?.classList.contains("toc-sub-inner")) return;
            const panel = document.createElement("div");
            panel.className = "toc-sub-panel";
            panel.inert = true;
            const inner = document.createElement("div");
            inner.className = "toc-sub-inner";
            ul.parentNode.insertBefore(panel, ul);
            inner.appendChild(ul);
            panel.appendChild(inner);
        });
    }

    function positionIndicator(link, { instant = false } = {}) {
        if (!indicator) return;
        if (!link || link.offsetParent === null) {
            indicator.style.opacity = "0";
            return;
        }
        const tocRect = toc.getBoundingClientRect();
        const linkRect = link.getBoundingClientRect();
        if (linkRect.height <= 0) {
            indicator.style.opacity = "0";
            return;
        }
        const top = linkRect.top - tocRect.top;
        const height = Math.max(linkRect.height, 14);
        const transformVal = `translateY(${top.toFixed(1)}px) scaleY(${height.toFixed(1)})`;

        if (instant || prefersReducedMotion()) {
            indicator.style.transition = "none";
            indicator.style.transform = transformVal;
            indicator.style.opacity = "1";
            void indicator.offsetWidth;
            indicator.style.transition = "";
        } else {
            indicator.style.transform = transformVal;
            indicator.style.opacity = "1";
        }
    }

    function updateTOC({ instantIndicator = false } = {}) {
        if (!desktopEnabled || (tocView && tocView.offsetParent === null)) {
            return false;
        }

        const activeId = getActiveAnchorId();
        if (!activeId || activeId === currentActiveId) return false;
        currentActiveId = activeId;

        const nextActiveLink = linkMap.get(activeId);

        if (prevActiveLink && prevActiveLink !== nextActiveLink) {
            prevActiveLink.classList.remove(ACTIVE_CLASS);
            prevActiveLink.removeAttribute("aria-current");
        }

        if (nextActiveLink) {
            nextActiveLink.classList.add(ACTIVE_CLASS);
            nextActiveLink.setAttribute("aria-current", "location");

            if (collapseInactive) {
                const nextOpenPanels = new Set();
                let el = nextActiveLink.parentElement;
                while (el && el !== toc) {
                    if (el.classList.contains("toc-sub-panel")) {
                        nextOpenPanels.add(el);
                    }
                    el = el.parentElement;
                }
                const directChildPanel = nextActiveLink
                    .closest("li")
                    ?.querySelector(":scope > .toc-sub-panel");
                if (directChildPanel) nextOpenPanels.add(directChildPanel);

                openPanels.forEach((panel) => {
                    if (!nextOpenPanels.has(panel)) {
                        panel.classList.remove("toc-open");
                        panel.inert = true;
                    }
                });
                nextOpenPanels.forEach((panel) => {
                    if (!openPanels.has(panel)) {
                        panel.inert = false;
                        panel.classList.add("toc-open");
                    }
                });
                openPanels = nextOpenPanels;
            }

            // 指示条定位与容器内部滚动跟随延后至下一帧，避免读写交错重排
            cancelPendingIndicator();
            const targetLink = nextActiveLink;
            indicatorRafId = requestAnimationFrame(() => {
                indicatorRafId = null;
                positionIndicator(targetLink, {
                    instant: instantIndicator,
                });
            });

            if (!isJumpingToAnchor && tocView && window.scrollY > 0) {
                if (scrollFollowRafId) cancelAnimationFrame(scrollFollowRafId);
                const followTarget = nextActiveLink;
                scrollFollowRafId = requestAnimationFrame(() => {
                    scrollFollowRafId = null;
                    const viewRect = tocView.getBoundingClientRect();
                    const linkRect = followTarget.getBoundingClientRect();
                    if (
                        linkRect.top < viewRect.top + 20 ||
                        linkRect.bottom > viewRect.bottom - 20
                    ) {
                        const nextTop =
                            tocView.scrollTop +
                            (linkRect.top - viewRect.top - viewRect.height / 3);
                        tocView.scrollTo({
                            top: Math.max(0, nextTop),
                            behavior: prefersReducedMotion()
                                ? "auto"
                                : "smooth",
                        });
                    }
                });
            }

            prevActiveLink = nextActiveLink;
        }
        return true;
    }

    const scheduleOffsetRefresh = () => {
        if (!desktopEnabled || offsetsRafId) return;
        offsetsRafId = requestAnimationFrame(() => {
            offsetsRafId = null;
            if (!desktopEnabled) return;
            measureOffsets();
            const changed = updateTOC({ instantIndicator: true });
            if (!changed && prevActiveLink) {
                cancelPendingIndicator();
                positionIndicator(prevActiveLink, { instant: true });
            }
        });
    };

    const onScroll = () => {
        if (isJumpingToAnchor && !("onscrollend" in window)) {
            clearTimeout(jumpIdleTimer);
            jumpIdleTimer = setTimeout(releaseJumpLock, 200);
        }
        if (scrollRafId) return;
        scrollRafId = requestAnimationFrame(() => {
            scrollRafId = null;
            updateTOC();
        });
    };

    const onKeydown = (e) => {
        if (isJumpingToAnchor && SCROLL_KEYS.has(e.key)) releaseJumpLock();
    };

    const onHashChange = () => {
        const hashId = safeDecode(window.location.hash.substring(1));
        if (isJumpingToAnchor && hashId === targetAnchorId) return;
        currentActiveId = null;
        updateTOC();
    };

    const onPanelTransitionFinish = (event) => {
        if (event.propertyName === "grid-template-rows" && prevActiveLink) {
            cancelPendingIndicator();
            positionIndicator(prevActiveLink);
        }
    };

    const onTocClick = (event) => {
        if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
        ) {
            return;
        }
        const link = event.target?.closest?.('a[href^="#"]');
        if (!link || !toc.contains(link)) return;
        const href = link.getAttribute("href");
        targetAnchorId = safeDecode(href.substring(1));
        isJumpingToAnchor = true;
        updateTOC();

        clearJumpTimers();
        // scrollend 不触发（例如目标已在视口内）或浏览器不支持 scrollend 时的空闲兜底
        jumpIdleTimer = setTimeout(releaseJumpLock, 250);
        jumpMaxTimer = setTimeout(releaseJumpLock, 2500);
    };

    const observeRoot =
        document.getElementById("content-column")?.closest("article") ||
        document.body;

    function ensureDomInitialized() {
        if (initializedDom) return;
        initializedDom = true;
        if (collapseInactive) {
            wrapCollapsibleSublists();
        }
        indicator = document.createElement("span");
        indicator.className = "toc-active-indicator";
        indicator.setAttribute("aria-hidden", "true");
        toc.appendChild(indicator);

        toc.addEventListener("transitionend", onPanelTransitionFinish);
        toc.addEventListener("transitioncancel", onPanelTransitionFinish);
        toc.addEventListener("click", onTocClick);
    }

    function enableDesktop() {
        if (desktopEnabled) return;
        desktopEnabled = true;
        ensureDomInitialized();

        measureOffsets();
        currentActiveId = null;
        updateTOC({ instantIndicator: true });
        tocView?.classList.add("smart-toc-ready");
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                if (desktopEnabled) tocView?.classList.add("smart-toc-animated");
            });
        });

        window.addEventListener("scroll", onScroll, { passive: true });
        window.addEventListener("resize", scheduleOffsetRefresh, {
            passive: true,
        });
        window.addEventListener("pageshow", scheduleOffsetRefresh);
        window.addEventListener("hashchange", onHashChange);
        window.addEventListener("wheel", releaseJumpLock, { passive: true });
        window.addEventListener("touchmove", releaseJumpLock, {
            passive: true,
        });
        window.addEventListener("keydown", onKeydown);
        if ("onscrollend" in window) {
            window.addEventListener("scrollend", releaseJumpLock, {
                passive: true,
            });
        }
        if (document.readyState !== "complete") {
            window.addEventListener("load", scheduleOffsetRefresh, {
                once: true,
            });
        }

        if (observeRoot) {
            if ("ResizeObserver" in window) {
                resizeObserver = new ResizeObserver(scheduleOffsetRefresh);
                resizeObserver.observe(observeRoot);
            }
            observeRoot.addEventListener("toggle", scheduleOffsetRefresh, {
                capture: true,
            });
        }

        document.fonts?.ready?.then(() => {
            if (desktopEnabled) scheduleOffsetRefresh();
        });

        if (document.body) {
            prevIsZen = document.body.classList.contains("zen-mode-enable");
            bodyObserver = new MutationObserver(() => {
                const isZen =
                    document.body.classList.contains("zen-mode-enable");
                if (isZen === prevIsZen) return;
                prevIsZen = isZen;
                if (!isZen) scheduleOffsetRefresh();
            });
            bodyObserver.observe(document.body, {
                attributes: true,
                attributeFilter: ["class"],
            });
        }
    }

    function disableDesktop() {
        if (!desktopEnabled) return;
        desktopEnabled = false;
        releaseJumpLock();
        cancelPendingIndicator();
        if (scrollFollowRafId) {
            cancelAnimationFrame(scrollFollowRafId);
            scrollFollowRafId = null;
        }
        if (offsetsRafId) {
            cancelAnimationFrame(offsetsRafId);
            offsetsRafId = null;
        }
        if (scrollRafId) {
            cancelAnimationFrame(scrollRafId);
            scrollRafId = null;
        }

        window.removeEventListener("scroll", onScroll);
        window.removeEventListener("resize", scheduleOffsetRefresh);
        window.removeEventListener("pageshow", scheduleOffsetRefresh);
        window.removeEventListener("hashchange", onHashChange);
        window.removeEventListener("wheel", releaseJumpLock);
        window.removeEventListener("touchmove", releaseJumpLock);
        window.removeEventListener("keydown", onKeydown);
        if ("onscrollend" in window) {
            window.removeEventListener("scrollend", releaseJumpLock);
        }
        window.removeEventListener("load", scheduleOffsetRefresh);

        if (resizeObserver) {
            resizeObserver.disconnect();
            resizeObserver = null;
        }
        if (observeRoot) {
            observeRoot.removeEventListener("toggle", scheduleOffsetRefresh, {
                capture: true,
            });
        }
        if (bodyObserver) {
            bodyObserver.disconnect();
            bodyObserver = null;
        }
    }

    const desktopMq = window.matchMedia?.(DESKTOP_TOC_MQ);
    if (!desktopMq || desktopMq.matches) {
        enableDesktop();
    }
    desktopMq?.addEventListener?.("change", (event) => {
        if (event.matches) enableDesktop();
        else disableDesktop();
    });
}

onDomReady(initTOC);
