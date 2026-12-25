/**
 * Krono v3.7 — Curated 6-Theme Appearance Controller
 * Instant client-side switching with zero reload, persisted in localStorage,
 * synced across Login, Dashboard, Update Center, <meta theme-color>, and Android bars.
 */
(function () {
    "use strict";

    var KRONO_THEMES = [
        {
            id: "light",
            name: "Alabaster Paper",
            subtitle: "Warm light · Cobalt",
            mode: "light",
            themeColor: "#F8F7F4",
            swatches: ["#F8F7F4", "#131722", "#1D4ED8"]
        },
        {
            id: "dark",
            name: "Obsidian Ink",
            subtitle: "Deep dark · Cobalt",
            mode: "dark",
            themeColor: "#0C0E13",
            swatches: ["#0C0E13", "#151922", "#60A5FA"]
        },
        {
            id: "bronze",
            name: "Obsidian & Bronze",
            subtitle: "Luxury dark · Bronze",
            mode: "dark",
            themeColor: "#0D0D0F",
            swatches: ["#0D0D0F", "#151519", "#C59B6D"]
        },
        {
            id: "oxford",
            name: "Oxford Ivory",
            subtitle: "Scholarly light · Forest",
            mode: "light",
            themeColor: "#F6F7F4",
            swatches: ["#F6F7F4", "#11221C", "#1B5E43"]
        },
        {
            id: "slate",
            name: "Nordic Slate",
            subtitle: "Minimal light · Klein",
            mode: "light",
            themeColor: "#F2F4F7",
            swatches: ["#F2F4F7", "#181C24", "#0055FF"]
        },
        {
            id: "pine",
            name: "Midnight Pine",
            subtitle: "Low-glare dark · Jade",
            mode: "dark",
            themeColor: "#0B1210",
            swatches: ["#0B1210", "#121C19", "#34A885"]
        }
    ];

    function findTheme(themeId) {
        for (var i = 0; i < KRONO_THEMES.length; i++) {
            if (KRONO_THEMES[i].id === themeId) return KRONO_THEMES[i];
        }
        return KRONO_THEMES[0];
    }

    function applyKronoTheme(themeId) {
        var theme = findTheme(themeId);
        document.documentElement.setAttribute("data-theme", theme.id);
        document.documentElement.setAttribute("data-theme-mode", theme.mode);
        try {
            localStorage.setItem("krono_theme", theme.id);
        } catch (e) {}

        var meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute("content", theme.themeColor);

        if (window.AndroidApp && typeof window.AndroidApp.setSystemBarTheme === "function") {
            try {
                window.AndroidApp.setSystemBarTheme(theme.mode);
            } catch (e) {}
        }

        // Keep open Appearance sheet checkmarks synchronized
        document.querySelectorAll(".theme-tile").forEach(function (tile) {
            var isSelected = tile.getAttribute("data-theme-id") === theme.id;
            tile.classList.toggle("is-active", isSelected);
            tile.setAttribute("aria-pressed", isSelected ? "true" : "false");
        });
        return theme;
    }

    function buildThemeSheet() {
        var existing = document.getElementById("krono-theme-overlay");
        if (existing) return existing;

        var overlay = document.createElement("div");
        overlay.id = "krono-theme-overlay";
        overlay.className = "krono-theme-overlay";
        overlay.setAttribute("role", "dialog");
        overlay.setAttribute("aria-modal", "true");
        overlay.setAttribute("aria-labelledby", "krono-theme-title");

        var tilesHtml = KRONO_THEMES.map(function (t) {
            return (
                '<button type="button" class="theme-tile" data-theme-id="' + t.id + '" aria-pressed="false">' +
                    '<span class="theme-tile-top">' +
                        '<span class="theme-swatches" aria-hidden="true">' +
                            '<i style="background:' + t.swatches[0] + ';"></i>' +
                            '<i style="background:' + t.swatches[1] + ';"></i>' +
                            '<i style="background:' + t.swatches[2] + ';"></i>' +
                        '</span>' +
                        '<span class="theme-check" aria-hidden="true">' +
                            '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>' +
                        '</span>' +
                    '</span>' +
                    '<span class="theme-tile-name">' + t.name + '</span>' +
                    '<span class="theme-tile-sub">' + t.subtitle + '</span>' +
                '</button>'
            );
        }).join("");

        overlay.innerHTML =
            '<div id="krono-theme-sheet" class="krono-theme-sheet">' +
                '<div class="theme-sheet-handle" aria-hidden="true"></div>' +
                '<div class="theme-sheet-head">' +
                    '<div>' +
                        '<h2 id="krono-theme-title" class="theme-sheet-title">Appearance</h2>' +
                        '<p class="theme-sheet-sub">Choose your workspace theme</p>' +
                    '</div>' +
                    '<button type="button" class="theme-sheet-close" id="btn-close-theme-sheet" aria-label="Close appearance picker">' +
                        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>' +
                    '</button>' +
                '</div>' +
                '<div class="theme-grid">' + tilesHtml + '</div>' +
            '</div>';

        overlay.addEventListener("click", function (ev) {
            if (ev.target === overlay) closeKronoThemePicker();
        });

        overlay.querySelector("#btn-close-theme-sheet").addEventListener("click", closeKronoThemePicker);

        overlay.querySelectorAll(".theme-tile").forEach(function (tile) {
            tile.addEventListener("click", function () {
                applyKronoTheme(tile.getAttribute("data-theme-id"));
            });
        });

        document.body.appendChild(overlay);
        return overlay;
    }

    function openKronoThemePicker() {
        var overlay = buildThemeSheet();
        var current = document.documentElement.getAttribute("data-theme") || "light";
        applyKronoTheme(current);
        overlay.classList.add("is-open");
        document.body.style.overflow = "hidden";
    }

    function closeKronoThemePicker() {
        var overlay = document.getElementById("krono-theme-overlay");
        if (!overlay) return;
        overlay.classList.remove("is-open");
        document.body.style.overflow = "";
    }

    document.addEventListener("keydown", function (e) {
        if (e.key === "Escape") {
            var overlay = document.getElementById("krono-theme-overlay");
            if (overlay && overlay.classList.contains("is-open")) {
                closeKronoThemePicker();
            }
        }
    });

    window.KRONO_THEMES = KRONO_THEMES;
    window.applyKronoTheme = applyKronoTheme;
    window.initKronoTheme = function () {
        var saved = "light";
        try { saved = localStorage.getItem("krono_theme") || "light"; } catch (e) {}
        return applyKronoTheme(saved);
    };
    window.openKronoThemePicker = openKronoThemePicker;
    window.closeKronoThemePicker = closeKronoThemePicker;
    window.toggleKronoTheme = function (ev) {
        openKronoThemePicker(ev && ev.currentTarget);
    };

    // Apply immediately on load so Android bars and meta theme-color match right away
    window.initKronoTheme();
})();
