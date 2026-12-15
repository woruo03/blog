// assets/js/giscus.js
// Giscus 评论系统：IntersectionObserver 按需懒加载、失败自动可重试 + 惰性注册日夜换肤同步

import { onDomReady } from "./shared/top-layer.js";

function initGiscus() {
    const container = document.querySelector("div.giscus[data-repo]");
    if (!container) return;

    const getTheme = () =>
        document.documentElement.classList.contains("dark")
            ? "transparent_dark"
            : "light";

    let lastTheme = "";
    let giscusReady = false;
    let syncListenersBound = false;
    let observer = null;

    function syncGiscusTheme() {
        if (!giscusReady) return;
        const nextTheme = getTheme();
        if (nextTheme === lastTheme) return;
        const iframe = container.querySelector("iframe.giscus-frame");
        if (iframe?.contentWindow) {
            lastTheme = nextTheme;
            iframe.contentWindow.postMessage(
                { giscus: { setConfig: { theme: nextTheme } } },
                "https://giscus.app",
            );
        }
    }

    function bindSyncListenersOnce() {
        if (syncListenersBound) return;
        syncListenersBound = true;

        new MutationObserver(syncGiscusTheme).observe(
            document.documentElement,
            {
                attributes: true,
                attributeFilter: ["class"],
            },
        );
        window.addEventListener("message", (event) => {
            if (
                event.origin === "https://giscus.app" &&
                event.data &&
                typeof event.data === "object" &&
                "giscus" in event.data
            ) {
                giscusReady = true;
                syncGiscusTheme();
            }
        });
    }

    function observeContainer() {
        if (container.dataset.loaded === "true") return;
        if (!("IntersectionObserver" in window)) {
            loadGiscus();
            return;
        }
        observer?.disconnect();
        observer = new IntersectionObserver(
            (entries, obs) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    obs.disconnect();
                    observer = null;
                    loadGiscus();
                }
            },
            { rootMargin: "400px 0px" },
        );
        observer.observe(container);
    }

    function loadGiscus() {
        if (container.dataset.loaded === "true") return;
        container.dataset.loaded = "true";
        bindSyncListenersOnce();

        lastTheme = getTheme();
        const script = document.createElement("script");
        script.src = "https://giscus.app/client.js";
        Array.from(container.attributes).forEach((attr) => {
            if (
                attr.name.startsWith("data-") &&
                attr.name !== "data-loaded"
            ) {
                script.setAttribute(attr.name, attr.value);
            }
        });
        script.setAttribute("data-theme", lastTheme);
        script.crossOrigin = "anonymous";
        script.async = true;
        script.onerror = () => {
            script.remove();
            delete container.dataset.loaded;
            observeContainer();
        };
        container.appendChild(script);
    }

    observeContainer();
}

onDomReady(initGiscus);
