// assets/js/typeit-runner.js
// TypeIt 短代码统一初始化器（与 typeit.umd.js 合并打包为 js/typeit.bundle.js，支持减弱动效多行完整降级与幂等防重）
(function () {
    "use strict";

    function toFiniteNumber(value, fallback) {
        if (value == null || value === "") return fallback;
        const num = Number(value);
        return Number.isFinite(num) ? num : fallback;
    }

    function fillStaticFallback(el, strings, breakLines) {
        if (strings.length === 0 || el.textContent.trim()) return;
        if (breakLines && strings.length > 1) {
            const frag = document.createDocumentFragment();
            strings.forEach((line, idx) => {
                if (idx > 0) frag.appendChild(document.createElement("br"));
                frag.appendChild(document.createTextNode(String(line)));
            });
            el.replaceChildren(frag);
        } else {
            el.textContent = String(strings[0]);
        }
    }

    function initElement(el, reducedMotion) {
        if (el.dataset.typeitBound === "true") return;
        el.dataset.typeitBound = "true";

        let cfg;
        try {
            cfg = JSON.parse(el.dataset.typeit || "{}");
        } catch (_) {
            return;
        }
        const strings = Array.isArray(cfg.strings) ? cfg.strings : [];
        if (strings.length === 0) return;

        const breakLines = Boolean(cfg.breakLines);
        if (reducedMotion || typeof window.TypeIt === "undefined") {
            fillStaticFallback(el, strings, breakLines);
            return;
        }

        const textList = [...strings];
        if (cfg.randomLines) {
            for (let i = textList.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [textList[i], textList[j]] = [textList[j], textList[i]];
            }
        }

        const pause = toFiniteNumber(cfg.pause, 2500);
        const delayBetween = toFiniteNumber(cfg.delayBetween, 200);

        const instance = new window.TypeIt(el, {
            speed: toFiniteNumber(cfg.speed, 50),
            deleteSpeed: toFiniteNumber(cfg.deleteSpeed, 25),
            lifeLike: cfg.lifeLike !== false,
            startDelay: toFiniteNumber(cfg.startDelay, 200),
            breakLines,
            waitUntilVisible: cfg.waitUntilVisible !== false,
            loop: cfg.loop !== false,
            loopDelay: [delayBetween, pause],
        });

        textList.forEach((str, idx) => {
            const text = String(str);
            instance.type(text);
            if (idx < textList.length - 1) {
                if (breakLines) {
                    instance.break();
                } else {
                    instance.pause(pause);
                    instance.delete([...text].length);
                    instance.pause(delayBetween);
                }
            }
        });

        instance.go();
    }

    function initAll() {
        const nodes = document.querySelectorAll("[data-typeit]");
        if (!nodes.length) return;
        const reducedMotion = Boolean(
            window.matchMedia &&
                window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        );
        nodes.forEach((el) => initElement(el, reducedMotion));
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initAll, { once: true });
    } else {
        initAll();
    }
})();
