// assets/js/scroll-to-top.js
// 覆写 Blowfish 原生非 passive 滚动监听：使用 passive + rAF 节流，并在隐藏态彻底移除点击热区与键盘焦点陷阱
(function () {
    "use strict";

    function initScrollToTop() {
        const container = document.getElementById("scroll-to-top");
        if (!container) return;

        container.classList.remove(
            "translate-y-4",
            "translate-y-0",
            "opacity-0",
            "opacity-100",
            "duration-200",
        );

        const link = container.querySelector("a");
        let lastVisible = null;
        let rafId = null;

        function applyVisibility(visible) {
            if (visible === lastVisible) return;
            lastVisible = visible;

            container.dataset.visible = visible ? "true" : "false";
            container.setAttribute("aria-hidden", String(!visible));
            if ("inert" in container) {
                container.inert = !visible;
            }
            if (link) {
                link.tabIndex = visible ? 0 : -1;
            }
        }

        function update() {
            rafId = null;
            const threshold = Math.max(240, window.innerHeight * 0.5);
            applyVisibility(window.scrollY > threshold);
        }

        function requestUpdate() {
            if (rafId !== null) return;
            rafId = window.requestAnimationFrame(update);
        }

        window.addEventListener("scroll", requestUpdate, { passive: true });
        window.addEventListener("resize", requestUpdate, { passive: true });
        window.addEventListener("pageshow", requestUpdate);
        update();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initScrollToTop, {
            once: true,
        });
    } else {
        initScrollToTop();
    }
})();
