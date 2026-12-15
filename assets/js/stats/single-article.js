// assets/js/stats/single-article.js
// 单篇文章交互：首屏拉取、克制点赞微动效、串行 1-in-flight 防抖/保活状态机、失败显式反馈与跨标签页安全同步

import {
    formatNum,
    getStorage,
    isBot,
    isLocal,
    parseCssMs,
    prefersReducedMotion,
    queryStatNodes,
    removeStorage,
    safeFetch,
    setStorage,
    unpulse,
} from "./utils.js";
import { setupViewRecorder } from "./view-recorder.js";

const FALLBACK_PLACEHOLDER = "–";

export function initSingleArticle({ visitorId, isAdminBypass }) {
    const singleHeader = document.getElementById("single_header");
    if (!singleHeader) return null;

    const likeBtn = singleHeader.querySelector("#button_likes");
    const viewSpan = singleHeader.querySelector("span[id^='views_']");
    const rawId = likeBtn
        ? likeBtn.getAttribute("data-post-id")
        : viewSpan?.id.replace(/^views_/, "") || null;

    if (!rawId || rawId === "null") return null;

    const viewsNodes = queryStatNodes("views_", rawId);
    const likesNodes = queryStatNodes("likes_", rawId);
    const likeTipEl = document.getElementById("button_likes_tip");
    const liveRegion = document.getElementById("likes_live_" + rawId);

    const storageKeyView = "viewed_" + rawId;
    const storageKeyLike = "liked_" + rawId;

    const titleLike = likeBtn?.getAttribute("data-title-like") || "点赞";
    const titleLiked =
        likeBtn?.getAttribute("data-title-liked") || "已赞 (再次点击取消)";
    const rawFailedAttr = likeBtn?.getAttribute("data-failed") || "";
    const titleFailed =
        (rawFailedAttr && rawFailedAttr !== "true" ? rawFailedAttr : "") ||
        likeTipEl?.textContent?.trim() ||
        "点赞失败，请稍后再试";
    if (likeBtn && rawFailedAttr && rawFailedAttr !== "true") {
        likeBtn.removeAttribute("data-failed");
    }

    let isLiked = getStorage(storageKeyLike) === "true";
    let initialLiked = isLiked;
    let currentLikes = 0;
    let confirmedLikes = 0;
    let lastRenderedLikes = null;
    let hasLoadedStats = false;
    let hasUserInteracted = false;
    let hasExternalSync = false;
    let hasLikedSettled = false;
    let maxRenderedViews = -1;

    let debounceTimer = null;
    let burstTimer = null;
    let failTipTimer = null;
    let inflight = false;
    let inflightTargetLiked = null;
    let queuedAfterInflight = false;
    let likeRequestSeq = 0;
    let isUnloading = false;
    let lastLiveMsg = "";
    let cachedParticleMetrics = null;

    const setLikeStorage = (liked) => {
        const stored = getStorage(storageKeyLike) === "true";
        if (liked === stored) return;
        if (liked) setStorage(storageKeyLike, "true");
        else removeStorage(storageKeyLike);
    };

    const announceLive = (msg) => {
        if (!liveRegion || !msg) return;
        const next = msg === lastLiveMsg ? msg + "\u00A0" : msg;
        lastLiveMsg = next;
        liveRegion.textContent = next;
    };

    const clearLikeFailed = () => {
        if (failTipTimer) {
            clearTimeout(failTipTimer);
            failTipTimer = null;
        }
        likeBtn?.removeAttribute("data-failed");
    };

    const showLikeFailed = (msg = titleFailed) => {
        if (likeTipEl) likeTipEl.textContent = msg;
        if (likeBtn) {
            likeBtn.setAttribute("data-failed", "true");
            if (failTipTimer) clearTimeout(failTipTimer);
            failTipTimer = window.setTimeout(() => {
                failTipTimer = null;
                likeBtn.removeAttribute("data-failed");
            }, 2500);
        }
        announceLive(msg);
    };

    const renderLikesCount = (count, { animate = false } = {}) => {
        const prev = lastRenderedLikes;
        const shouldAnimate = animate && prev !== null && prev !== count;
        const dir = prev !== null && count < prev ? -1 : 1;
        lastRenderedLikes = count;
        const text = formatNum(count);
        likesNodes.forEach((el) =>
            unpulse(el, text, { animate: shouldAnimate, dir }),
        );
    };

    const renderLikesPlaceholder = () => {
        lastRenderedLikes = null;
        likesNodes.forEach((el) => unpulse(el, FALLBACK_PLACEHOLDER));
    };

    function updateViews(count, { animate = false } = {}) {
        if (typeof count !== "number" || count < maxRenderedViews) return;
        const prev = maxRenderedViews;
        const shouldAnimate = animate && prev >= 0 && count > prev;
        maxRenderedViews = count;
        const text = formatNum(maxRenderedViews);
        viewsNodes.forEach((el) =>
            unpulse(el, text, { animate: shouldAnimate, dir: 1 }),
        );
    }

    function clearLikeCelebration() {
        if (burstTimer) {
            clearTimeout(burstTimer);
            burstTimer = null;
        }
        if (likeBtn) {
            likeBtn.classList.remove("is-popping", "is-bursting");
        }
    }

    function triggerLikeCelebration() {
        if (!likeBtn || prefersReducedMotion()) return;
        clearLikeCelebration();

        if (!cachedParticleMetrics) {
            const cs = getComputedStyle(likeBtn);
            cachedParticleMetrics = {
                baseDist:
                    parseFloat(cs.getPropertyValue("--like-particle-dist")) ||
                    14,
                baseDur: parseCssMs(
                    cs.getPropertyValue("--like-particle-dur"),
                    520,
                ),
            };
        }

        const { baseDist, baseDur } = cachedParticleMetrics;
        const dots = likeBtn.querySelectorAll(".t-like-particles i");
        const total = dots.length || 8;

        dots.forEach((dot, i) => {
            const angle =
                (i / total) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
            const dist = baseDist * (0.78 + Math.random() * 0.44);
            const px = Math.cos(angle) * dist;
            const py = Math.sin(angle) * dist;
            const dur = Math.round(baseDur * (0.85 + Math.random() * 0.3));
            const delay = Math.round(Math.random() * 45);
            const size = (0.8 + Math.random() * 0.45).toFixed(2);
            const endScale = (0.4 + Math.random() * 0.3).toFixed(2);

            dot.style.setProperty("--px", `${px.toFixed(1)}px`);
            dot.style.setProperty("--py", `${py.toFixed(1)}px`);
            dot.style.setProperty("--pdur", `${dur}ms`);
            dot.style.setProperty("--pdelay", `${delay}ms`);
            dot.style.setProperty("--psize", size);
            dot.style.setProperty("--p-end-scale", endScale);
        });

        void likeBtn.offsetWidth;
        likeBtn.classList.add("is-popping", "is-bursting");
        burstTimer = window.setTimeout(() => {
            burstTimer = null;
            likeBtn.classList.remove("is-popping", "is-bursting");
        }, Math.round(baseDur * 1.25) + 60);
    }

    function renderLikeUI(liked, liveMsg, { celebrate = false } = {}) {
        if (!likeBtn) return;
        likeBtn.setAttribute("data-liked", String(liked));
        likeBtn.classList.toggle("liked", liked);
        likeBtn.setAttribute("aria-pressed", String(liked));
        // 保持静态无障碍名称（aria-label="点赞"），仅更新视觉悬停 title，避免与 aria-pressed 冲突
        likeBtn.setAttribute("title", liked ? titleLiked : titleLike);
        if (liveMsg) announceLive(liveMsg);

        if (celebrate && liked) {
            triggerLikeCelebration();
        } else if (!liked) {
            clearLikeCelebration();
        }
    }

    function reconcileServerLikes(
        serverLikes,
        serverLiked,
        expectedLiked,
        { animate = false, fromInitialGet = false } = {},
    ) {
        hasLoadedStats = true;
        confirmedLikes = serverLikes;
        if (typeof serverLiked === "boolean") {
            initialLiked = serverLiked;
        }

        const shouldAdoptServer =
            expectedLiked === undefined
                ? !hasUserInteracted && !hasExternalSync
                : isLiked === expectedLiked;

        if (shouldAdoptServer) {
            isLiked = initialLiked;
            renderLikeUI(isLiked);
            // 首屏 GET 仅在未收到跨标签页同步且状态确有变化时更新缓存，杜绝跨标签页乒乓撤回
            if (!fromInitialGet || !hasExternalSync) {
                setLikeStorage(isLiked);
            }
            currentLikes = confirmedLikes;
        } else {
            const diff = Number(isLiked) - Number(initialLiked);
            currentLikes = Math.max(0, confirmedLikes + diff);
        }
        renderLikesCount(currentLikes, { animate });
    }

    function dispatchLikeSync(useKeepalive = false) {
        if (debounceTimer) {
            clearTimeout(debounceTimer);
            debounceTimer = null;
        }

        if (useKeepalive) {
            const baseline = inflight ? inflightTargetLiked : initialLiked;
            if (isLiked === baseline) return;
            const targetLiked = isLiked;
            const payload = {
                id: rawId,
                action: targetLiked ? "like" : "unlike",
            };
            if (visitorId) payload.vid = visitorId;
            safeFetch("/api/stats", {
                method: "POST",
                keepalive: true,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            }).catch(() => {});
            return;
        }

        // 串行 1-in-flight 状态机：禁止客户端 abort 正在执行的相反写入，避免 D1 乱序漂移
        if (inflight) {
            if (isLiked !== inflightTargetLiked) {
                queuedAfterInflight = true;
            }
            return;
        }

        if (isLiked === initialLiked) return;

        const targetLiked = isLiked;
        const seq = ++likeRequestSeq;
        inflight = true;
        inflightTargetLiked = targetLiked;
        queuedAfterInflight = false;

        const payload = {
            id: rawId,
            action: targetLiked ? "like" : "unlike",
        };
        if (visitorId) payload.vid = visitorId;

        safeFetch("/api/stats", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        })
            .then((r) => {
                if (!r.ok) throw new Error("HTTP " + r.status);
                return r.json();
            })
            .then((res) => {
                if (seq !== likeRequestSeq) return;
                inflight = false;
                inflightTargetLiked = null;

                if (res && !res.warning && !res.botIgnored) {
                    hasLikedSettled = true;
                    if (typeof res.likes === "number") {
                        const serverLiked =
                            typeof res.userLiked === "boolean"
                                ? res.userLiked
                                : targetLiked;
                        reconcileServerLikes(
                            res.likes,
                            serverLiked,
                            targetLiked,
                            { animate: true },
                        );
                    }
                } else {
                    throw new Error("Stats backend unavailable");
                }

                if (
                    (queuedAfterInflight || isLiked !== initialLiked) &&
                    !debounceTimer
                ) {
                    queuedAfterInflight = false;
                    dispatchLikeSync(false);
                }
            })
            .catch(() => {
                if (seq !== likeRequestSeq) return;
                inflight = false;
                inflightTargetLiked = null;
                if (isUnloading) return;

                // 若失败期间用户已再次点击（存在新防抖或排队意图），不回滚覆盖用户新操作
                if (debounceTimer !== null) {
                    queuedAfterInflight = false;
                    return;
                }
                if (queuedAfterInflight) {
                    queuedAfterInflight = false;
                    if (isLiked !== initialLiked) {
                        dispatchLikeSync(false);
                        return;
                    }
                }

                hasLikedSettled = true;
                isLiked = initialLiked;
                currentLikes = confirmedLikes;
                renderLikeUI(isLiked);
                setLikeStorage(isLiked);
                if (hasLoadedStats) {
                    renderLikesCount(currentLikes, { animate: true });
                } else {
                    renderLikesPlaceholder();
                }
                showLikeFailed(titleFailed);
            });
    }

    // 冷启动仅静默同步外观，绝不触发点击庆祝动效
    renderLikeUI(isLiked);

    // 1. 首屏拉取真实统计并核验点赞状态（无 vid 时省略参数以命中公共 CDN 缓存）
    const getUrl = visitorId
        ? "/api/stats?id=" +
          encodeURIComponent(rawId) +
          "&vid=" +
          encodeURIComponent(visitorId)
        : "/api/stats?id=" + encodeURIComponent(rawId);

    safeFetch(getUrl)
        .then((r) => {
            if (!r.ok) throw new Error("HTTP " + r.status);
            return r.json();
        })
        .then((data) => {
            if (!data || data.warning || data.botIgnored) {
                throw new Error("Unavailable stats response");
            }
            updateViews(data.views, { animate: false });
            if (typeof data.likes === "number" && !hasLikedSettled) {
                reconcileServerLikes(data.likes, data.userLiked, undefined, {
                    animate: false,
                    fromInitialGet: true,
                });
            }
        })
        .catch(() => {
            if (maxRenderedViews < 0) {
                viewsNodes.forEach((el) => unpulse(el, FALLBACK_PLACEHOLDER));
            }
            if (!hasLoadedStats && !hasLikedSettled) {
                renderLikesPlaceholder();
            }
        });

    // 2. 启动真实阅读门禁上报
    const cancelViewRecorder = setupViewRecorder({
        rawId,
        visitorId,
        storageKeyView,
        disabled: isLocal || isBot || isAdminBypass,
        onReportData: (data) => {
            if (data.warning || data.botIgnored) return;
            updateViews(data.views, { animate: true });
            if (
                typeof data.likes === "number" &&
                !hasUserInteracted &&
                !hasExternalSync &&
                !hasLikedSettled
            ) {
                reconcileServerLikes(data.likes, data.userLiked, undefined, {
                    animate: true,
                    fromInitialGet: true,
                });
            }
        },
    });

    // 3. 点赞乐观更新 + 450ms 防抖 + 离页仅冲刷未发出的防抖状态
    if (likeBtn) {
        likeBtn.addEventListener("click", () => {
            clearLikeFailed();
            hasUserInteracted = true;
            isLiked = !isLiked;

            if (hasLoadedStats) {
                currentLikes = Math.max(0, currentLikes + (isLiked ? 1 : -1));
                renderLikesCount(currentLikes, { animate: true });
            }

            renderLikeUI(isLiked, isLiked ? "已点赞" : "已取消点赞", {
                celebrate: true,
            });
            setLikeStorage(isLiked);

            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => dispatchLikeSync(false), 450);
        });

        const flushPendingLike = () => {
            if (debounceTimer !== null) {
                dispatchLikeSync(true);
            }
        };
        window.addEventListener("pagehide", () => {
            isUnloading = true;
            flushPendingLike();
        });
        window.addEventListener("pageshow", () => {
            isUnloading = false;
        });
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "hidden") flushPendingLike();
        });
    }

    // 4. 跨标签页状态同步（含 localStorage.clear() key === null 场景）
    window.addEventListener("storage", (e) => {
        if (e.key === null) {
            hasExternalSync = true;
            clearTimeout(debounceTimer);
            debounceTimer = null;
            queuedAfterInflight = false;
            likeRequestSeq++;
            inflight = false;
            inflightTargetLiked = null;
            if (isLiked) {
                isLiked = false;
                initialLiked = false;
                renderLikeUI(false);
            }
            return;
        }

        if (e.key === storageKeyLike) {
            const remoteLiked = e.newValue === "true";
            hasExternalSync = true;
            hasUserInteracted = true;
            clearTimeout(debounceTimer);
            debounceTimer = null;
            queuedAfterInflight = false;
            likeRequestSeq++;
            inflight = false;
            inflightTargetLiked = null;

            if (remoteLiked !== isLiked) {
                const delta = remoteLiked ? 1 : -1;
                isLiked = remoteLiked;
                initialLiked = remoteLiked;
                if (hasLoadedStats) {
                    confirmedLikes = Math.max(0, confirmedLikes + delta);
                    currentLikes = Math.max(0, currentLikes + delta);
                    renderLikesCount(currentLikes, { animate: true });
                }
                renderLikeUI(isLiked);
            }
        } else if (
            e.key === storageKeyView &&
            e.newValue &&
            cancelViewRecorder
        ) {
            cancelViewRecorder();
        }
    });

    return rawId;
}
