// assets/js/smart-toc.js
// 智能大纲 (smartTOC)：零重排偏移缓存、左侧滑轨高亮、平滑 0fr/1fr 子项折叠与容器跟随
(function () {
    "use strict";

    // 视口阅读焦点线：紧随 60px 顶栏 + 20px 留白下方约 30px 处 (110px)
    const SCROLL_FOCUS_THRESHOLD = 110;
    const ACTIVE_CLASS = "active";
    const reducedMotionMq =
        typeof window.matchMedia === "function"
            ? window.matchMedia("(prefers-reduced-motion: reduce)")
            : null;

    let isJumpingToAnchor = false;
    let targetAnchorId = null;
    let jumpTimeout = null;
    let currentActiveId = null;
    let prevActiveLink = null;
    let openPanels = new Set();
    let scrollFollowRafId = null;
    let indicatorRafId = null;
    let offsetsRafId = null;
    let visibleAnchors = [];
    let anchorOffsets = [];
    let docScrollHeight = 0;

    function prefersReducedMotion() {
        return Boolean(reducedMotionMq?.matches);
    }

    function safeDecode(str) {
        if (!str) return "";
        try {
            return decodeURIComponent(str);
        } catch (_) {
            return str;
        }
    }

    function cancelPendingIndicator() {
        if (indicatorRafId) {
            cancelAnimationFrame(indicatorRafId);
            indicatorRafId = null;
        }
    }

    function measureOffsets(validAnchors) {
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

    function getActiveAnchorId(validAnchors) {
        if (isJumpingToAnchor && targetAnchorId) return targetAnchorId;
        if (visibleAnchors.length === 0) {
            measureOffsets(validAnchors);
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

    function wrapCollapsibleSublists(toc) {
        const sublists = [...toc.querySelectorAll("li > ul")];
        sublists.forEach((ul) => {
            if (ul.parentElement?.classList.contains("toc-sub-inner")) return;
            const panel = document.createElement("div");
            panel.className = "toc-sub-panel";
            const inner = document.createElement("div");
            inner.className = "toc-sub-inner";
            ul.parentNode.insertBefore(panel, ul);
            inner.appendChild(ul);
            panel.appendChild(inner);
        });
    }

    function positionIndicator(toc, indicator, link, { instant = false } = {}) {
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

    function updateTOC(
        { toc, tocView, indicator, validAnchors, linkMap, collapseInactive },
        { instantIndicator = false } = {},
    ) {
        if (tocView && tocView.offsetParent === null) return false;

        const activeId = getActiveAnchorId(validAnchors);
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
                    }
                });
                nextOpenPanels.forEach((panel) => {
                    if (!openPanels.has(panel)) {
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
                positionIndicator(toc, indicator, targetLink, {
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

        if (collapseInactive) {
            wrapCollapsibleSublists(toc);
        }

        const indicator = document.createElement("span");
        indicator.className = "toc-active-indicator";
        indicator.setAttribute("aria-hidden", "true");
        toc.appendChild(indicator);

        const config = {
            toc,
            tocView,
            indicator,
            validAnchors,
            linkMap,
            collapseInactive,
        };

        // 同步完成首帧折叠与激活态；updateTOC 已排期单次指示条定位，次帧再开启折叠过渡
        measureOffsets(validAnchors);
        updateTOC(config, { instantIndicator: true });
        tocView?.classList.add("smart-toc-ready");
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                tocView?.classList.add("smart-toc-animated");
            });
        });

        const scheduleOffsetRefresh = () => {
            if (offsetsRafId) return;
            offsetsRafId = requestAnimationFrame(() => {
                offsetsRafId = null;
                measureOffsets(validAnchors);
                const changed = updateTOC(config, { instantIndicator: true });
                if (!changed && prevActiveLink) {
                    cancelPendingIndicator();
                    positionIndicator(toc, indicator, prevActiveLink, {
                        instant: true,
                    });
                }
            });
        };

        // 折叠子项过渡结束或被快速滚动中断时重新校准左侧指示条位置
        const onPanelTransitionFinish = (event) => {
            if (
                event.propertyName === "grid-template-rows" &&
                prevActiveLink
            ) {
                cancelPendingIndicator();
                positionIndicator(toc, indicator, prevActiveLink);
            }
        };
        toc.addEventListener("transitionend", onPanelTransitionFinish);
        toc.addEventListener("transitioncancel", onPanelTransitionFinish);

        toc.addEventListener("click", (event) => {
            const link = event.target?.closest?.('a[href^="#"]');
            if (!link || !toc.contains(link)) return;
            const href = link.getAttribute("href");
            targetAnchorId = safeDecode(href.substring(1));
            isJumpingToAnchor = true;
            updateTOC(config);

            clearTimeout(jumpTimeout);
            jumpTimeout = setTimeout(() => {
                isJumpingToAnchor = false;
                targetAnchorId = null;
            }, 1000);
        });

        const SCROLL_KEYS = new Set([
            "ArrowDown",
            "ArrowUp",
            "PageDown",
            "PageUp",
            "Home",
            "End",
            " ",
        ]);
        const releaseJumpLock = () => {
            if (!isJumpingToAnchor) return;
            isJumpingToAnchor = false;
            targetAnchorId = null;
            clearTimeout(jumpTimeout);
        };
        window.addEventListener("wheel", releaseJumpLock, { passive: true });
        window.addEventListener("touchmove", releaseJumpLock, {
            passive: true,
        });
        window.addEventListener("keydown", (e) => {
            if (isJumpingToAnchor && SCROLL_KEYS.has(e.key)) releaseJumpLock();
        });
        if ("onscrollend" in window) {
            window.addEventListener("scrollend", releaseJumpLock, {
                passive: true,
            });
        }

        let rafId = null;
        const onScroll = () => {
            if (rafId) return;
            rafId = requestAnimationFrame(() => {
                rafId = null;
                updateTOC(config);
            });
        };

        window.addEventListener("scroll", onScroll, { passive: true });
        window.addEventListener("resize", scheduleOffsetRefresh, {
            passive: true,
        });
        window.addEventListener("load", scheduleOffsetRefresh, { once: true });
        window.addEventListener("hashchange", () => {
            const hashId = safeDecode(window.location.hash.substring(1));
            if (isJumpingToAnchor && hashId === targetAnchorId) return;
            currentActiveId = null;
            updateTOC(config);
        });

        // 监听整个 article（含顶部封面/横幅显隐与专栏折叠）以准确同步标题纵向偏移
        const observeRoot =
            document.getElementById("content-column")?.closest("article") ||
            document.body;
        if (observeRoot) {
            if ("ResizeObserver" in window) {
                new ResizeObserver(scheduleOffsetRefresh).observe(observeRoot);
            }
            observeRoot.addEventListener("toggle", scheduleOffsetRefresh, {
                capture: true,
            });
        }

        document.fonts?.ready?.then(scheduleOffsetRefresh);

        if (document.body) {
            new MutationObserver(() => {
                if (!document.body.classList.contains("zen-mode-enable")) {
                    scheduleOffsetRefresh();
                }
            }).observe(document.body, {
                attributes: true,
                attributeFilter: ["class"],
            });
        }

        const desktopMq = window.matchMedia("(min-width: 1024px)");
        desktopMq.addEventListener("change", (e) => {
            if (e.matches) scheduleOffsetRefresh();
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initTOC, { once: true });
    } else {
        initTOC();
    }
})();
