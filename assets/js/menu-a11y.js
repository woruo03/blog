// assets/js/menu-a11y.js
// 覆写 Blowfish 原生菜单无障碍脚本：跳过对话框内部关闭按钮 (.bf-mobile-menu-close)，避免向其回写无效 aria-expanded
(function () {
    "use strict";

    function isDialogCloseLabel(label) {
        return (
            label.classList.contains("bf-mobile-menu-close") ||
            Boolean(
                label.getAttribute("for") === "mobile-menu-toggle" &&
                    label.closest('[role="dialog"]'),
            )
        );
    }

    function syncCheckboxLabels(checkbox) {
        var expanded = checkbox.checked ? "true" : "false";
        document
            .querySelectorAll('label[role="button"][for="' + checkbox.id + '"]')
            .forEach(function (label) {
                if (isDialogCloseLabel(label)) return;
                label.setAttribute("aria-expanded", expanded);
            });
    }

    function setupCheckboxLabels() {
        var seen = {};
        document
            .querySelectorAll('label[role="button"][for]')
            .forEach(function (label) {
                var checkbox = document.getElementById(
                    label.getAttribute("for"),
                );
                if (!checkbox || checkbox.type !== "checkbox") return;

                // Enter/Space activates the label like a real button
                label.addEventListener("keydown", function (event) {
                    if (
                        event.key === "Enter" ||
                        event.key === " " ||
                        event.key === "Spacebar"
                    ) {
                        event.preventDefault();
                        label.click();
                    }
                });

                if (!seen[checkbox.id]) {
                    seen[checkbox.id] = true;
                    checkbox.addEventListener("change", function () {
                        syncCheckboxLabels(checkbox);
                    });
                    syncCheckboxLabels(checkbox);
                }
            });
    }

    function setupMobileMenuEscape() {
        var toggle = document.getElementById("mobile-menu-toggle");
        if (!toggle) return;
        document.addEventListener("keydown", function (event) {
            if (event.key === "Escape" && toggle.checked) {
                toggle.checked = false;
                syncCheckboxLabels(toggle);
                var opener = document.querySelector(
                    'label[role="button"][for="mobile-menu-toggle"]:not(.bf-mobile-menu-close)',
                );
                if (opener) opener.focus({ preventScroll: true });
            }
        });
    }

    function setupMobileMenuOutsideClick() {
        var toggle = document.getElementById("mobile-menu-toggle");
        var dialog = document.getElementById("mobile-menu-dialog");
        if (!toggle || !dialog) return;
        document.addEventListener("click", function (event) {
            if (!toggle.checked || event.target === toggle) return;
            if (dialog.contains(event.target)) return;
            if (event.target.closest('label[for="mobile-menu-toggle"]')) return;
            toggle.checked = false;
            syncCheckboxLabels(toggle);
        });
    }

    function setupDesktopDropdowns() {
        document.querySelectorAll(".nested-menu").forEach(function (menu) {
            var trigger = menu.querySelector("[aria-haspopup]");
            if (!trigger) return;
            var setExpanded = function (expanded) {
                trigger.setAttribute(
                    "aria-expanded",
                    expanded ? "true" : "false",
                );
            };
            menu.addEventListener("mouseenter", function () {
                setExpanded(true);
            });
            menu.addEventListener("mouseleave", function () {
                setExpanded(false);
            });
            menu.addEventListener("focusin", function () {
                setExpanded(true);
            });
            menu.addEventListener("focusout", function (event) {
                if (!menu.contains(event.relatedTarget)) setExpanded(false);
            });
            menu.addEventListener("keydown", function (event) {
                if (event.key === "Escape") {
                    if (
                        document.activeElement &&
                        menu.contains(document.activeElement)
                    ) {
                        document.activeElement.blur();
                    }
                    setExpanded(false);
                }
            });
        });
    }

    function init() {
        setupCheckboxLabels();
        setupMobileMenuEscape();
        setupMobileMenuOutsideClick();
        setupDesktopDropdowns();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init, { once: true });
    } else {
        init();
    }
})();
