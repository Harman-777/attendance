// ==========================================================================
// Krono v3.7 — Live Workspace Engine (Bars & Rings, Exact Skip Math, Modules)
// Theme switching is managed cleanly by /static/theme_picker.js.
// ==========================================================================
var RING_CIRCUMFERENCE = 251.33;

function escapeHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function getInitials(name) {
    if (!name || name.trim().toLowerCase() === "student") return "ST";
    var parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return name.slice(0, 2).toUpperCase();
}

function showSyncToast(message) {
    var toast = document.getElementById("bg-sync-toast");
    if (!toast) return;
    toast.textContent = message;
    toast.style.display = "block";
    requestAnimationFrame(function () {
        toast.style.opacity = "1";
        toast.style.transform = "translateY(0)";
    });
    clearTimeout(window.__kronoToastTimer);
    window.__kronoToastTimer = setTimeout(function () {
        toast.style.opacity = "0";
        toast.style.transform = "translateY(-8px)";
        setTimeout(function () { toast.style.display = "none"; }, 220);
    }, 3200);
}

// Feedback submission (cleanly separated from template HTML)
window.submitUltraFeedback = function () {
    var btn = document.getElementById("btn-submit-feedback");
    var statusEl = document.getElementById("fb-status-msg");
    var category = document.getElementById("fb-category").value;
    var rating = document.getElementById("fb-rating").value;
    var message = document.getElementById("fb-message").value.trim();

    if (message.length < 5) {
        statusEl.textContent = "Please write at least 5 characters before submitting.";
        statusEl.className = "status-feedback is-warn";
        return;
    }

    btn.disabled = true;
    statusEl.textContent = "Sending feedback...";
    statusEl.className = "status-feedback";

    fetch("/api/submit-feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category: category, rating: rating, message: message })
    })
        .then(function (r) { return r.json(); })
        .then(function (res) {
            btn.disabled = false;
            statusEl.textContent = res.message;
            statusEl.className = "status-feedback " + (res.ok ? "is-ok" : "is-warn");
            if (res.ok) {
                document.getElementById("fb-message").value = "";
                setTimeout(function () { window.location.reload(); }, 900);
            }
        })
        .catch(function (err) {
            btn.disabled = false;
            statusEl.textContent = "Network error: " + err.message;
            statusEl.className = "status-feedback is-warn";
        });
};

document.addEventListener("DOMContentLoaded", function () {
    var rawEl = document.getElementById("portal-data-json");
    if (!rawEl) return;
    var portalData = JSON.parse(rawEl.textContent || "{}");
    var allRecords = portalData.calendar_records || [];
    var subjectsList = portalData.subjects || [];
    var targetThreshold = 75;
    var medicalMode = false;

    // 1. Navigation Tabs & Mobile Slide-Out Drawer
    var navButtons = document.querySelectorAll(".nav-btn");
    var bottomButtons = document.querySelectorAll("#mobile-bottom-bar .mobile-bottom-btn[data-target]");
    var mobileMenuBottomBtn = document.getElementById("mobile-bottom-menu-btn");
    var tabPanels = document.querySelectorAll(".tab-panel");
    var sidebarNav = document.getElementById("sidebar-nav");
    var drawerBackdrop = document.getElementById("mobile-nav-backdrop");
    var btnOpenDrawer = document.getElementById("btn-mobile-drawer");
    var btnCloseDrawer = document.getElementById("btn-close-mobile-drawer");
    var secondaryDrawerTabs = ["tab-vacation", "tab-alerts", "tab-fees", "tab-profile"];

    function openMobileDrawer() {
        if (!sidebarNav) return;
        sidebarNav.classList.add("is-open");
        if (drawerBackdrop) drawerBackdrop.classList.add("is-open");
        if (btnOpenDrawer) btnOpenDrawer.setAttribute("aria-expanded", "true");
        document.body.style.overflow = "hidden";
    }

    function closeMobileDrawer() {
        if (!sidebarNav) return;
        sidebarNav.classList.remove("is-open");
        if (drawerBackdrop) drawerBackdrop.classList.remove("is-open");
        if (btnOpenDrawer) btnOpenDrawer.setAttribute("aria-expanded", "false");
        document.body.style.overflow = "";
    }

    if (btnOpenDrawer) btnOpenDrawer.addEventListener("click", openMobileDrawer);
    if (mobileMenuBottomBtn) mobileMenuBottomBtn.addEventListener("click", openMobileDrawer);
    if (btnCloseDrawer) btnCloseDrawer.addEventListener("click", closeMobileDrawer);
    if (drawerBackdrop) drawerBackdrop.addEventListener("click", closeMobileDrawer);
    document.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && sidebarNav && sidebarNav.classList.contains("is-open")) {
            closeMobileDrawer();
        }
    });

    function activateTab(targetId) {
        navButtons.forEach(function (b) {
            var isActive = b.getAttribute("data-target") === targetId;
            b.classList.toggle("active", isActive);
        });
        bottomButtons.forEach(function (b) {
            var isActive = b.getAttribute("data-target") === targetId;
            b.classList.toggle("active", isActive);
        });
        if (mobileMenuBottomBtn) {
            mobileMenuBottomBtn.classList.toggle("active", secondaryDrawerTabs.indexOf(targetId) !== -1);
        }
        tabPanels.forEach(function (p) { p.classList.toggle("active", p.id === targetId); });
        if (window.innerWidth <= 900) {
            closeMobileDrawer();
            window.scrollTo({ top: 0, behavior: "smooth" });
        }
    }

    navButtons.forEach(function (btn) {
        btn.addEventListener("click", function () { activateTab(btn.getAttribute("data-target")); });
    });
    bottomButtons.forEach(function (btn) {
        btn.addEventListener("click", function () { activateTab(btn.getAttribute("data-target")); });
    });

    // 2. PDF Export (Desktop & Native Android Bridge)
    document.querySelectorAll(".trigger-export-pdf, #btn-export-pdf").forEach(function (btn) {
        btn.addEventListener("click", function () {
            if (window.AndroidApp && typeof window.AndroidApp.printPage === "function") {
                window.AndroidApp.printPage();
            } else {
                window.print();
            }
        });
    });

    // 3. Attendance Simulator & Threshold Controls
    function getEffectiveTarget() {
        return medicalMode ? 65 : targetThreshold;
    }

    function refreshCard(card) {
        var idx = card.getAttribute("data-idx");
        var p = parseInt(card.getAttribute("data-present"), 10) || 0;
        var t = parseInt(card.getAttribute("data-total"), 10) || 0;
        var origP = parseInt(card.getAttribute("data-orig-p"), 10) || 0;
        var origT = parseInt(card.getAttribute("data-orig-t"), 10) || 0;
        var target = getEffectiveTarget();

        var pct = t > 0 ? (p / t) * 100 : 0;
        var nextAtt = ((p + 1) / (t + 1)) * 100;
        var nextSkip = (p / (t + 1)) * 100;

        var pctEl = document.getElementById("pct-" + idx);
        var barEl = document.getElementById("bar-" + idx);
        var ringFillEl = document.getElementById("ring-fill-" + idx);
        var ringPctEl = document.getElementById("ring-pct-" + idx);
        var ringCountEl = document.getElementById("ring-count-" + idx);
        var countEl = document.getElementById("count-" + idx);
        var nextAttEl = document.getElementById("next-att-" + idx);
        var nextSkipEl = document.getElementById("next-skip-" + idx);
        var boxEl = document.getElementById("status-box-" + idx);
        var simBadgeEl = document.getElementById("sim-badge-" + idx);

        var isExempt = card.getAttribute("data-exempt") === "true";
        var portalStatus = card.getAttribute("data-portal-status") || "";
        // Exact integer math avoids floating-point off-by-one bugs (e.g., 15/20 = 75% exactly)
        var isSafe = t > 0 ? (100 * p >= target * t) : true;
        var skips = (isSafe && t > 0) ? Math.floor((100 * p - target * t) / target) : 0;
        var barColor = isExempt ? "var(--border-strong)" : (isSafe ? "var(--status-present-text)" : "var(--status-absent-text)");
        if (!isExempt && isSafe && skips <= 2 && t > 0) barColor = "var(--status-warn-text)";

        // Simulated state signifier (reveals badge & Reset button only after user taps +1 Attend / +1 Skip)
        var dp = p - origP;
        var dt = t - origT;
        var ds = dt - dp;
        var isSimulated = !isExempt && (dp !== 0 || dt !== 0);
        card.classList.toggle("is-simulated", isSimulated);
        if (simBadgeEl) {
            if (!isSimulated) {
                simBadgeEl.textContent = "";
            } else if (dp > 0 && ds === 0) {
                simBadgeEl.textContent = "Simulated (+" + dp + " attend)";
            } else if (ds > 0 && dp === 0) {
                simBadgeEl.textContent = "Simulated (+" + ds + (ds === 1 ? " skip)" : " skips)");
            } else {
                simBadgeEl.textContent = "Simulated (+" + dp + "a, +" + ds + "s)";
            }
        }

        card.classList.remove("safe-border", "warn-border", "danger-border", "exempt-border");
        if (isExempt) {
            card.classList.add("exempt-border");
        } else if (t > 0) {
            if (!isSafe) card.classList.add("danger-border");
            else if (skips <= 2) card.classList.add("warn-border");
            else card.classList.add("safe-border");
        }

        var statusCls = isExempt ? "pct-exempt" : (!isSafe ? "pct-danger" : (skips <= 2 && t > 0 ? "pct-warn" : "pct-safe"));
        if (pctEl) {
            if (isExempt && t === 0) {
                pctEl.textContent = "Exempt";
                pctEl.className = "pct-display tabular-nums pct-exempt";
            } else {
                pctEl.textContent = pct.toFixed(2) + "%";
                pctEl.className = "pct-display tabular-nums " + statusCls;
            }
        }
        if (barEl) {
            barEl.style.width = isExempt && t === 0 ? "100%" : Math.min(pct, 100) + "%";
            barEl.style.background = barColor;
        }
        if (ringFillEl) {
            var ringPctVal = (isExempt && t === 0) ? 100 : Math.min(pct, 100);
            ringFillEl.style.strokeDashoffset = (RING_CIRCUMFERENCE * (1 - ringPctVal / 100)).toFixed(2);
            ringFillEl.style.stroke = barColor;
        }
        if (ringPctEl) {
            if (isExempt && t === 0) {
                ringPctEl.textContent = "—";
                ringPctEl.className = "sub-ring-pct tabular-nums pct-exempt";
            } else {
                ringPctEl.textContent = Math.round(pct) + "%";
                ringPctEl.className = "sub-ring-pct tabular-nums " + statusCls;
            }
        }
        if (ringCountEl) {
            ringCountEl.textContent = p + "/" + t;
        }
        if (countEl) {
            countEl.innerHTML = "Attended <b>" + p + "</b> / <b>" + t + "</b> classes";
        }
        if (nextAttEl) nextAttEl.textContent = isExempt && t === 0 ? "Next attend: —" : "Next attend: " + nextAtt.toFixed(1) + "%";
        if (nextSkipEl) nextSkipEl.textContent = isExempt && t === 0 ? "Next skip: —" : "Next skip: " + nextSkip.toFixed(1) + "%";

        if (boxEl) {
            if (isExempt && t === 0) {
                boxEl.textContent = portalStatus || "Not required (Online / NPTEL)";
            } else if (t === 0) {
                boxEl.textContent = "No classes held yet.";
            } else if (isSafe) {
                if (skips === 0) {
                    boxEl.textContent = "0 skips left · Don't miss next class for " + target + "%.";
                } else {
                    var skipWord = skips === 1 ? "class" : "classes";
                    boxEl.textContent = (skips <= 2 ? "Tight · " : "") + "Can skip " + skips + " " + skipWord + " for " + target + "%.";
                }
            } else {
                var needed = Math.ceil((target * t - 100 * p) / (100 - target));
                var needWord = needed === 1 ? "class" : "classes";
                boxEl.textContent = "Below " + target + "% · Attend next " + needed + " " + needWord + ".";
            }
        }
    }

    function updateKpiForTarget() {
        var target = getEffectiveTarget();
        var riskCount = 0;
        var sumP = 0;
        var sumT = 0;
        document.querySelectorAll(".sub-card").forEach(function (card) {
            var isEx = card.getAttribute("data-exempt") === "true";
            var p = parseInt(card.getAttribute("data-present"), 10) || 0;
            var t = parseInt(card.getAttribute("data-total"), 10) || 0;
            if (!isEx) {
                sumP += p;
                sumT += t;
                if (t > 0 && (p / t) * 100 < target) riskCount++;
            }
        });
        var riskEl = document.getElementById("kpi-at-risk");
        if (riskEl) {
            riskEl.textContent = String(riskCount);
            riskEl.classList.toggle("text-danger", riskCount > 0);
        }
        var statusPill = document.getElementById("overall-status-pill");
        if (statusPill && sumT > 0) {
            var ov = (sumP / sumT) * 100;
            var ok = ov >= target;
            statusPill.className = "stats-status-pill " + (ok ? "pct-safe" : "pct-danger");
            statusPill.textContent = ok ? "Safe" : "Below " + target + "%";
        }
    }

    function refreshAllCards() {
        document.querySelectorAll(".sub-card").forEach(refreshCard);
        updateKpiForTarget();
    }

    // Event delegation for +1 Attend / +1 Skip / Reset (works after dynamic re-renders)
    document.addEventListener("click", function (e) {
        var simBtn = e.target.closest(".sim-action");
        if (simBtn) {
            var idx = simBtn.getAttribute("data-idx");
            var addP = parseInt(simBtn.getAttribute("data-add-p"), 10) || 0;
            var addT = parseInt(simBtn.getAttribute("data-add-t"), 10) || 0;
            var card = document.querySelector('.sub-card[data-idx="' + idx + '"]');
            if (card) {
                card.setAttribute("data-present", (parseInt(card.getAttribute("data-present"), 10) || 0) + addP);
                card.setAttribute("data-total", (parseInt(card.getAttribute("data-total"), 10) || 0) + addT);
                refreshCard(card);
            }
            return;
        }
        var resBtn = e.target.closest(".sim-reset");
        if (resBtn) {
            var rIdx = resBtn.getAttribute("data-idx");
            var rCard = document.querySelector('.sub-card[data-idx="' + rIdx + '"]');
            if (rCard) {
                rCard.setAttribute("data-present", rCard.getAttribute("data-orig-p"));
                rCard.setAttribute("data-total", rCard.getAttribute("data-orig-t"));
                refreshCard(rCard);
            }
            return;
        }
        var dispBtn = e.target.closest(".open-dispute-btn");
        if (dispBtn) {
            openDisputeFor(dispBtn.getAttribute("data-subject"), dispBtn.getAttribute("data-date"));
            return;
        }
        var jumpCalBtn = e.target.closest(".jump-cal-date-btn");
        if (jumpCalBtn) {
            var targetDate = jumpCalBtn.getAttribute("data-date");
            activateTab("tab-calendar");
            var parsed = parseDmy(targetDate);
            if (parsed) {
                currentMonth = parsed.getMonth();
                currentYear = parsed.getFullYear();
                renderCalendar();
                showDayDetails(targetDate);
            }
        }
    });

    function renderSubjectsDynamically(subjects) {
        var grid = document.getElementById("subject-grid-container");
        if (!grid || !Array.isArray(subjects)) return;
        var countMeta = document.getElementById("subjects-count-meta");
        if (countMeta) countMeta.textContent = String(subjects.length);
        var html = "";
        subjects.forEach(function (s, idx) {
            var isEx = Boolean(s.is_exempt);
            var cls = isEx ? "exempt-border" : (s.danger_level === "critical" ? "danger-border" : (s.danger_level === "warning" ? "warn-border" : "safe-border"));
            var pctCls = isEx ? "pct-exempt" : (s.pct >= 75 ? "pct-safe" : "pct-danger");
            var pctVal = isEx ? 100 : Math.min(Number(s.pct || 0), 100);
            var ringOffset = (RING_CIRCUMFERENCE * (1 - pctVal / 100)).toFixed(2);
            var metaRow =
                '<div class="sub-card-meta-row">' +
                (s.subject_type ? '<span class="sub-type-pill">' + escapeHtml(s.subject_type) + '</span>' : '') +
                (s.portal_status ? '<span class="sub-status-pill' + (isEx ? ' is-exempt' : '') + '">' + escapeHtml(s.portal_status) + '</span>' : '') +
                '<span class="sim-delta-badge" id="sim-badge-' + idx + '"></span>' +
                '</div>';
            var cumRow = (s.planned && s.cumulative_pct !== null && s.cumulative_pct !== undefined)
                ? '<p class="sub-cum-note tabular-nums" id="cum-' + idx + '">Cumulative: ' + s.cumulative_pct + '% of ' + s.planned + ' planned</p>'
                : '';
            html +=
                '<article class="sub-card ' + cls + '" data-idx="' + idx + '" data-name="' + escapeHtml(s.name) + '"' +
                ' data-present="' + s.present + '" data-total="' + s.total + '" data-orig-p="' + s.present + '" data-orig-t="' + s.total + '"' +
                ' data-exempt="' + (isEx ? "true" : "false") + '" data-portal-status="' + escapeHtml(s.portal_status || "") + '">' +
                metaRow +
                '<div class="sub-bar-layout">' +
                '<h4>' + escapeHtml(s.name) + '</h4>' +
                '<div class="pct-display tabular-nums ' + pctCls + '" id="pct-' + idx + '">' + (isEx ? 'Exempt' : s.pct + '%') + '</div>' +
                '<div class="progress-track"><div class="progress-fill" id="bar-' + idx + '" data-pct="' + pctVal + '"></div></div>' +
                '<p class="sub-count tabular-nums" id="count-' + idx + '">Attended <b>' + s.present + '</b> / <b>' + s.total + '</b> classes</p>' +
                cumRow +
                '</div>' +
                '<div class="sub-ring-layout">' +
                '<div class="sub-ring-wrap">' +
                '<svg class="sub-ring-svg" viewBox="0 0 96 96" aria-hidden="true">' +
                '<circle class="sub-ring-track" cx="48" cy="48" r="40"></circle>' +
                '<circle class="sub-ring-progress" id="ring-fill-' + idx + '" cx="48" cy="48" r="40" stroke-dasharray="251.33" stroke-dashoffset="' + ringOffset + '"></circle>' +
                '</svg>' +
                '<div class="sub-ring-center">' +
                '<span class="sub-ring-pct tabular-nums ' + pctCls + '" id="ring-pct-' + idx + '">' + (isEx ? '—' : Math.round(Number(s.pct || 0)) + '%') + '</span>' +
                '<span class="sub-ring-count tabular-nums" id="ring-count-' + idx + '">' + s.present + '/' + s.total + '</span>' +
                '</div></div>' +
                '<div class="sub-ring-info"><h4>' + escapeHtml(s.name) + '</h4>' +
                '<p class="sub-count tabular-nums">' + (isEx ? escapeHtml(s.portal_status || 'Online / NPTEL') : '<b>' + s.present + '</b> of <b>' + s.total + '</b> attended') + '</p>' +
                cumRow + '</div></div>' +
                '<div class="sim-box" id="status-box-' + idx + '">' + escapeHtml(s.status_msg || "") + '</div>' +
                '<div class="impact-strip tabular-nums">' +
                '<span class="impact-att" id="next-att-' + idx + '">Next attend: --%</span>' +
                '<span class="impact-skip" id="next-skip-' + idx + '">Next skip: --%</span></div>' +
                (isEx ? '' : (
                    '<div class="btn-group">' +
                    '<button type="button" class="btn-att sim-action" data-idx="' + idx + '" data-add-p="1" data-add-t="1">+1 Attend</button>' +
                    '<button type="button" class="btn-skip sim-action" data-idx="' + idx + '" data-add-p="0" data-add-t="1">+1 Skip</button>' +
                    '<button type="button" class="btn-res sim-reset" data-idx="' + idx + '">Reset</button>' +
                    '</div>'
                )) +
                '</article>';
        });
        grid.innerHTML = html;
        refreshAllCards();

        // Keep subject dropdowns synced
        var calFilter = document.getElementById("cal-subject-filter");
        if (calFilter) {
            var prev = calFilter.value;
            calFilter.innerHTML = '<option value="ALL">All subjects</option>' +
                subjects.map(function (s) { return '<option value="' + escapeHtml(s.name) + '">' + escapeHtml(s.name) + '</option>'; }).join("");
            calFilter.value = prev && subjects.some(function (s) { return s.name === prev; }) ? prev : "ALL";
        }
        var dispSel = document.getElementById("dispute-subject");
        if (dispSel && subjects.length > 0) {
            var prevD = dispSel.value;
            dispSel.innerHTML = subjects.map(function (s) { return '<option value="' + escapeHtml(s.name) + '">' + escapeHtml(s.name) + '</option>'; }).join("");
            if (prevD && subjects.some(function (s) { return s.name === prevD; })) dispSel.value = prevD;
        }
    }

    var targetSlider = document.getElementById("target-slider");
    var targetLabel = document.getElementById("target-label");
    var medicalToggle = document.getElementById("medical-toggle");
    var sliderZone = document.getElementById("threshold-slider-zone");

    function syncThresholdVisuals() {
        if (targetSlider) {
            var minVal = parseFloat(targetSlider.min) || 60;
            var maxVal = parseFloat(targetSlider.max) || 90;
            var curVal = parseFloat(targetSlider.value) || 75;
            var pct = Math.max(0, Math.min(100, ((curVal - minVal) / (maxVal - minVal)) * 100));
            targetSlider.style.setProperty("--slider-pct", pct + "%");
            targetSlider.disabled = medicalMode;
        }
        if (targetLabel) {
            targetLabel.textContent = getEffectiveTarget() + "%";
            targetLabel.classList.toggle("is-medical", medicalMode);
        }
        if (sliderZone) {
            sliderZone.classList.toggle("is-medical-active", medicalMode);
        }
    }

    // Bars vs Circular Rings View Mode Switcher (persisted in localStorage)
    var subjGridEl = document.getElementById("subject-grid-container");
    var btnViewBars = document.getElementById("btn-view-bars");
    var btnViewRings = document.getElementById("btn-view-rings");

    function applySubjectViewMode(mode) {
        var useRings = mode === "rings";
        if (subjGridEl) subjGridEl.classList.toggle("view-rings", useRings);
        if (btnViewBars) {
            btnViewBars.classList.toggle("active", !useRings);
            btnViewBars.setAttribute("aria-pressed", !useRings ? "true" : "false");
        }
        if (btnViewRings) {
            btnViewRings.classList.toggle("active", useRings);
            btnViewRings.setAttribute("aria-pressed", useRings ? "true" : "false");
        }
        try { localStorage.setItem("krono_view_mode", useRings ? "rings" : "bars"); } catch (e) {}
    }

    if (btnViewBars) btnViewBars.addEventListener("click", function () { applySubjectViewMode("bars"); });
    if (btnViewRings) btnViewRings.addEventListener("click", function () { applySubjectViewMode("rings"); });
    var savedViewMode = "bars";
    try { savedViewMode = localStorage.getItem("krono_view_mode") || "bars"; } catch (e) {}
    applySubjectViewMode(savedViewMode);

    if (targetSlider) {
        targetSlider.addEventListener("input", function () {
            targetThreshold = parseInt(targetSlider.value, 10);
            syncThresholdVisuals();
            refreshAllCards();
            renderVacationTable();
        });
    }
    if (medicalToggle) {
        medicalToggle.addEventListener("change", function () {
            medicalMode = medicalToggle.checked;
            syncThresholdVisuals();
            refreshAllCards();
            renderVacationTable();
        });
    }

    syncThresholdVisuals();
    refreshAllCards();

    // 4. Leave Planner
    var vacInput = document.getElementById("vacation-days-input");
    var vacBody = document.getElementById("vacation-table-body");
    var vacBtn = document.getElementById("btn-calc-vacation");

    function renderVacationTable() {
        if (!vacBody) return;
        var skipCount = parseInt(vacInput.value, 10) || 1;
        var target = getEffectiveTarget();
        var targetDec = target / 100.0;
        vacBody.innerHTML = "";

        subjectsList.forEach(function (s) {
            if (s.is_exempt) {
                var trEx = document.createElement("tr");
                trEx.innerHTML =
                    "<td><b>" + escapeHtml(s.name) + "</b></td>" +
                    "<td class='tabular-nums'>Exempt</td>" +
                    "<td class='tabular-nums'>—</td>" +
                    "<td><span class='sub-status-pill is-exempt'>" + escapeHtml(s.portal_status || "Online / NPTEL") + "</span></td>";
                vacBody.appendChild(trEx);
                return;
            }
            var newTotal = s.total + skipCount;
            var newPct = newTotal > 0 ? (s.present / newTotal) * 100 : 0;
            var isSafe = newPct >= target;

            var verdictHtml = isSafe
                ? '<span class="badge-present">Safe (' + Math.floor((s.present - targetDec * newTotal) / targetDec) + ' left)</span>'
                : '<span class="badge-absent">Need ' + Math.ceil((targetDec * newTotal - s.present) / (1.0 - targetDec)) + ' classes</span>';

            var tr = document.createElement("tr");
            tr.innerHTML =
                "<td><b>" + escapeHtml(s.name) + "</b></td>" +
                "<td class='tabular-nums'>" + Number(s.pct || 0).toFixed(2) + "% (" + s.present + "/" + s.total + ")</td>" +
                "<td class='tabular-nums' style='color:" + (isSafe ? "var(--status-present-text)" : "var(--status-absent-text)") + "; font-weight:600;'>" +
                newPct.toFixed(2) + "% (" + s.present + "/" + newTotal + ")</td>" +
                "<td>" + verdictHtml + "</td>";
            vacBody.appendChild(tr);
        });
    }

    if (vacBtn && vacInput) {
        vacBtn.addEventListener("click", renderVacationTable);
        vacInput.addEventListener("input", renderVacationTable);
        renderVacationTable();
    }

    // 5. SGPA Trend & Grade Predictor
    function animateChartBars(container) {
        (container || document).querySelectorAll(".chart-bar").forEach(function (bar) {
            var sgpa = parseFloat(bar.getAttribute("data-sgpa")) || 0;
            bar.style.height = (sgpa > 0 ? Math.min((sgpa / 10.0) * 100, 100) : 14) + "%";
        });
    }
    animateChartBars(document);

    var predInt = document.getElementById("pred-internal");
    var predExtMax = document.getElementById("pred-external-max");
    var predOut = document.getElementById("grade-predictor-output");

    function updateGradePredictor() {
        if (!predOut) return;
        var internal = parseFloat(predInt.value) || 0;
        var extMax = parseFloat(predExtMax.value) || 60;
        var totalMax = 40 + extMax;
        var targets = [
            { grade: "O (90%+)", reqPct: 0.90 },
            { grade: "A+ (80%+)", reqPct: 0.80 },
            { grade: "A (70%+)", reqPct: 0.70 },
            { grade: "B+ (60%+)", reqPct: 0.60 }
        ];
        predOut.innerHTML = targets.map(function (t) {
            var neededExt = Math.max(0, Math.ceil(t.reqPct * totalMax) - internal);
            var ok = neededExt <= extMax;
            return '<div class="grade-pred-chip"><div class="pred-grade">' + t.grade + '</div>' +
                '<div class="pred-score ' + (ok ? "achievable" : "unreachable") + '">' +
                (ok ? "Need " + neededExt + " / " + extMax : "Out of reach") + '</div></div>';
        }).join("");
    }
    if (predInt && predExtMax) {
        predInt.addEventListener("input", updateGradePredictor);
        predExtMax.addEventListener("input", updateGradePredictor);
        updateGradePredictor();
    }

    function bindSemesterSelect() {
        var semSelect = document.getElementById("sem-select");
        if (!semSelect) return;
        semSelect.addEventListener("change", function () {
            document.querySelectorAll(".sem-block").forEach(function (blk) { blk.classList.remove("active"); });
            var chosen = document.getElementById(semSelect.value);
            if (chosen) chosen.classList.add("active");
        });
    }
    bindSemesterSelect();

    // 6. Dispute Letter Generator
    var dispSubj = document.getElementById("dispute-subject");
    var dispDate = document.getElementById("dispute-date");
    var dispReason = document.getElementById("dispute-reason");
    var dispOut = document.getElementById("dispute-output");
    var genDispBtn = document.getElementById("btn-generate-dispute");
    var copyDispBtn = document.getElementById("btn-copy-dispute");

    function generateDisputeText() {
        if (!dispOut || !dispSubj) return;
        var subj = dispSubj.value || "Subject";
        var dt = dispDate ? dispDate.value : "";
        var rsn = dispReason ? dispReason.value : "";
        var portalName = portalData.portal_label || "college portal";

        dispOut.value =
            "To,\n" +
            (portalData.incharge || "Faculty Incharge") + ",\n" +
            "Department Faculty Incharge, Amritsar Group of Colleges\n\n" +
            "Subject: Request for Attendance Correction in " + subj + " (" + dt + ")\n\n" +
            "Respected Sir/Madam,\n" +
            "I am " + (portalData.student_name || "Student") + " (Roll No: " + portalData.student_id + "). " +
            "On " + dt + ", my attendance in '" + subj + "' was marked as ABSENT on " + portalName + ". " +
            rsn + "\n\n" +
            "Kindly verify and update my attendance record for this lecture.\n\n" +
            "Regards,\n" +
            (portalData.student_name || "Student") + "\n" +
            "Roll No: " + portalData.student_id;
    }

    function openDisputeFor(subjectName, dateStr) {
        activateTab("tab-alerts");
        if (dispSubj && subjectName) {
            var matched = false;
            for (var i = 0; i < dispSubj.options.length; i++) {
                if (dispSubj.options[i].value === subjectName) {
                    dispSubj.selectedIndex = i;
                    matched = true;
                    break;
                }
            }
            if (!matched) {
                var snLow = subjectName.toLowerCase();
                for (var j = 0; j < dispSubj.options.length; j++) {
                    if (dispSubj.options[j].value.toLowerCase().indexOf(snLow) !== -1) {
                        dispSubj.selectedIndex = j;
                        break;
                    }
                }
            }
        }
        if (dispDate && dateStr) dispDate.value = dateStr;
        generateDisputeText();
    }

    if (genDispBtn) {
        genDispBtn.addEventListener("click", generateDisputeText);
        generateDisputeText();
    }
    if (copyDispBtn) {
        copyDispBtn.addEventListener("click", function () {
            if (!dispOut) return;
            dispOut.select();
            navigator.clipboard.writeText(dispOut.value);
            copyDispBtn.textContent = "Copied to clipboard";
            setTimeout(function () { copyDispBtn.textContent = "Copy application text"; }, 2000);
        });
    }

    // 7. Web Push & Email Alerts
    var pushBtn = document.getElementById("btn-enable-push");
    var pushStatus = document.getElementById("push-status-text");

    function urlBase64ToUint8Array(base64String) {
        var padding = "=".repeat((4 - (base64String.length % 4)) % 4);
        var base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
        var rawData = window.atob(base64);
        var out = new Uint8Array(rawData.length);
        for (var i = 0; i < rawData.length; ++i) out[i] = rawData.charCodeAt(i);
        return out;
    }

    if (pushBtn && pushStatus) {
        pushBtn.addEventListener("click", async function () {
            if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
                pushStatus.textContent = "Web Push is not supported in this browser.";
                return;
            }
            try {
                pushStatus.textContent = "Registering service worker...";
                var reg = await navigator.serviceWorker.register("/sw.js");
                await navigator.serviceWorker.ready;
                var perm = await Notification.requestPermission();
                if (perm !== "granted") {
                    pushStatus.textContent = "Notification permission denied.";
                    return;
                }
                var keyData = await (await fetch("/api/vapid-public-key")).json();
                if (!keyData.publicKey) {
                    pushStatus.textContent = "Push key not configured on server.";
                    return;
                }
                var sub = await reg.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: urlBase64ToUint8Array(keyData.publicKey)
                });
                var res = await (await fetch("/api/test-push", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ subscription: sub.toJSON() })
                })).json();
                pushStatus.textContent = res.ok ? "Push alerts active on this device." : res.message;
            } catch (err) {
                pushStatus.textContent = "Push setup failed: " + err.message;
            }
        });
    }

    var sendEmailBtn = document.getElementById("btn-send-email-alert");
    var emailStatus = document.getElementById("email-alert-status");
    if (sendEmailBtn && emailStatus) {
        sendEmailBtn.addEventListener("click", function () {
            emailStatus.textContent = "Saving email...";
            fetch("/api/send-alert", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: document.getElementById("alert-to-email").value })
            })
                .then(function (r) { return r.json(); })
                .then(function (res) {
                    emailStatus.textContent = res.message;
                    emailStatus.className = "status-feedback " + (res.ok ? "is-ok" : "is-warn");
                });
        });
    }

    // 8. Cloud Password Vault
    var encryptVaultBtn = document.getElementById("btn-encrypt-vault");
    var wipeVaultBtn = document.getElementById("btn-wipe-vault");
    var vaultStatusMsg = document.getElementById("vault-status-msg");

    function updateVaultState(enableVault) {
        if (!vaultStatusMsg) return;
        vaultStatusMsg.textContent = enableVault ? "Encrypting credentials..." : "Wiping vault...";
        vaultStatusMsg.className = "status-feedback";
        fetch("/api/toggle-vault", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ enable: enableVault })
        })
            .then(function (r) { return r.json(); })
            .then(function (res) {
                vaultStatusMsg.textContent = res.message;
                vaultStatusMsg.className = "status-feedback " + (res.vault_enabled ? "is-ok" : "is-warn");
                if (encryptVaultBtn) {
                    encryptVaultBtn.textContent = res.vault_enabled ? "Re-encrypt vault" : "Save to encrypted vault";
                }
            });
    }
    if (encryptVaultBtn) encryptVaultBtn.addEventListener("click", function () { updateVaultState(true); });
    if (wipeVaultBtn) wipeVaultBtn.addEventListener("click", function () { updateVaultState(false); });

    // 9. Password Changer
    var submitPwBtn = document.getElementById("btn-submit-password");
    var cpStatus = document.getElementById("cp-status-msg");
    if (submitPwBtn && cpStatus) {
        submitPwBtn.addEventListener("click", function () {
            cpStatus.textContent = "Updating password...";
            cpStatus.className = "status-feedback";
            fetch("/api/change-password", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    old_password: document.getElementById("cp-old").value,
                    new_password: document.getElementById("cp-new").value,
                    confirm_password: document.getElementById("cp-confirm").value
                })
            })
                .then(function (r) { return r.json(); })
                .then(function (res) {
                    cpStatus.textContent = res.message;
                    cpStatus.className = "status-feedback " + (res.ok ? "is-ok" : "is-warn");
                });
        });
    }

    // 10. Interactive Calendar
    var subjFilter = document.getElementById("cal-subject-filter");
    var calBody = document.getElementById("cal-body");
    var monthLabel = document.getElementById("cal-month-label");
    var dateTitle = document.getElementById("selected-date-title");
    var dateList = document.getElementById("selected-date-list");
    var now = new Date();
    var currentMonth = now.getMonth();
    var currentYear = now.getFullYear();
    var selectedDateStr = null;
    var monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

    function pad2(n) { return n < 10 ? "0" + n : "" + n; }

    function parseDmy(dateStr) {
        if (!dateStr) return null;
        var m = String(dateStr).match(/^(\d{2})-(\d{2})-(\d{4})$/);
        if (!m) return null;
        return new Date(parseInt(m[3], 10), parseInt(m[2], 10) - 1, parseInt(m[1], 10));
    }

    function subjectMatchesFilter(recSubj, filterVal) {
        if (!filterVal || filterVal === "ALL") return true;
        if (recSubj === filterVal) return true;
        return Boolean(recSubj && filterVal.toLowerCase().indexOf(recSubj.toLowerCase()) !== -1);
    }

    function getLatestRecordDate(records) {
        var bestDate = null;
        var bestStr = null;
        (records || []).forEach(function (r) {
            var dt = parseDmy(r.date);
            if (dt && (!bestDate || dt > bestDate)) {
                bestDate = dt;
                bestStr = r.date;
            }
        });
        return bestStr;
    }

    var dateSummary = document.getElementById("selected-date-summary");
    var weekdayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    var monthShortNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    function formatHumanDate(dateStr) {
        var dt = parseDmy(dateStr);
        if (!dt) return dateStr || "Select a date";
        return weekdayNames[dt.getDay()] + ", " + dt.getDate() + " " + monthShortNames[dt.getMonth()] + " " + dt.getFullYear();
    }

    function showDayDetails(dateStr) {
        selectedDateStr = dateStr;
        var filterVal = subjFilter ? subjFilter.value : "ALL";
        var matches = allRecords.filter(function (r) {
            return r.date === dateStr && subjectMatchesFilter(r.subject, filterVal);
        });
        if (dateTitle) dateTitle.textContent = formatHumanDate(dateStr);
        if (dateSummary) {
            if (matches.length === 0) {
                dateSummary.textContent = "No lectures recorded on this day.";
            } else {
                var pCount = matches.filter(function (m) { return m.status === "PRESENT"; }).length;
                var aCount = matches.length - pCount;
                var lecWord = matches.length === 1 ? "lecture" : "lectures";
                dateSummary.textContent = matches.length + " " + lecWord + " · " + pCount + " Present · " + aCount + " Absent";
            }
        }
        if (!dateList) return;
        if (matches.length === 0) {
            dateList.innerHTML = '<div class="muted-note">No records logged for this date.</div>';
            return;
        }
        dateList.innerHTML = matches.map(function (m) {
            var isPres = m.status === "PRESENT";
            return '<div class="today-pill"><span class="today-subj-name">' + escapeHtml(m.subject) + '</span>' +
                '<div class="today-status-wrap"><span class="' + (isPres ? "badge-present" : "badge-absent") + '">' + escapeHtml(m.status) + '</span>' +
                (!isPres ? '<button type="button" class="btn-dispute-pill open-dispute-btn" data-subject="' + escapeHtml(m.subject) + '" data-date="' + escapeHtml(m.date) + '">Dispute</button>' : '') +
                '</div></div>';
        }).join("");
    }

    function renderCalendar() {
        if (!calBody) return;
        calBody.innerHTML = "";
        if (monthLabel) monthLabel.textContent = monthNames[currentMonth] + " " + currentYear;
        var firstDay = new Date(currentYear, currentMonth, 1).getDay();
        var daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
        var filterVal = subjFilter ? subjFilter.value : "ALL";
        var todayObj = new Date();
        var todayStr = pad2(todayObj.getDate()) + "-" + pad2(todayObj.getMonth() + 1) + "-" + todayObj.getFullYear();

        for (var i = 0; i < firstDay; i++) {
            var empty = document.createElement("div");
            empty.className = "cal-cell empty";
            calBody.appendChild(empty);
        }
        for (var d = 1; d <= daysInMonth; d++) {
            var dateStr = pad2(d) + "-" + pad2(currentMonth + 1) + "-" + currentYear;
            var dayRecords = allRecords.filter(function (r) {
                return r.date === dateStr && subjectMatchesFilter(r.subject, filterVal);
            });
            var cell = document.createElement("button");
            cell.type = "button";
            cell.className = "cal-cell";
            if (dayRecords.length > 0) {
                var presCount = dayRecords.filter(function (r) { return r.status === "PRESENT"; }).length;
                var absCount = dayRecords.length - presCount;
                cell.classList.add("has-records");
                cell.classList.add(presCount > 0 && absCount === 0 ? "day-present" : (absCount > 0 && presCount === 0 ? "day-absent" : "day-mixed"));
                cell.innerHTML = '<span class="cal-day-num tabular-nums">' + d + '</span>' +
                    '<span class="cal-day-meta"><span class="cal-cell-dot" aria-hidden="true"></span><span class="cal-dot-count tabular-nums">' + dayRecords.length + '</span></span>';
            } else {
                cell.classList.add("is-unmarked");
                cell.innerHTML = '<span class="cal-day-num tabular-nums">' + d + '</span>' +
                    '<span class="cal-day-meta cal-day-meta-empty" aria-hidden="true"></span>';
            }
            if (dateStr === todayStr) cell.classList.add("is-today");
            if (selectedDateStr === dateStr) cell.classList.add("selected");
            cell.setAttribute("aria-label", formatHumanDate(dateStr) + (dayRecords.length > 0 ? ", " + dayRecords.length + " lectures" : ", no lectures"));
            (function (ds, el) {
                el.addEventListener("click", function () {
                    document.querySelectorAll(".cal-cell").forEach(function (c) { c.classList.remove("selected"); });
                    el.classList.add("selected");
                    showDayDetails(ds);
                });
            })(dateStr, cell);
            calBody.appendChild(cell);
        }
    }

    if (calBody) {
        document.getElementById("cal-prev").addEventListener("click", function () {
            currentMonth--;
            if (currentMonth < 0) { currentMonth = 11; currentYear--; }
            renderCalendar();
        });
        document.getElementById("cal-next").addEventListener("click", function () {
            currentMonth++;
            if (currentMonth > 11) { currentMonth = 0; currentYear++; }
            renderCalendar();
        });
        var calTodayBtn = document.getElementById("cal-today");
        if (calTodayBtn) {
            calTodayBtn.addEventListener("click", function () {
                var td = new Date();
                var tdStr = pad2(td.getDate()) + "-" + pad2(td.getMonth() + 1) + "-" + td.getFullYear();
                currentMonth = td.getMonth();
                currentYear = td.getFullYear();
                selectedDateStr = tdStr;
                renderCalendar();
                showDayDetails(tdStr);
            });
        }
        if (subjFilter) {
            subjFilter.addEventListener("change", function () {
                renderCalendar();
                if (selectedDateStr) showDayDetails(selectedDateStr);
            });
        }
        var latestStr = getLatestRecordDate(allRecords);
        var hasCurrentMonthRec = allRecords.some(function (r) {
            var dt = parseDmy(r.date);
            return dt && dt.getMonth() === currentMonth && dt.getFullYear() === currentYear;
        });
        if (!hasCurrentMonthRec && latestStr) {
            var ldt = parseDmy(latestStr);
            if (ldt) {
                currentMonth = ldt.getMonth();
                currentYear = ldt.getFullYear();
            }
        }
        if (latestStr) selectedDateStr = latestStr;
        renderCalendar();
        if (latestStr) showDayDetails(latestStr);
    }

    // 11. Dynamic Section Renderers (Results, Fees, Profile, Notices)
    window.renderResultsTabDynamically = function (results) {
        var sgpaCard = document.getElementById("sgpa-trend-card");
        var msSection = document.getElementById("marksheets-section");
        if (!results || results.length === 0) return;

        if (sgpaCard) {
            var raList = [];
            var barsHtml = results.map(function (sem) {
                var isRa = Boolean(sem.has_reappear);
                if (isRa) raList.push(sem);
                return '<div class="chart-bar-wrap">' +
                    (isRa
                        ? '<span class="chart-val chart-val-ra tabular-nums">RA' + (sem.sgpa > 0 ? " · " + sem.sgpa : "") + '</span><div class="chart-bar chart-bar-ra" data-sgpa="' + sem.sgpa + '"></div>'
                        : '<span class="chart-val tabular-nums">' + (sem.sgpa > 0 ? sem.sgpa : "N/A") + '</span><div class="chart-bar" data-sgpa="' + sem.sgpa + '"></div>') +
                    '<span class="chart-label">' + escapeHtml(sem.semester) + '</span></div>';
            }).join("");

            var callout = raList.length > 0
                ? '<div class="standing-callout standing-alert"><div class="standing-title">Active re-appear notice</div>' +
                  raList.map(function (r) {
                      var subs = (r.reappear_subjects && r.reappear_subjects.length) ? r.reappear_subjects.join(", ") : "Pending re-examination";
                      return '<div class="standing-row"><b>' + escapeHtml(r.semester) + ':</b> ' + escapeHtml(subs) + '</div>';
                  }).join("") + '</div>'
                : '<div class="standing-callout standing-clear">All published semesters cleared with zero backlogs.</div>';

            sgpaCard.innerHTML = '<h2 class="section-heading">Semester SGPA trend</h2>' +
                '<p class="muted-note" style="margin:4px 0 12px;">Grade-point progression across published semesters</p>' +
                '<div class="chart-row">' + barsHtml + '</div>' + callout;
            animateChartBars(sgpaCard);
        }

        if (msSection) {
            var opts = results.map(function (sem, idx) {
                return '<option value="sem-' + escapeHtml(sem.code) + '"' + (idx === results.length - 1 ? ' selected' : '') + '>' + escapeHtml(sem.semester) + '</option>';
            }).join("");
            var blocks = results.map(function (sem, idx) {
                var inner = '';
                if (sem.tables && sem.tables.length > 0) {
                    inner = sem.tables.map(function (tbl) {
                        var rows = tbl.map(function (row, rIdx) {
                            return '<tr>' + row.map(function (cell) {
                                return rIdx === 0 ? '<th>' + escapeHtml(cell) + '</th>' : '<td>' + escapeHtml(cell) + '</td>';
                            }).join("") + '</tr>';
                        }).join("");
                        return '<div class="table-responsive" style="margin-bottom:20px;"><table>' + rows + '</table></div>';
                    }).join("");
                } else {
                    inner = '<div class="editorial-card muted-note">No marks table published for ' + escapeHtml(sem.semester) + '.</div>';
                }
                return '<div id="sem-' + escapeHtml(sem.code) + '" class="sem-block' + (idx === results.length - 1 ? ' active' : '') + '">' +
                    '<h3 class="subsection-heading">' + escapeHtml(sem.semester) + '</h3>' + inner + '</div>';
            }).join("");

            msSection.innerHTML = '<div class="marksheet-header"><h2 class="section-heading">Official semester marksheets</h2>' +
                '<div class="inline-field"><label for="sem-select" class="cal-filter-label">Semester</label>' +
                '<select class="sem-dropdown" id="sem-select">' + opts + '</select></div></div>' + blocks;
            bindSemesterSelect();
        }
    };

    window.renderFeesTabDynamically = function (fees, studentId, portalLabel, feeSummary, feeLinks) {
        var container = document.getElementById("fees-dynamic-container");
        if (!container) return;
        var summaryHtml = "";
        if (feeSummary && (feeSummary.total || feeSummary.paid || feeSummary.balance)) {
            var hasDue = feeSummary.balance && ["₹0.00", "₹0", "0", "0.00"].indexOf(feeSummary.balance) === -1;
            var dueMeta = feeSummary.due_date ? '<div class="tiny-meta">Last date: ' + escapeHtml(feeSummary.due_date) + '</div>' : '';
            summaryHtml =
                '<div class="kpi-strip fee-summary-strip">' +
                '<div class="kpi-card"><div class="kpi-label">Total fee</div><div class="kpi-value tabular-nums">' + escapeHtml(feeSummary.total || "—") + '</div></div>' +
                '<div class="kpi-card"><div class="kpi-label">Paid</div><div class="kpi-value tabular-nums" style="color:var(--status-present-text);">' + escapeHtml(feeSummary.paid || "—") + '</div></div>' +
                '<div class="kpi-card"><div class="kpi-label">Balance due</div><div class="kpi-value tabular-nums" style="color:' + (hasDue ? 'var(--status-absent-text)' : 'var(--status-present-text)') + ';">' + escapeHtml(feeSummary.balance || "—") + '</div>' + dueMeta + '</div>' +
                '</div>';
        }
        var linksHtml = "";
        if (Array.isArray(feeLinks) && feeLinks.length > 0) {
            linksHtml = '<div class="editorial-card" style="padding:16px 20px;"><div class="kpi-label" style="margin-bottom:8px;">Official fee receipts</div><div class="resource-links-row" style="margin-top:0;">' +
                feeLinks.map(function (lk) { return '<a href="' + escapeHtml(lk.url) + '" target="_blank" rel="noopener" class="resource-link-pill">' + escapeHtml(lk.label) + '</a>'; }).join("") +
                '</div></div>';
        }
        var validTables = (fees || []).filter(function (tbl) { return Array.isArray(tbl) && tbl.length > 1; });
        if (validTables.length === 0) {
            container.innerHTML = summaryHtml + linksHtml +
                '<div class="editorial-card empty-state-card">' +
                '<div class="empty-check-circle" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></div>' +
                '<h2 class="section-heading">No pending dues reported</h2>' +
                '<p class="muted-note" style="max-width:480px; margin:6px auto 0;">No active fee demands or outstanding balances were returned for roll <b class="mono-text">' +
                escapeHtml(studentId || "") + '</b> on ' + escapeHtml(portalLabel || "your portal") + '.</p></div>';
            return;
        }
        container.innerHTML = summaryHtml + linksHtml + validTables.map(function (tbl) {
            var rows = tbl.map(function (row, rIdx) {
                return '<tr>' + row.map(function (cell) {
                    return rIdx === 0 ? '<th>' + escapeHtml(cell) + '</th>' : '<td>' + escapeHtml(cell) + '</td>';
                }).join("") + '</tr>';
            }).join("");
            return '<div class="editorial-card" style="padding:0; overflow:hidden;"><div class="table-responsive" style="margin-top:0; border:none; border-radius:0;"><table>' + rows + '</table></div></div>';
        }).join("");
    };

    function renderDashboardStatsDynamically(stats) {
        var wrap = document.getElementById("ums-dashboard-stats-wrap");
        if (!wrap) return;
        if (!Array.isArray(stats) || stats.length === 0) {
            wrap.style.display = "none";
            wrap.innerHTML = "";
            return;
        }
        wrap.style.display = "grid";
        wrap.innerHTML = stats.map(function (st) {
            return '<div class="portal-mini-stat">' +
                '<div class="kpi-label">' + escapeHtml(st.label) + '</div>' +
                '<div class="portal-mini-val tabular-nums">' + escapeHtml(st.value) + '</div>' +
                (st.sub ? '<div class="tiny-meta">' + escapeHtml(st.sub) + '</div>' : '') +
                '</div>';
        }).join("");
    }

    function renderStructuredTableHtml(tbl) {
        var head = (tbl.headers && tbl.headers.length)
            ? '<thead><tr>' + tbl.headers.map(function (h) { return '<th>' + escapeHtml(h) + '</th>'; }).join("") + '</tr></thead>'
            : '';
        var body = (tbl.rows || []).map(function (r) {
            return '<tr>' + r.map(function (c) { return '<td>' + escapeHtml(c) + '</td>'; }).join("") + '</tr>';
        }).join("");
        return '<div class="table-responsive" style="margin-bottom:14px;"><table>' + head + '<tbody>' + body + '</tbody></table></div>';
    }

    function renderAcademicsTabDynamically(payload) {
        var container = document.getElementById("academics-dynamic-container");
        if (!container) return;
        var assignments = payload.assignments || [];
        var timetable = payload.timetable || [];
        var internalMarks = payload.internal_marks || [];
        var notices = payload.notices || [];
        var modules = (payload.portal_modules || []).filter(function (m) {
            return ["attendance", "results", "fees", "profile"].indexOf(m.category) === -1;
        });

        var parts = [];
        if (assignments.length > 0) {
            parts.push(
                '<div class="editorial-card module-card" data-category="assignments">' +
                '<div class="module-card-head"><h2 class="section-heading">Assignments</h2><span class="portal-source-label">' + assignments.length + '</span></div>' +
                '<div class="table-responsive"><table><thead><tr><th>Title</th><th>Subject</th><th>Due date</th><th>Status</th><th>Marks</th></tr></thead><tbody>' +
                assignments.map(function (a) {
                    var titleCell = a.link
                        ? '<a href="' + escapeHtml(a.link) + '" target="_blank" rel="noopener" class="module-inline-link">' + escapeHtml(a.title) + '</a>'
                        : escapeHtml(a.title);
                    return '<tr><td>' + titleCell + '</td><td>' + escapeHtml(a.subject || "—") + '</td>' +
                        '<td class="mono-text">' + escapeHtml(a.due_date || "—") + '</td>' +
                        '<td><span class="badge-present">' + escapeHtml(a.status || "Assigned") + '</span></td>' +
                        '<td class="tabular-nums">' + escapeHtml(a.marks || "—") + '</td></tr>';
                }).join("") + '</tbody></table></div></div>'
            );
        }
        if (timetable.length > 0) {
            parts.push(
                '<div class="editorial-card module-card" data-category="timetable"><h2 class="section-heading" style="margin-bottom:12px;">Timetable &amp; schedule</h2>' +
                timetable.map(function (t) {
                    return '<h3 class="subsection-heading" style="margin-top:12px;">' + escapeHtml(t.title || "Schedule") + '</h3>' + renderStructuredTableHtml(t);
                }).join("") + '</div>'
            );
        }
        if (internalMarks.length > 0) {
            parts.push(
                '<div class="editorial-card module-card" data-category="internal_marks"><h2 class="section-heading" style="margin-bottom:12px;">Internal &amp; sessional marks</h2>' +
                internalMarks.map(function (t) {
                    return '<h3 class="subsection-heading" style="margin-top:12px;">' + escapeHtml(t.title || "Marks") + '</h3>' + renderStructuredTableHtml(t);
                }).join("") + '</div>'
            );
        }
        if (notices.length > 0) {
            parts.push(
                '<div class="editorial-card module-card" data-category="notices">' +
                '<div class="module-card-head"><h2 class="section-heading">Notices &amp; activity</h2><span class="portal-source-label">' + notices.length + '</span></div>' +
                '<div class="notices-list">' + notices.map(function (n) {
                    return '<div class="notice-row"><span class="notice-title">' + escapeHtml(n.title) + '</span>' +
                        '<span class="notice-meta mono-text">' + escapeHtml(n.date || n.meta || "") + '</span></div>';
                }).join("") + '</div></div>'
            );
        }
        modules.forEach(function (mod) {
            var statsHtml = (mod.stats && mod.stats.length)
                ? '<div class="portal-stats-strip" style="margin-bottom:16px;">' + mod.stats.map(function (st) {
                    return '<div class="portal-mini-stat"><div class="kpi-label">' + escapeHtml(st.label) + '</div>' +
                        '<div class="portal-mini-val tabular-nums">' + escapeHtml(st.value) + '</div>' +
                        (st.sub ? '<div class="tiny-meta">' + escapeHtml(st.sub) + '</div>' : '') + '</div>';
                }).join("") + '</div>' : '';
            var detHtml = (mod.details && mod.details.length)
                ? '<div class="profile-grid" style="margin-bottom:16px;">' + mod.details.slice(0, 12).map(function (pair) {
                    return '<div class="profile-item"><div class="profile-label">' + escapeHtml(pair[0]) + '</div><div class="profile-val">' + escapeHtml(pair[1]) + '</div></div>';
                }).join("") + '</div>' : '';
            var tblHtml = (mod.tables || []).map(renderStructuredTableHtml).join("");
            var itemsHtml = (mod.items && mod.items.length)
                ? '<div class="notices-list" style="margin-bottom:12px;">' + mod.items.map(function (it) {
                    return '<div class="notice-row"><span class="notice-title">' + escapeHtml(it.title) + '</span>' +
                        '<span class="notice-meta mono-text">' + escapeHtml(it.date || it.status || it.meta || "") + '</span></div>';
                }).join("") + '</div>' : '';
            var linksHtml = (mod.links && mod.links.length)
                ? '<div class="resource-links-row">' + mod.links.map(function (lk) {
                    return '<a href="' + escapeHtml(lk.url) + '" target="_blank" rel="noopener" class="resource-link-pill">' + escapeHtml(lk.label) + '</a>';
                }).join("") + '</div>' : '';

            var modCat = ["eligibility", "reappear", "assignments", "notices"].indexOf(mod.category) !== -1 ? mod.category : "portal_modules";
            parts.push(
                '<div class="editorial-card module-card" data-category="' + modCat + '">' +
                '<div class="module-card-head"><div><h2 class="section-heading">' + escapeHtml(mod.title) + '</h2>' +
                '<span class="tiny-meta">' + escapeHtml(mod.section || "Portal") + '</span></div>' +
                '<span class="portal-source-label">' + escapeHtml((mod.category || "general").replace(/_/g, " ")) + '</span></div>' +
                statsHtml + detHtml + tblHtml + itemsHtml + linksHtml + '</div>'
            );
        });

        container.innerHTML = parts.length > 0
            ? parts.join("")
            : '<div class="editorial-card empty-state-card"><h2 class="section-heading">No extra modules published</h2>' +
              '<p class="muted-note" style="max-width:480px; margin:6px auto 0;">When your university portal posts assignments, timetables, internal marks, notices, or other student sections, Krono fetches and displays them here automatically.</p></div>';
        applyModuleFilters();
    }

    var activeModuleFilter = "all";
    var moduleSearchInput = document.getElementById("modules-search-input");
    function syncVisibleModulePills() {
        var counts = {};
        var total = 0;
        document.querySelectorAll("#academics-dynamic-container .module-card").forEach(function (card) {
            var cat = card.getAttribute("data-category") || "portal_modules";
            counts[cat] = (counts[cat] || 0) + 1;
            total++;
        });
        document.querySelectorAll(".module-filter-pill").forEach(function (pill) {
            var f = pill.getAttribute("data-filter") || "all";
            if (f === "all") {
                pill.style.display = total > 0 ? "" : "none";
                return;
            }
            var hasItems = (counts[f] || 0) > 0;
            pill.style.display = hasItems ? "" : "none";
            if (!hasItems && activeModuleFilter === f) {
                activeModuleFilter = "all";
            }
        });
        document.querySelectorAll(".module-filter-pill").forEach(function (pill) {
            pill.classList.toggle("active", (pill.getAttribute("data-filter") || "all") === activeModuleFilter);
        });
    }

    function applyModuleFilters() {
        syncVisibleModulePills();
        var q = moduleSearchInput ? moduleSearchInput.value.trim().toLowerCase() : "";
        document.querySelectorAll("#academics-dynamic-container .module-card").forEach(function (card) {
            var cat = card.getAttribute("data-category") || "portal_modules";
            var matchCat = activeModuleFilter === "all" || cat === activeModuleFilter;
            var matchQuery = !q || (card.textContent || "").toLowerCase().indexOf(q) !== -1;
            card.style.display = (matchCat && matchQuery) ? "" : "none";
        });
    }
    document.querySelectorAll(".module-filter-pill").forEach(function (pill) {
        pill.addEventListener("click", function () {
            activeModuleFilter = pill.getAttribute("data-filter") || "all";
            document.querySelectorAll(".module-filter-pill").forEach(function (p) { p.classList.toggle("active", p === pill); });
            applyModuleFilters();
        });
    });
    if (moduleSearchInput) {
        moduleSearchInput.addEventListener("input", applyModuleFilters);
    }
    syncVisibleModulePills();

    window.renderProfileTabDynamically = function (profile, studentName, incharge, portalLabel) {
        if (studentName && studentName.toLowerCase() !== "student") {
            portalData.student_name = studentName;
            document.querySelectorAll(".student-name, #welcome-student-name, #profile-hero-name, #sidebar-student-name").forEach(function (el) {
                el.textContent = studentName;
            });
        }
        if (incharge) {
            portalData.incharge = incharge;
            ["header-incharge-name", "profile-incharge-name", "dispute-incharge-name"].forEach(function (id) {
                var el = document.getElementById(id);
                if (el) el.textContent = incharge;
            });
        }
        if (portalLabel) {
            portalData.portal_label = portalLabel;
            ["active-portal-pill", "active-portal-pill-mobile", "profile-portal-label", "password-portal-label"].forEach(function (id) {
                var el = document.getElementById(id);
                if (el) el.textContent = portalLabel;
            });
        }
        if (profile) {
            var avatarEl = document.getElementById("profile-avatar-container");
            if (avatarEl) {
                if (profile.photo_url) {
                    avatarEl.innerHTML = '<img src="' + profile.photo_url + '" alt="' + escapeHtml(studentName || "Student") + '" class="profile-photo-img">';
                } else {
                    avatarEl.innerHTML = '<span id="profile-avatar-initials">' + escapeHtml(getInitials(studentName || portalData.student_name)) + '</span>';
                }
            }
            var gridEl = document.getElementById("profile-grid-container");
            if (gridEl && Array.isArray(profile.details) && profile.details.length > 0) {
                gridEl.innerHTML = profile.details.map(function (pair) {
                    return '<div class="profile-item"><div class="profile-label">' + escapeHtml(pair[0]) + '</div>' +
                        '<div class="profile-val">' + escapeHtml(pair[1]) + '</div></div>';
                }).join("");
            }
        }
    };

    function renderNoticesDynamically(notices) {
        var card = document.getElementById("notices-card");
        var list = document.getElementById("notices-list-container");
        if (!card || !list) return;
        if (!Array.isArray(notices) || notices.length === 0) {
            card.style.display = "none";
            return;
        }
        card.style.display = "block";
        list.innerHTML = notices.map(function (n) {
            return '<div class="notice-row"><span class="notice-title">' + escapeHtml(n.title) + '</span>' +
                '<span class="notice-meta mono-text">' + escapeHtml(n.date || n.meta || "") + '</span></div>';
        }).join("");
    }

    // 12. Full-Record Live Sync Controller
    window.triggerRealtimeAttendanceSync = function (isManual, mode) {
        var syncMode = mode || ((isManual || portalData.force_full_sync) ? "full" : "full");
        var syncPill = document.getElementById("sync-status-pill");
        if (syncPill) {
            syncPill.className = "sync-pill is-syncing";
            syncPill.disabled = true;
            var txt = syncPill.querySelector(".sync-pill-text");
            if (txt) txt.textContent = "Syncing all records...";
        }

        fetch("/api/background-sync", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ mode: syncMode })
        })
            .then(function (r) { return r.json(); })
            .then(function (res) {
                if (!res.ok) {
                    if (syncPill) {
                        syncPill.className = "sync-pill sync-offline";
                        syncPill.disabled = false;
                        var tErr = syncPill.querySelector(".sync-pill-text");
                        if (tErr) tErr.textContent = "Offline snapshot · Retry";
                    }
                    if (isManual) showSyncToast("Could not reach portal: " + (res.message || "Offline"));
                    return;
                }

                portalData.force_full_sync = false;
                if (syncPill) {
                    syncPill.className = "sync-pill sync-live";
                    syncPill.disabled = false;
                    var tOk = syncPill.querySelector(".sync-pill-text");
                    if (tOk) tOk.innerHTML = 'Synced · <span id="sync-time-badge">' + escapeHtml(res.last_synced || "Just now") + '</span>';
                }
                var mobileSyncTime = document.getElementById("sync-time-badge-mobile");
                if (mobileSyncTime) mobileSyncTime.textContent = res.last_synced || "Just now";

                // KPI Strip
                var overallEl = document.getElementById("overall-pct-display");
                if (overallEl && res.overall_pct !== undefined) overallEl.textContent = res.overall_pct + "%";
                var statusPill = document.getElementById("overall-status-pill");
                if (statusPill && res.overall_pct !== undefined) {
                    statusPill.className = "stats-status-pill " + (res.overall_pct >= 75 ? "pct-safe" : "pct-danger");
                    statusPill.textContent = res.overall_pct >= 75 ? "Safe" : "Below 75%";
                }
                var presEl = document.getElementById("overall-present-num");
                var totalEl = document.getElementById("overall-classes-num");
                if (presEl && res.overall_present !== undefined) presEl.textContent = res.overall_present;
                if (totalEl && res.overall_classes !== undefined) totalEl.textContent = res.overall_classes;
                var cgpaEl = document.getElementById("kpi-cgpa");
                if (cgpaEl) cgpaEl.textContent = (res.cgpa !== null && res.cgpa !== undefined) ? res.cgpa : "—";

                if (Array.isArray(res.subjects)) {
                    subjectsList = res.subjects;
                    portalData.subjects = res.subjects;
                    var riskCount = res.subjects.filter(function (s) { return !s.is_exempt && s.total > 0 && s.pct < 75; }).length;
                    var riskEl = document.getElementById("kpi-at-risk");
                    if (riskEl) {
                        riskEl.textContent = String(riskCount);
                        riskEl.classList.toggle("text-danger", riskCount > 0);
                    }
                    renderSubjectsDynamically(res.subjects);
                    renderVacationTable();
                }

                // Today's attendance — STRICTLY show ONLY today's lectures (never prior dates)
                var dateBadge = document.getElementById("today-date-badge");
                if (dateBadge && res.today_date) dateBadge.textContent = res.today_date;
                var todayBanner = document.getElementById("today-live-banner");
                var todayBody = document.getElementById("today-live-attendance-body");
                if (todayBody) {
                    if (res.today_attendance && res.today_attendance.length > 0) {
                        if (todayBanner) todayBanner.classList.remove("is-compact");
                        todayBody.innerHTML = '<div class="today-list" id="today-list">' + res.today_attendance.map(function (item) {
                            var isPres = item.status === "PRESENT";
                            return '<div class="today-pill"><span class="today-subj-name">' + escapeHtml(item.subject) + '</span>' +
                                '<div class="today-status-wrap"><span class="' + (isPres ? "badge-present" : "badge-absent") + '">' + escapeHtml(item.status) + '</span>' +
                                (!isPres ? '<button type="button" class="btn-dispute-pill open-dispute-btn" data-subject="' + escapeHtml(item.subject) + '" data-date="' + escapeHtml(item.date) + '">Dispute</button>' : '') +
                                '</div></div>';
                        }).join("") + '</div>';
                    } else {
                        if (todayBanner) todayBanner.classList.add("is-compact");
                        var lastLine = res.latest_attendance_date
                            ? '<p class="today-last-recorded">Last recorded: <span class="mono-text">' + escapeHtml(res.latest_attendance_date) +
                              '</span> · <button type="button" id="btn-jump-latest-cal" class="btn-inline-link jump-cal-date-btn" data-date="' + escapeHtml(res.latest_attendance_date) + '">View →</button></p>'
                            : '';
                        todayBody.innerHTML = '<p id="today-empty-msg" class="muted-note">No lectures today.</p>' + lastLine;
                    }
                }

                // Calendar
                if (Array.isArray(res.calendar_records)) {
                    allRecords = res.calendar_records;
                    portalData.calendar_records = res.calendar_records;
                    renderCalendar();
                    if (selectedDateStr) showDayDetails(selectedDateStr);
                }

                // Profile, Results, Fees, Notices
                window.renderProfileTabDynamically(res.profile, res.student_name, res.incharge, res.portal_label);
                if (Array.isArray(res.results) && res.results.length > 0) {
                    portalData.results = res.results;
                    window.renderResultsTabDynamically(res.results);
                }
                if (Array.isArray(res.fees)) {
                    portalData.fees = res.fees;
                    portalData.fee_summary = res.fee_summary || {};
                    portalData.fee_links = res.fee_links || [];
                    window.renderFeesTabDynamically(res.fees, portalData.student_id, res.portal_label || portalData.portal_label, portalData.fee_summary, portalData.fee_links);
                }
                if (Array.isArray(res.dashboard_stats)) {
                    portalData.dashboard_stats = res.dashboard_stats;
                    renderDashboardStatsDynamically(res.dashboard_stats);
                }
                if (Array.isArray(res.notices)) {
                    portalData.notices = res.notices;
                    renderNoticesDynamically(res.notices);
                }
                portalData.assignments = res.assignments || portalData.assignments || [];
                portalData.timetable = res.timetable || portalData.timetable || [];
                portalData.internal_marks = res.internal_marks || portalData.internal_marks || [];
                portalData.portal_modules = res.portal_modules || portalData.portal_modules || [];
                renderAcademicsTabDynamically(portalData);
                generateDisputeText();

                if (isManual) showSyncToast("All student records refreshed (" + (res.last_synced || "now") + ")");
            })
            .catch(function () {
                if (syncPill) {
                    syncPill.className = "sync-pill sync-offline";
                    syncPill.disabled = false;
                    var tCatch = syncPill.querySelector(".sync-pill-text");
                    if (tCatch) tCatch.textContent = "Offline snapshot · Retry";
                }
            });
    };

    // Returning persistent-cookie sessions automatically refresh every detail on load.
    // Fresh POST / logins already pulled complete data right before redirect.
    if (portalData.force_full_sync) {
        setTimeout(function () { window.triggerRealtimeAttendanceSync(false, "full"); }, 200);
    }

    var lastTabSyncTime = Date.now();
    document.addEventListener("visibilitychange", function () {
        if (document.visibilityState === "visible" && Date.now() - lastTabSyncTime > 60000) {
            lastTabSyncTime = Date.now();
            window.triggerRealtimeAttendanceSync(false, "full");
        }
    });

    setInterval(function () {
        if (document.visibilityState === "visible") {
            window.triggerRealtimeAttendanceSync(false, "full");
        }
    }, 180000);
});
