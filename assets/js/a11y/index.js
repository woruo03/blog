// assets/js/a11y/index.js
// 阅读与外观设置控制面板（单一响应式 #a11y-panel）

import { onDomReady } from "../shared/top-layer.js";
import {
    FEATURE_KEYS,
    FEATURES,
    STORAGE_KEY,
    applyInitialRootState,
    fontSizeToNumber,
    getSettings,
    isArticlePage,
    persistSettings,
    reloadSettingsFromStorage,
    resetAllSettings,
} from "./settings.js";
import {
    bindSettingsDialog,
    repositionOpenPopovers,
    supportsAnchorPosition,
} from "./dialog.js";

const toKebab = (key) => key.replace(/([A-Z])/g, "-$1").toLowerCase();

let panelControls = null;
let panelSegment = null;
let hasUnpersistedRange = false;
let resetAnnouncementNonce = 0;

function syncControl(key, value) {
    const ctrl = panelControls?.[key];
    if (!ctrl) return;

    if (key === "heroBanner") {
        ctrl.radios.forEach((radio) => {
            radio.checked = radio.value === value;
        });
        return;
    }

    if (key === "heroBgOpacity" || key === "fontSize") {
        const isFont = key === "fontSize";
        const num = isFont ? fontSizeToNumber(value) : value;
        const defaultLabel = ctrl.input.dataset.defaultLabel || "默认";
        const text = isFont
            ? value === "default"
                ? `${defaultLabel} (16px)`
                : value
            : `${value}%`;
        ctrl.input.value = String(num);
        ctrl.input.style.setProperty("--control-value", String(num));
        ctrl.input.setAttribute("aria-valuetext", text);
        if (ctrl.output) ctrl.output.textContent = text;
        return;
    }

    if (ctrl.input?.tagName === "SELECT") {
        if (ctrl.input.value !== value) ctrl.input.value = value;
        return;
    }

    if (ctrl.input?.type === "checkbox") {
        ctrl.input.checked = Boolean(value);
    }

    if (key === "heroBg") {
        const opacityCtrl = panelControls.heroBgOpacity;
        if (opacityCtrl?.input) opacityCtrl.input.disabled = !value;
    }
}

function syncAllControls() {
    const current = getSettings();
    FEATURE_KEYS.forEach((key) => syncControl(key, current[key]));
}

function flushUnpersistedRange() {
    if (!hasUnpersistedRange) return;
    hasUnpersistedRange = false;
    persistSettings(getSettings());
}

function setSetting(key, value, { persist = true } = {}) {
    const feature = FEATURES[key];
    if (!feature) return;
    const current = getSettings();
    const normalized = feature.normalize(value);
    current[key] = normalized;
    if (persist) {
        hasUnpersistedRange = false;
        persistSettings(current);
    } else {
        hasUnpersistedRange = true;
    }
    feature.apply(normalized);
    syncControl(key, normalized);
    if (key === "fontSize" && !supportsAnchorPosition) {
        window.requestAnimationFrame(repositionOpenPopovers);
    }
}

function announceReset(statusEl) {
    if (!statusEl) return;
    const baseText = statusEl.dataset.resetStatus || "已恢复默认设置";
    resetAnnouncementNonce += 1;
    // 交替追加不间断空格确保重复点击重置也能触发屏幕阅读器播报
    const nextText =
        resetAnnouncementNonce % 2 === 0 ? `${baseText}\u00A0` : baseText;
    statusEl.textContent = "";
    window.requestAnimationFrame(() => {
        statusEl.textContent = nextText;
    });
}

function resetSettings(statusEl) {
    hasUnpersistedRange = false;
    panelSegment?.classList.add("is-init");
    resetAllSettings();
    syncAllControls();
    announceReset(statusEl);
}

function initPanel(panel) {
    const controls = {};
    const statusEl = document.getElementById("a11y-status");
    const onArticle = isArticlePage();
    panelSegment = panel.querySelector(".bf-settings-segment");

    FEATURE_KEYS.forEach((key) => {
        const elementId = toKebab(key);
        if (key === "heroBanner") {
            const radios = Array.from(
                panel.querySelectorAll(
                    `input[type="radio"][name="${elementId}"]`,
                ),
            );
            if (radios.length === 0) return;
            controls[key] = { radios };
            radios.forEach((radio) => {
                radio.addEventListener("change", (e) => {
                    if (!e.target.checked) return;
                    panelSegment?.classList.add("is-init");
                    setSetting(key, e.target.value);
                });
            });
            return;
        }

        const input = document.getElementById(elementId);
        if (!input) return;

        if (input.type === "range") {
            const output = document.getElementById(`${elementId}-value`);
            controls[key] = { input, output };
            input.addEventListener("input", (e) => {
                setSetting(key, e.target.value, { persist: false });
            });
            input.addEventListener("change", (e) => {
                setSetting(key, e.target.value);
            });
        } else if (input.tagName === "SELECT") {
            controls[key] = { input };
            input.addEventListener("change", (e) => {
                setSetting(key, e.target.value);
            });
        } else if (input.type === "checkbox") {
            controls[key] = { input };
            if (key === "zenMode" && !onArticle) {
                input.disabled = true;
            }
            input.addEventListener("change", (e) => {
                setSetting(key, e.target.checked);
            });
        }
    });

    panelControls = controls;

    bindSettingsDialog({
        panel,
        desktopToggle: document.getElementById("desktop-a11y-toggle"),
        mobileToggle: document.getElementById("mobile-menu-a11y-toggle"),
        closeBtn: document.getElementById("a11y-close"),
        resetBtn: document.getElementById("a11y-reset"),
        onReset: () => resetSettings(statusEl),
    });
}

function init() {
    const current = getSettings();
    FEATURES.zenMode.apply(current.zenMode);
    if (current.heroBanner !== "off") {
        FEATURES.heroBanner.apply(current.heroBanner);
    }

    const panel = document.getElementById("a11y-panel");
    if (panel) {
        initPanel(panel);
        syncAllControls();
    }

    window.addEventListener("storage", (event) => {
        if (event.key !== STORAGE_KEY && event.key !== null) return;
        hasUnpersistedRange = false;
        reloadSettingsFromStorage();
        syncAllControls();
    });
    window.addEventListener("pagehide", flushUnpersistedRange);
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) flushUnpersistedRange();
    });
}

// 首帧前仅写入 <html> 状态属性，零 DOM 查询、零重排、零阻塞
applyInitialRootState();
onDomReady(init);

window.A11yPanel = {
    getSettings,
    updateSetting: (key, value) => setSetting(key, value),
    resetSettings,
};
