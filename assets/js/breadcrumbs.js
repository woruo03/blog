// assets/js/breadcrumbs.js
// 动态来源面包屑：根据同源 Referrer 或绑定当前页面的刷新会话缓存还原分类/标签/专栏路径

import { onDomReady, safeDecode } from "./shared/top-layer.js";

const STORAGE_KEY = "blog_breadcrumb_ref";

function isReloadNavigation() {
    try {
        const nav = performance.getEntriesByType?.("navigation")?.[0];
        return nav?.type === "reload";
    } catch (_) {
        return false;
    }
}

function readBoundSessionRef(currentPath) {
    try {
        const raw = sessionStorage.getItem(STORAGE_KEY);
        if (!raw) return "";
        const parsed = JSON.parse(raw);
        if (
            parsed &&
            typeof parsed === "object" &&
            parsed.target === currentPath &&
            typeof parsed.ref === "string" &&
            isReloadNavigation()
        ) {
            return parsed.ref;
        }
        sessionStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
    return "";
}

function writeBoundSessionRef(ref, target) {
    try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ref, target }));
    } catch (_) {}
}

function clearBoundSessionRef() {
    try {
        sessionStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
}

function initBreadcrumbs() {
    const trail = document.getElementById("breadcrumbs-trail");
    if (!trail || !trail.dataset.taxonomies) return;

    const currentPath = safeDecode(window.location.pathname);
    let referrerPath = "";

    if (document.referrer) {
        try {
            const refUrl = new URL(document.referrer);
            if (refUrl.origin === window.location.origin) {
                referrerPath = safeDecode(refUrl.pathname);
                writeBoundSessionRef(referrerPath, currentPath);
            } else {
                clearBoundSessionRef();
            }
        } catch (_) {}
    } else {
        referrerPath = readBoundSessionRef(currentPath);
    }
    if (!referrerPath) return;

    let taxData;
    try {
        taxData = JSON.parse(trail.dataset.taxonomies || "{}");
    } catch (_) {
        return;
    }

    const cleanPath = referrerPath.replace(/\/+$/, "") + "/";
    // 兼容根路径与可选子路径/语言前缀（如 /zh-cn/tags/foo/ 或 /tags/foo/page/2/）
    const match = cleanPath.match(/(?:^|\/)(tags|categories|series)\/([^/]+)\//);
    if (!match) return;

    const [, tax, term] = match;
    const normalizedSuffix = `/${tax}/${term}`.toLowerCase();
    const target = (taxData[tax] || []).find((t) => {
        const normalizedUrl = safeDecode(t.url)
            .replace(/\/+$/, "")
            .toLowerCase();
        return (
            normalizedUrl === normalizedSuffix ||
            normalizedUrl.endsWith(normalizedSuffix)
        );
    });
    if (!target) return;

    const li = document.createElement("li");
    li.className = "inline-flex items-center";

    const a = document.createElement("a");
    a.className = "bf-breadcrumb-link";
    a.href = target.url;
    a.textContent = target.title;

    const span = document.createElement("span");
    span.className = "px-1.5 text-primary-500 select-none";
    span.setAttribute("aria-hidden", "true");
    span.textContent = "/";

    li.append(a, span);
    trail.replaceChildren(li);
    trail.closest("nav")?.removeAttribute("hidden");
}

onDomReady(initBreadcrumbs);
