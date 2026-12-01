// assets/js/stats/utils.js
// 前端统计公共基础工具：本地存储、匿名指纹、安全请求、骨架屏柔显与细腻数字变动 (36-number-subtle-change)

const numFormat = new Intl.NumberFormat();
const statCleanupTimers = new WeakMap();
const reducedMotionMq =
    typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

export const isLocal = ["localhost", "127.0.0.1"].includes(location.hostname);

export const isBot =
    Boolean(navigator.webdriver) ||
    /bot|crawler|spider|slurp|headless/i.test(navigator.userAgent) ||
    Boolean(document.documentElement.getAttribute("webdriver")) ||
    Boolean(window._phantom || window.__nightmare || window.callPhantom);

export function prefersReducedMotion() {
    return Boolean(reducedMotionMq?.matches);
}

export function parseCssMs(raw, fallback) {
    const str = String(raw || "").trim();
    if (!str) return fallback;
    const val = parseFloat(str);
    if (!Number.isFinite(val)) return fallback;
    return str.endsWith("ms") ? val : str.endsWith("s") ? val * 1000 : val;
}

export function getStorage(key) {
    try {
        return localStorage.getItem(key);
    } catch (_) {
        return null;
    }
}

export function setStorage(key, val) {
    try {
        localStorage.setItem(key, val);
    } catch (_) {}
}

export function removeStorage(key) {
    try {
        localStorage.removeItem(key);
    } catch (_) {}
}

// 博主免记模式（Admin Bypass）：访问携带 ?admin=1 或 ?admin=0 切换持久化免记标记
export function resolveAdminBypass() {
    try {
        const adminParam = new URLSearchParams(window.location.search).get(
            "admin",
        );
        if (adminParam === "1") {
            setStorage("blog_admin_bypass", "true");
            console.info(
                "[Stats] 博主免记模式已激活：当前设备的所有浏览将不再计入统计与写入。",
            );
        } else if (adminParam === "0") {
            removeStorage("blog_admin_bypass");
            console.info("[Stats] 博主免记模式已停用。");
        }
    } catch (_) {}
    return getStorage("blog_admin_bypass") === "true";
}

export function getVisitorId() {
    let vid = getStorage("blog_vid");
    if (!vid) {
        vid =
            typeof crypto !== "undefined" && crypto.randomUUID
                ? crypto.randomUUID()
                : "v_" +
                  Math.random().toString(36).slice(2) +
                  Date.now().toString(36);
        setStorage("blog_vid", vid);
    }
    return vid;
}

export function formatNum(n) {
    return numFormat.format(typeof n === "number" ? n : parseInt(n, 10) || 0);
}

export function unpulse(el, text, { animate = false, dir = 1 } = {}) {
    if (!el) return;

    const isInitialReveal = el.getAttribute("aria-busy") === "true";
    if (isInitialReveal) {
        el.textContent = text;
        el.dataset.statValue = text;
        el.classList.remove(
            "animate-pulse",
            "text-transparent",
            "bg-neutral-300",
            "dark:bg-neutral-600",
        );
        el.classList.add("bf-stat-revealed");
        el.setAttribute("aria-busy", "false");
        return;
    }

    const prev = el.dataset.statValue ?? el.textContent.trim();
    clearTimeout(statCleanupTimers.get(el));

    if (!animate || prev === text || prefersReducedMotion()) {
        el.classList.remove("is-animating");
        el.textContent = text;
        el.dataset.statValue = text;
        return;
    }

    const sameLength = prev.length === text.length;
    el.classList.add("t-subtle-number");
    el.style.setProperty("--subtle-dir", dir >= 0 ? "1" : "-1");
    el.classList.remove("is-animating");
    el.replaceChildren();

    [...text].forEach((ch, i) => {
        if (sameLength && prev[i] === ch) {
            el.append(ch);
            return;
        }
        const slot = document.createElement("span");
        slot.className = "t-subtle-slot";
        if (sameLength) {
            const oldSpan = document.createElement("span");
            oldSpan.className = "t-subtle-old";
            oldSpan.setAttribute("aria-hidden", "true");
            oldSpan.textContent = prev[i];
            slot.appendChild(oldSpan);
        }
        const freshSpan = document.createElement("span");
        freshSpan.className = "t-subtle-new";
        freshSpan.textContent = ch;
        slot.appendChild(freshSpan);
        el.appendChild(slot);
    });

    el.dataset.statValue = text;
    void el.offsetHeight;
    el.classList.add("is-animating");

    const dur = parseCssMs(
        getComputedStyle(el).getPropertyValue("--subtle-dur"),
        300,
    );
    statCleanupTimers.set(
        el,
        window.setTimeout(() => {
            el.classList.remove("is-animating");
            el.textContent = text;
        }, dur + 40),
    );
}

export function safeFetch(url, options = {}) {
    const fetchOptions = { ...options };
    // keepalive 属于页面卸载/后台保活传输，避免混合附加 AbortSignal 导致浏览器抛出 TypeError
    if (fetchOptions.keepalive) {
        delete fetchOptions.signal;
    } else {
        let signal = fetchOptions.signal;
        const timeoutSignal =
            "timeout" in AbortSignal ? AbortSignal.timeout(6000) : undefined;
        if (timeoutSignal && signal) {
            signal = AbortSignal.any
                ? AbortSignal.any([signal, timeoutSignal])
                : signal;
        } else {
            signal = signal || timeoutSignal;
        }
        if (signal) {
            fetchOptions.signal = signal;
        }
    }
    return fetch(url, fetchOptions);
}

export function queryStatNodes(prefix, id) {
    const fullId = prefix + id;
    const escaped =
        typeof CSS !== "undefined" && CSS.escape
            ? CSS.escape(fullId)
            : fullId.replace(/['"\\]/g, "\\$&");
    return document.querySelectorAll(`span[id='${escaped}']`);
}
