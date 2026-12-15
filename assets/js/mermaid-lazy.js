// assets/js/mermaid-lazy.js
// Mermaid 按需懒加载：距视口 400px 内或打印前拉取打包资源，支持 <br> 源码保留与加载失败重试
(function () {
    "use strict";

    const scriptEl =
        document.currentScript ||
        document.querySelector("script[data-mermaid-src]");
    const mermaidSrc = scriptEl?.dataset.mermaidSrc;
    const mermaidIntegrity = scriptEl?.dataset.mermaidIntegrity;
    if (!mermaidSrc) return;

    let loaded = false;
    let observer = null;

    function serializeMermaidSource(el) {
        let out = "";
        el.childNodes.forEach((node) => {
            if (node.nodeType === Node.TEXT_NODE) {
                out += node.nodeValue || "";
            } else if (node.nodeType === Node.ELEMENT_NODE) {
                if (node.tagName === "BR") {
                    out += "<br/>";
                } else {
                    out += serializeMermaidSource(node);
                }
            }
        });
        return out;
    }

    function loadMermaid() {
        if (loaded) return;
        loaded = true;
        observer?.disconnect();
        observer = null;
        window.removeEventListener("beforeprint", loadMermaid);

        document.querySelectorAll("pre.mermaid").forEach((el) => {
            if (!el.hasAttribute("data-graph")) {
                el.setAttribute("data-graph", serializeMermaidSource(el));
            }
        });

        const s = document.createElement("script");
        s.src = mermaidSrc;
        if (mermaidIntegrity) s.integrity = mermaidIntegrity;
        s.async = true;
        s.onload = () => {
            if (typeof window.updateMermaidTheme === "function") {
                window.updateMermaidTheme();
            } else if (typeof window.mermaid !== "undefined") {
                try {
                    Promise.resolve(window.mermaid.run()).catch(() => {});
                } catch (_) {}
            }
        };
        s.onerror = () => {
            s.remove();
            loaded = false;
            observeMermaid();
        };
        document.head.appendChild(s);
    }

    function observeMermaid() {
        if (loaded) return;
        const targets = document.querySelectorAll("pre.mermaid");
        if (!targets.length) return;
        if (!("IntersectionObserver" in window)) {
            loadMermaid();
            return;
        }
        window.addEventListener("beforeprint", loadMermaid, { once: true });
        observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    loadMermaid();
                }
            },
            { rootMargin: "400px 0px" },
        );
        targets.forEach((el) => observer.observe(el));
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", observeMermaid, {
            once: true,
        });
    } else {
        observeMermaid();
    }
})();
