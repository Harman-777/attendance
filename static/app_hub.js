/**
 * Krono Mobile App Hub, Reliable APK Update Handoff & Share Controller
 * Routes Android APK updates directly through the system browser to remain
 * 100% Google Play Protect clean (no REQUEST_INSTALL_PACKAGES needed).
 */

let deferredInstallPrompt = null;
let qrCodeGenerated = false;

const GITHUB_DIRECT_APK_URL = "https://github.com/Harman-777/attendance/raw/main/static/apk/Krono.apk";
const EXTERNAL_APK_DOWNLOAD_URL = GITHUB_DIRECT_APK_URL;
const GITHUB_BROWSER_INTENT_URL = "intent://github.com/Harman-777/attendance/raw/main/static/apk/Krono.apk#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;end";

function escapeHubHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

// Listen for PWA beforeinstallprompt (Chrome / Android / Edge WebAPK installer)
window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferredInstallPrompt = e;
    updatePwaInstallButtonState();
});

function isAppStandalone() {
    return (
        window.matchMedia("(display-mode: standalone)").matches ||
        window.navigator.standalone === true ||
        document.referrer.includes("android-app://")
    );
}

function isIosDevice() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
}

function isAndroidWebViewOrApk() {
    const ua = navigator.userAgent || "";
    return (
        window.AndroidApp !== undefined ||
        /UltraPortalApp/i.test(ua) ||
        /KronoApp/i.test(ua) ||
        (/Android/i.test(ua) && /; wv\)/i.test(ua))
    );
}

function updatePwaInstallButtonState() {
    const btn = document.getElementById("btn-pwa-install");
    const iosBox = document.getElementById("ios-install-guide");
    if (!btn) return;

    if (isAppStandalone()) {
        btn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg> Already Installed';
        btn.className = "btn-hub-action btn-hub-installed";
        btn.onclick = null;
        if (iosBox) iosBox.style.display = "none";
    } else if (deferredInstallPrompt) {
        btn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg> Install WebAPK';
        btn.className = "btn-hub-action btn-hub-primary";
        btn.onclick = triggerPwaInstall;
        if (iosBox) iosBox.style.display = "none";
    } else if (isIosDevice()) {
        btn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="20" x="5" y="2" rx="2" ry="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg> Add to Home Screen (iOS)';
        btn.className = "btn-hub-action btn-hub-primary";
        btn.onclick = function () {
            if (iosBox) iosBox.style.display = "block";
        };
        if (iosBox) iosBox.style.display = "block";
    } else {
        btn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg> Install WebAPK Shortcut';
        btn.className = "btn-hub-action btn-hub-primary";
        btn.onclick = triggerPwaInstall;
        if (iosBox) iosBox.style.display = "none";
    }
}

function openExternalBrowser(url) {
    const targetUrl = url || GITHUB_DIRECT_APK_URL;
    if (window.AndroidApp && typeof window.AndroidApp.openExternalBrowser === "function") {
        window.AndroidApp.openExternalBrowser(targetUrl);
        return;
    }
    if (/Android.*wv/i.test(navigator.userAgent || "") && targetUrl === GITHUB_DIRECT_APK_URL) {
        window.location.href = GITHUB_BROWSER_INTENT_URL;
        return;
    }
    window.open(targetUrl, "_blank", "noopener,noreferrer");
}
window.openExternalBrowser = openExternalBrowser;

function openDownloadsOrBrowser() {
    if (window.AndroidApp && typeof window.AndroidApp.openDownloadsFolder === "function") {
        window.AndroidApp.openDownloadsFolder();
        return;
    }
    openExternalBrowser(GITHUB_DIRECT_APK_URL);
}
window.openDownloadsOrBrowser = openDownloadsOrBrowser;

window.triggerInstallNow = function () {
    openDownloadsOrBrowser();
};

function showApkToast(msg) {
    let toast = document.getElementById("apk-update-toast");
    if (!toast) {
        toast = document.createElement("div");
        toast.id = "apk-update-toast";
        toast.className = "krono-toast";
        toast.setAttribute("role", "status");
        toast.setAttribute("aria-live", "polite");
        document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.style.opacity = "1";
    toast.style.display = "block";
    clearTimeout(window.__kronoHubToastTimer);
    window.__kronoHubToastTimer = setTimeout(function () {
        if (toast) {
            toast.style.opacity = "0";
            setTimeout(function () {
                if (toast && toast.style.opacity === "0") toast.style.display = "none";
            }, 240);
        }
    }, 4200);
}

function fallbackCopyText(text, onDone) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
        document.execCommand("copy");
        if (onDone) onDone();
    } catch (e) {
        prompt("Copy Krono APK download link:", text);
    }
    document.body.removeChild(ta);
}

function copyApkDownloadLink() {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(EXTERNAL_APK_DOWNLOAD_URL).then(function () {
            showApkToast("Direct APK link copied to clipboard.");
        }).catch(function () {
            fallbackCopyText(EXTERNAL_APK_DOWNLOAD_URL, function () {
                showApkToast("Direct APK link copied to clipboard.");
            });
        });
    } else {
        fallbackCopyText(EXTERNAL_APK_DOWNLOAD_URL, function () {
            showApkToast("Direct APK link copied to clipboard.");
        });
    }
}
window.copyApkDownloadLink = copyApkDownloadLink;

function renderUpdateHandoffModal() {
    const prevModal = document.getElementById("krono-update-modal");
    if (prevModal) prevModal.remove();
    const prevProgress = document.getElementById("krono-download-progress-modal");
    if (prevProgress) prevProgress.remove();

    const hasDownloadsBridge = Boolean(
        window.AndroidApp && typeof window.AndroidApp.openDownloadsFolder === "function"
    );

    const modal = document.createElement("div");
    modal.id = "krono-download-progress-modal";
    modal.className = "krono-update-overlay";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "krono-handoff-title");

    modal.innerHTML = `
        <div class="krono-update-dialog">
            <div class="krono-update-icon is-success" aria-hidden="true">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            </div>
            <span class="krono-update-badge">Browser Download Started</span>
            <h3 id="krono-handoff-title" class="krono-update-title">Finish updating in your browser</h3>
            <p class="krono-update-desc">
                Your browser is downloading the latest signed Krono APK. When it finishes, tap <b>Open</b> in your browser notification (or open your Downloads folder) to update.
            </p>
            <div class="krono-update-note">
                <b>Play Protect clean:</b> Downloading through your system browser lets Android install updates securely with zero elevated permissions.
            </div>
            <div class="krono-update-actions">
                <button type="button" class="btn-hub-action btn-hub-primary" onclick="openExternalBrowser(GITHUB_DIRECT_APK_URL)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
                    <span>Download in Browser Again</span>
                </button>
                ${hasDownloadsBridge ? `
                <button type="button" class="btn-hub-action btn-hub-secondary" onclick="openDownloadsOrBrowser()">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/></svg>
                    <span>Open Downloads Folder</span>
                </button>` : ""}
                <button type="button" class="btn-hub-action btn-hub-secondary" onclick="copyApkDownloadLink()">
                    <span>Copy Direct APK Link</span>
                </button>
            </div>
            <button type="button" class="krono-update-dismiss" onclick="document.getElementById('krono-download-progress-modal').remove()">
                Close
            </button>
        </div>
    `;
    modal.addEventListener("click", function (ev) {
        if (ev.target === modal) modal.remove();
    });
    document.body.appendChild(modal);
}

function triggerApkUpdate(e) {
    if (e && typeof e.preventDefault === "function") {
        e.preventDefault();
    }
    openExternalBrowser(GITHUB_DIRECT_APK_URL);
    renderUpdateHandoffModal();
    return false;
}
window.triggerApkUpdate = triggerApkUpdate;

// Backward compatibility callbacks for older WebView shells
window.onKronoDownloadProgress = function () {};
window.onKronoDownloadComplete = function () {
    renderUpdateHandoffModal();
};
window.onKronoDownloadError = function (msg) {
    showApkToast(msg || "Download interrupted. Tap Download in Browser to retry.");
    renderUpdateHandoffModal();
};

function triggerPwaInstall() {
    if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        deferredInstallPrompt.userChoice.then(function (choice) {
            if (choice.outcome === "accepted") {
                updatePwaInstallButtonState();
            }
            deferredInstallPrompt = null;
        });
    } else if (isIosDevice()) {
        const iosBox = document.getElementById("ios-install-guide");
        if (iosBox) iosBox.style.display = "block";
    } else {
        const confirmDownload = confirm("WebAPK prompt is preparing. Download the signed Android APK (Krono.apk) in your browser now?");
        if (confirmDownload) {
            triggerApkUpdate();
        }
    }
}

function openUltraAppModal() {
    const modal = document.getElementById("ultra-app-modal");
    if (!modal) return;
    modal.style.display = "flex";
    document.body.style.overflow = "hidden";
    updatePwaInstallButtonState();

    if (!qrCodeGenerated) {
        const qrContainer = document.getElementById("app-qr-code");
        if (qrContainer && typeof QRCode !== "undefined") {
            qrContainer.innerHTML = "";
            new QRCode(qrContainer, {
                text: window.location.origin,
                width: 156,
                height: 156,
                colorDark: "#131722",
                colorLight: "#ffffff",
                correctLevel: QRCode.CorrectLevel.M
            });
            qrCodeGenerated = true;
        }
    }
}

function closeUltraAppModal() {
    const modal = document.getElementById("ultra-app-modal");
    if (!modal) return;
    modal.style.display = "none";
    document.body.style.overflow = "";
}

document.addEventListener("click", function (e) {
    const modal = document.getElementById("ultra-app-modal");
    if (modal && e.target === modal) {
        closeUltraAppModal();
    }
});

document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
        closeUltraAppModal();
        const upd = document.getElementById("krono-update-modal");
        if (upd) upd.remove();
        const prog = document.getElementById("krono-download-progress-modal");
        if (prog) prog.remove();
    }
});

// Share Actions
function getSharePayload() {
    const origin = window.location.origin;
    const updatePageUrl = origin + "/update";
    const text = "Check your live college attendance, calculate safe skips, and track results & fees on Krono.\n\nDownload Android APK: " + GITHUB_DIRECT_APK_URL + "\nUpdate Center: " + updatePageUrl + "\nWeb Workspace: " + origin;
    return { origin: origin, updatePageUrl: updatePageUrl, apkUrl: GITHUB_DIRECT_APK_URL, text: text };
}

function shareOnWhatsApp() {
    const payload = getSharePayload();
    if (window.AndroidApp && typeof window.AndroidApp.shareWhatsApp === "function") {
        window.AndroidApp.shareWhatsApp(payload.text);
        return;
    }
    if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
        window.location.href = "whatsapp://send?text=" + encodeURIComponent(payload.text);
        setTimeout(function () {
            window.open("https://api.whatsapp.com/send?text=" + encodeURIComponent(payload.text), "_blank", "noopener,noreferrer");
        }, 800);
    } else {
        window.open("https://api.whatsapp.com/send?text=" + encodeURIComponent(payload.text), "_blank", "noopener,noreferrer");
    }
}

function shareNativeSheet() {
    const payload = getSharePayload();
    if (window.AndroidApp && typeof window.AndroidApp.shareApp === "function") {
        window.AndroidApp.shareApp(payload.text, payload.apkUrl);
        return;
    }
    if (navigator.share) {
        navigator.share({
            title: "Krono — Student Workspace",
            text: payload.text,
            url: payload.updatePageUrl
        }).catch(function () {});
    } else {
        copyPortalShareLink();
    }
}

function copyPortalShareLink() {
    const url = GITHUB_DIRECT_APK_URL;
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(showCopyFeedback).catch(function () {
            fallbackCopyText(url, showCopyFeedback);
        });
    } else {
        fallbackCopyText(url, showCopyFeedback);
    }
}

function showCopyFeedback() {
    const btn = document.getElementById("btn-copy-share-link");
    if (btn) {
        const originalHtml = btn.innerHTML;
        btn.innerHTML = "<svg width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'><polyline points='20 6 9 17 4 12'/></svg><span>Copied!</span>";
        btn.style.borderColor = "var(--status-present-text)";
        btn.style.color = "var(--status-present-text)";
        setTimeout(function () {
            btn.innerHTML = originalHtml;
            btn.style.borderColor = "";
            btn.style.color = "";
        }, 2000);
    }
    showApkToast("Direct APK link copied to clipboard.");
}

function compareSemVer(v1, v2) {
    const p1 = (v1 || "0").split(".").map(function (n) { return parseInt(n, 10) || 0; });
    const p2 = (v2 || "0").split(".").map(function (n) { return parseInt(n, 10) || 0; });
    const len = Math.max(p1.length, p2.length);
    for (let i = 0; i < len; i++) {
        const n1 = p1[i] || 0;
        const n2 = p2[i] || 0;
        if (n1 > n2) return 1;
        if (n1 < n2) return -1;
    }
    return 0;
}
window.compareSemVer = compareSemVer;

window.openKronoUpdateModal = function () {
    const data = window.__kronoLatestData || {
        latest_version: "3.6",
        version_code: 18,
        changelog: [
            "Professional Mobile Navigation: Full slide-out sidebar drawer with complete section names plus a clean 5-tab bottom bar",
            "Auto-Dismiss Update Notifications: Update banners and Android notifications clear automatically once updated"
        ]
    };
    let installedVer = "3.3";
    if (window.AndroidApp && typeof window.AndroidApp.getAppVersion === "function") {
        installedVer = window.AndroidApp.getAppVersion();
    }

    const existing = document.getElementById("krono-update-modal");
    if (existing) existing.remove();

    const changelogItems = Array.isArray(data.changelog) && data.changelog.length > 0
        ? data.changelog
        : ["Performance, mobile usability, and security improvements."];

    const modal = document.createElement("div");
    modal.id = "krono-update-modal";
    modal.className = "krono-update-overlay";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "krono-update-heading");

    modal.innerHTML = `
        <div class="krono-update-dialog">
            <div class="krono-update-icon" aria-hidden="true">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            </div>
            <span class="krono-update-badge">Update Available</span>
            <h3 id="krono-update-heading" class="krono-update-title">Krono v${escapeHubHtml(data.latest_version)}</h3>
            <div class="krono-update-version-row">
                <span>Installed: <span class="krono-ver-current">v${escapeHubHtml(installedVer)}</span></span>
                <span aria-hidden="true">→</span>
                <span>Latest: <span class="krono-ver-latest">v${escapeHubHtml(data.latest_version)}</span></span>
            </div>
            <div class="krono-changelog-box">
                <strong>What&apos;s new in v${escapeHubHtml(data.latest_version)}</strong>
                <ul>
                    ${changelogItems.map(function (item) {
                        return "<li>" + escapeHubHtml(item) + "</li>";
                    }).join("")}
                </ul>
            </div>
            <div class="krono-update-actions">
                <button type="button" class="btn-hub-action btn-hub-primary" onclick="return triggerApkUpdate(event)">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                    <span>Download Update in Browser</span>
                </button>
                <button type="button" class="btn-hub-action btn-hub-secondary" onclick="copyApkDownloadLink()">
                    <span>Copy Direct APK Link</span>
                </button>
            </div>
            <button type="button" class="krono-update-dismiss" onclick="sessionStorage.setItem('apk_update_dismissed_v${escapeHubHtml(data.latest_version)}', '1'); document.getElementById('krono-update-modal').remove();">
                Remind me later
            </button>
        </div>
    `;
    modal.addEventListener("click", function (ev) {
        if (ev.target === modal) modal.remove();
    });
    document.body.appendChild(modal);
};

// In-App APK Version & Auto-Update Checker
function checkApkUpdate() {
    if (!isAndroidWebViewOrApk()) {
        const stalePopup = document.getElementById("krono-update-modal") || document.getElementById("ultra-update-popup");
        if (stalePopup) stalePopup.remove();
        const staleBanner = document.getElementById("apk-update-banner");
        if (staleBanner) staleBanner.remove();
        return;
    }

    fetch("/api/app-version?t=" + Date.now(), { cache: "no-store" })
        .then(function (r) { return r.json(); })
        .then(function (data) {
            window.__kronoLatestData = data;

            let installedCode = 0;
            let installedVer = "2.0";
            if (window.AndroidApp) {
                if (typeof window.AndroidApp.getAppVersionCode === "function") {
                    installedCode = parseInt(window.AndroidApp.getAppVersionCode(), 10) || 0;
                }
                if (typeof window.AndroidApp.getAppVersion === "function") {
                    installedVer = window.AndroidApp.getAppVersion();
                }
            } else {
                const match = navigator.userAgent.match(/(?:UltraPortalApp|KronoApp)\/([\d\.]+)/);
                if (match) installedVer = match[1];
            }

            const latestCode = parseInt(data.version_code, 10) || 0;
            const isUpdateAvailable = (installedCode > 0 && latestCode > 0)
                ? (installedCode < latestCode)
                : (compareSemVer(installedVer, data.latest_version) < 0);

            const verBadge = document.getElementById("apk-version-badge");
            if (verBadge) {
                if (!isUpdateAvailable) {
                    verBadge.textContent = "v" + installedVer + " (Up to date)";
                    verBadge.style.color = "var(--status-present-text)";
                } else {
                    verBadge.textContent = "v" + installedVer + " → v" + data.latest_version;
                    verBadge.style.color = "var(--status-warn-text)";
                }
            }

            if (!isUpdateAvailable) {
                if (window.AndroidApp && typeof window.AndroidApp.clearUpdateNotification === "function") {
                    try { window.AndroidApp.clearUpdateNotification(); } catch (e) {}
                }
                ["apk-update-banner", "krono-update-modal", "krono-download-progress-modal"].forEach(function (id) {
                    const el = document.getElementById(id);
                    if (el) el.remove();
                });
                document.querySelectorAll(".app-badge").forEach(function (badge) {
                    badge.textContent = "v" + data.latest_version;
                    badge.style.background = "";
                    badge.style.color = "";
                    badge.style.borderColor = "";
                    badge.style.cursor = "";
                    badge.onclick = null;
                });
                return;
            }

            if (isUpdateAvailable) {
                document.querySelectorAll(".app-badge").forEach(function (badge) {
                    badge.textContent = "UPDATE v" + data.latest_version;
                    badge.style.background = "var(--accent-primary)";
                    badge.style.color = "#FFFFFF";
                    badge.style.cursor = "pointer";
                    badge.style.borderColor = "var(--accent-primary)";
                    badge.onclick = window.openKronoUpdateModal;
                });

                if (window.AndroidApp && typeof window.AndroidApp.showNativeNotification === "function") {
                    window.AndroidApp.showNativeNotification(
                        "Krono v" + data.latest_version + " Ready",
                        "Tap to open the update center and install the latest Krono APK."
                    );
                }

                if (!document.getElementById("apk-update-banner")) {
                    const banner = document.createElement("div");
                    banner.id = "apk-update-banner";
                    banner.className = "krono-update-banner";
                    banner.innerHTML = `
                        <div class="krono-update-banner-text">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent-primary)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                            <span><b>Krono v${escapeHubHtml(data.latest_version)}</b> is available</span>
                        </div>
                        <div class="krono-update-banner-actions">
                            <button type="button" class="krono-banner-btn" onclick="return triggerApkUpdate(event)">Update</button>
                            <button type="button" class="krono-banner-close" aria-label="Dismiss update banner" onclick="this.closest('#apk-update-banner').remove()">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                            </button>
                        </div>
                    `;
                    document.body.prepend(banner);
                }

                const dismissedKey = "apk_update_dismissed_v" + data.latest_version;
                if (!sessionStorage.getItem(dismissedKey) && !document.getElementById("krono-update-modal")) {
                    window.openKronoUpdateModal();
                }
            }
        })
        .catch(function () {});
}

document.addEventListener("DOMContentLoaded", function () {
    updatePwaInstallButtonState();
    checkApkUpdate();
});

window.openKronoAppModal = openUltraAppModal;
window.closeKronoAppModal = closeUltraAppModal;
