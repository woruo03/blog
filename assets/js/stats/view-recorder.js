// assets/js/stats/view-recorder.js
// 真实阅读门禁：停留 >= 6 秒，或滚动 >= 30% 且停留 >= 3.5 秒才上报浏览量（24 小时冷却）

import { getStorage, safeFetch, setStorage } from "./utils.js";

const VIEW_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export function setupViewRecorder({
    rawId,
    visitorId,
    storageKeyView,
    disabled,
    onReportData,
}) {
    const cachedTs = Number(getStorage(storageKeyView));
    const inCooldown =
        Number.isFinite(cachedTs) &&
        cachedTs > 0 &&
        Date.now() - cachedTs < VIEW_COOLDOWN_MS;
    if (disabled || inCooldown) return null;

    let reported = false;
    let activeDwellMs = 0;
    let lastActiveTimestamp = document.hidden ? 0 : Date.now();
    let dwellTimer = null;
    let scrollCheckTimer = null;
    let scrollRafId = null;

    function getTimelineForegroundMs() {
        if (
            typeof performance === "undefined" ||
            typeof performance.getEntriesByType !== "function"
        ) {
            return null;
        }
        const entries = performance.getEntriesByType("visibility-state");
        if (!entries || entries.length === 0) return null;
        let total = 0;
        for (let i = 0; i < entries.length; i++) {
            if (entries[i].name === "visible") {
                const end =
                    i + 1 < entries.length
                        ? entries[i + 1].startTime
                        : performance.now();
                total += Math.max(0, end - entries[i].startTime);
            }
        }
        return total;
    }

    const getCurrentActiveDwell = () => {
        const timelineMs = getTimelineForegroundMs();
        if (timelineMs !== null) return timelineMs;
        return (
            activeDwellMs +
            (!document.hidden && lastActiveTimestamp > 0
                ? Date.now() - lastActiveTimestamp
                : 0)
        );
    };

    function cancel() {
        reported = true;
        clearTimeout(dwellTimer);
        clearTimeout(scrollCheckTimer);
        dwellTimer = null;
        scrollCheckTimer = null;
        if (scrollRafId !== null) {
            cancelAnimationFrame(scrollRafId);
            scrollRafId = null;
        }
        window.removeEventListener("scroll", onScroll);
        document.removeEventListener("visibilitychange", onVisibilityChange);
    }

    function triggerReport() {
        if (reported) return;
        cancel();

        const payload = { id: rawId, action: "view" };
        if (visitorId) payload.vid = visitorId;

        safeFetch("/api/stats", {
            method: "POST",
            keepalive: true,
            priority: "low",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        })
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                if (!data) return;
                if (!data.warning && !data.botIgnored) {
                    setStorage(storageKeyView, String(Date.now()));
                    onReportData(data);
                }
            })
            .catch(() => {});
    }

    function scheduleDwellTimer() {
        clearTimeout(dwellTimer);
        dwellTimer = null;
        if (document.hidden || reported) return;
        const remaining = Math.max(0, 6000 - getCurrentActiveDwell());
        if (remaining === 0) triggerReport();
        else dwellTimer = setTimeout(triggerReport, remaining);
    }

    function checkScrollEngagement() {
        if (document.hidden || reported) return;
        const scrollable =
            document.documentElement.scrollHeight - window.innerHeight;
        if (scrollable <= 0 || window.scrollY / scrollable < 0.3) return;

        const current = getCurrentActiveDwell();
        if (current >= 3500) {
            triggerReport();
        } else if (!scrollCheckTimer) {
            scrollCheckTimer = setTimeout(() => {
                scrollCheckTimer = null;
                if (!document.hidden && !reported) triggerReport();
            }, 3500 - current);
        }
    }

    function onScroll() {
        if (scrollRafId !== null) return;
        scrollRafId = requestAnimationFrame(() => {
            scrollRafId = null;
            checkScrollEngagement();
        });
    }

    function onVisibilityChange() {
        if (document.hidden) {
            if (lastActiveTimestamp > 0) {
                activeDwellMs += Date.now() - lastActiveTimestamp;
                lastActiveTimestamp = 0;
            }
            clearTimeout(dwellTimer);
            clearTimeout(scrollCheckTimer);
            dwellTimer = null;
            scrollCheckTimer = null;
        } else {
            lastActiveTimestamp = Date.now();
            scheduleDwellTimer();
            checkScrollEngagement();
        }
    }

    if (!document.hidden) {
        scheduleDwellTimer();
        checkScrollEngagement();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("scroll", onScroll, { passive: true });

    return cancel;
}
