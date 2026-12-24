package in.agclms.ultraportal;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.Window;
import android.view.WindowManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import java.util.List;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import java.io.File;
import java.io.InputStream;
import java.io.FileOutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import android.content.BroadcastReceiver;
import android.content.IntentFilter;
import java.net.URLEncoder;
import android.app.DownloadManager;
import android.os.Environment;
import android.widget.Toast;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.view.View;
import android.widget.ImageView;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Button;
import android.view.animation.Animation;
import android.view.animation.AnimationUtils;
import android.os.Handler;
import android.os.Looper;

public class MainActivity extends Activity {
    private static final String PORTAL_URL = "https://attendance-liard-three.vercel.app";
    private static final String GITHUB_DIRECT_APK_URL = "https://github.com/Harman-777/attendance/raw/main/static/apk/Krono.apk";
    private static final int DARK_BG_COLOR = 0xFF0C0E13;
    private static final int LIGHT_BG_COLOR = 0xFFF8F7F4;
    private WebView webView;
    private View splashOverlay;
    private ImageView splashLogo;
    private ProgressBar splashProgress;
    private TextView splashStatus;
    private Button btnSplashRetry;
    private boolean isSplashDismissed = false;
    private long launchTimestamp = 0;

    private String getInstalledVersionName() {
        try {
            PackageInfo pInfo = getPackageManager().getPackageInfo(getPackageName(), 0);
            if (pInfo != null && pInfo.versionName != null && !pInfo.versionName.isEmpty()) {
                return pInfo.versionName;
            }
        } catch (Exception ignored) {}
        return "3.6";
    }

    private int getInstalledVersionCode() {
        try {
            PackageInfo pInfo = getPackageManager().getPackageInfo(getPackageName(), 0);
            if (pInfo != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    return (int) pInfo.getLongVersionCode();
                } else {
                    return pInfo.versionCode;
                }
            }
        } catch (Exception ignored) {}
        return 18;
    }

    private BroadcastReceiver downloadCompleteReceiver = new BroadcastReceiver() {

        @Override

        public void onReceive(Context context, Intent intent) {
            String action = intent != null ? intent.getAction() : null;
            if (DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(action)) {
                Toast.makeText(MainActivity.this, "Download complete. Open Downloads to install.", Toast.LENGTH_SHORT).show();
            }
        }
    };

    public class WebAppInterface {
        private final Activity activity;
        WebAppInterface(Activity activity) {
            this.activity = activity;
        }

        @JavascriptInterface
        public String getAppVersion() {
            return getInstalledVersionName();
        }

        @JavascriptInterface
        public int getAppVersionCode() {
            return getInstalledVersionCode();
        }

        @JavascriptInterface

        public void setSystemBarTheme(final String mode) {
            activity.runOnUiThread(new Runnable() {

                @Override

                public void run() {
                    try {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                            Window window = activity.getWindow();
                            boolean isLight = "light".equalsIgnoreCase(mode);
                            int bgColor = isLight ? LIGHT_BG_COLOR : DARK_BG_COLOR;
                            window.setStatusBarColor(bgColor);
                            window.setNavigationBarColor(bgColor);
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                                android.view.View decor = window.getDecorView();
                                int flags = decor.getSystemUiVisibility();
                                if (isLight) {
                                    flags |= android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                        flags |= android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                                    }
                                } else {
                                    flags &= ~android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                        flags &= ~android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                                    }
                                }
                                decor.setSystemUiVisibility(flags);
                            }
                            if (webView != null) {
                                webView.setBackgroundColor(bgColor);
                            }
                        }
                    } catch (Exception e) {
                        e.printStackTrace();
                    }
                }
            });
        }

        @JavascriptInterface

        public void showNativeNotification(final String title, final String body) {
            activity.runOnUiThread(new Runnable() {

                @Override

                public void run() {
                    try {
                        SharedPreferences prefs = activity.getSharedPreferences("ultra_prefs", Context.MODE_PRIVATE);
                        String notifiedKey = "notified_ver_" + title;
                        if (prefs.getBoolean(notifiedKey, false)) {
                            return;
                        }
                        NotificationManager notificationManager = (NotificationManager) activity.getSystemService(Context.NOTIFICATION_SERVICE);
                        if (notificationManager == null) return;
                        Intent intent = new Intent(activity, MainActivity.class);
                        intent.setAction(Intent.ACTION_VIEW);
                        intent.setData(Uri.parse(PORTAL_URL + "/update"));
                        intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                        PendingIntent pendingIntent = PendingIntent.getActivity(
                            activity,
                            0,
                            intent,
                            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
                        );
                        Notification.Builder builder;
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            builder = new Notification.Builder(activity, "krono_updates");
                        } else {
                            builder = new Notification.Builder(activity);
                        }
                        builder.setSmallIcon(R.mipmap.ic_launcher)
                               .setContentTitle(title)
                               .setContentText(body)
                               .setAutoCancel(true)
                               .setContentIntent(pendingIntent);
                        notificationManager.notify(1001, builder.build());
                        prefs.edit().putBoolean(notifiedKey, true).apply();
                    } catch (Exception e) {
                        e.printStackTrace();
                    }
                }
            });
        }

        @JavascriptInterface

        public void printPage() {
            activity.runOnUiThread(new Runnable() {

                @Override

                public void run() {
                    PrintManager printManager = (PrintManager) activity.getSystemService(Context.PRINT_SERVICE);
                    if (printManager != null && webView != null) {
                        PrintDocumentAdapter printAdapter = webView.createPrintDocumentAdapter("UltraPortal_Report");
                        printManager.print("UltraPortal_Report", printAdapter, new PrintAttributes.Builder().build());
                    }
                }
            });
        }

        @JavascriptInterface

        public void shareWhatsApp(final String message) {
            activity.runOnUiThread(new Runnable() {

                @Override

                public void run() {
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW);
                        intent.setData(Uri.parse("whatsapp://send?text=" + URLEncoder.encode(message, "UTF-8")));
                        intent.setPackage("com.whatsapp");
                        activity.startActivity(intent);
                    } catch (Exception e) {
                        try {
                            Intent sendIntent = new Intent(Intent.ACTION_SEND);
                            sendIntent.setType("text/plain");
                            sendIntent.putExtra(Intent.EXTRA_TEXT, message);
                            sendIntent.setPackage("com.whatsapp");
                            activity.startActivity(sendIntent);
                        } catch (Exception ex) {
                            try {
                                Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("https://api.whatsapp.com/send?text=" + URLEncoder.encode(message, "UTF-8")));
                                activity.startActivity(browserIntent);
                            } catch (Exception ignored) {}
                        }
                    }
                }
            });
        }

        @JavascriptInterface

        public void shareApp(final String text, final String downloadUrl) {
            activity.runOnUiThread(new Runnable() {

                @Override

                public void run() {
                    try {
                        Intent sendIntent = new Intent();
                        sendIntent.setAction(Intent.ACTION_SEND);
                        sendIntent.putExtra(Intent.EXTRA_TEXT, text);
                        sendIntent.putExtra(Intent.EXTRA_SUBJECT, "Krono — Student Workspace");
                        sendIntent.setType("text/plain");
                        Intent chooser = Intent.createChooser(sendIntent, "Share Krono via");
                        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        activity.startActivity(chooser);
                    } catch (Exception e) {
                        e.printStackTrace();
                    }
                }
            });
        }

        @JavascriptInterface
        public void downloadUpdate(final String url) {
            startDownload(url);
        }

        @JavascriptInterface
        public void openExternalBrowser(final String url) {
            activity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    openInSystemBrowser(url);
                }
            });
        }

        @JavascriptInterface
        public void clearUpdateNotificationInternal() {
        try {
            NotificationManager notificationManager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (notificationManager != null) {
                notificationManager.cancel(1001);
            }
        } catch (Exception ignored) {}
    }

    public void startDownload(final String url) {
        final boolean isApk = url == null || url.contains("/download/") || url.toLowerCase().endsWith(".apk");
        final String targetUrl = isApk ? GITHUB_DIRECT_APK_URL : url;
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (isApk) {
                    Toast.makeText(MainActivity.this, "Opening browser to download Krono update...", Toast.LENGTH_SHORT).show();
                } else {
                    Toast.makeText(MainActivity.this, "Opening download in browser...", Toast.LENGTH_SHORT).show();
                }
                openInSystemBrowser(targetUrl);
            }
        });
    }

    public void openDownloadsFolder() {
            activity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    MainActivity.this.openDownloadsFolder();
                }
            });
        }

        @JavascriptInterface
        public void installDownloadedUpdate() {
            activity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    installDownloadedApk();
                }
            });
        }

        @JavascriptInterface
        public void clearUpdateNotification() {
            activity.runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    clearUpdateNotificationInternal();
                }
            });
        }

        @JavascriptInterface
        public void reloadPortal() {
            activity.runOnUiThread(new Runnable() {

                @Override

                public void run() {
                    if (webView != null) {
                        webView.clearCache(true);
                        webView.reload();
                    }
                }
            });
        }
    }

    private void dismissSplash() {
        if (isSplashDismissed || splashOverlay == null) return;
        isSplashDismissed = true;
        long elapsed = System.currentTimeMillis() - launchTimestamp;
        long minDuration = 200;
        long delay = Math.max(0, minDuration - elapsed);
        new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {

            @Override

            public void run() {
                if (splashOverlay != null && splashOverlay.getVisibility() == View.VISIBLE) {
                    splashOverlay.animate()
                        .alpha(0f)
                        .setDuration(180)
                        .withEndAction(new Runnable() {

                            @Override

                            public void run() {
                                if (splashOverlay != null) {
                                    splashOverlay.setVisibility(View.GONE);
                                    if (splashLogo != null) {
                                        splashLogo.clearAnimation();
                                    }
                                }
                            }
                        })
                        .start();
                }
            }
        }, delay);
    }

    private void showSplashRetry(final String message) {
        if (isSplashDismissed) return;
        runOnUiThread(new Runnable() {

            @Override

            public void run() {
                if (splashProgress != null) splashProgress.setVisibility(View.GONE);
                if (splashStatus != null) splashStatus.setText(message);
                if (btnSplashRetry != null) btnSplashRetry.setVisibility(View.VISIBLE);
            }
        });
    }

    public void openInSystemBrowser(String url) {
        String targetUrl = url;
        if (targetUrl == null || targetUrl.trim().isEmpty()) {
            targetUrl = GITHUB_DIRECT_APK_URL;
        } else if (targetUrl.startsWith(PORTAL_URL) && (targetUrl.contains("/download/") || targetUrl.toLowerCase().endsWith(".apk"))) {
            targetUrl = GITHUB_DIRECT_APK_URL;
        }
        try {
            Uri uri = Uri.parse(targetUrl);
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

            PackageManager pm = getPackageManager();
            String ownPkg = getPackageName();
            String chosenPkg = null;
            String[] preferredBrowsers = new String[]{
                "com.android.chrome",
                "com.brave.browser",
                "com.sec.android.app.sbrowser",
                "org.mozilla.firefox",
                "com.microsoft.emmx",
                "com.opera.browser"
            };
            Intent probeIntent = new Intent(Intent.ACTION_VIEW, Uri.parse("https://example.com"));
            probeIntent.addCategory(Intent.CATEGORY_BROWSABLE);
            List<ResolveInfo> resolved = pm.queryIntentActivities(probeIntent, PackageManager.MATCH_DEFAULT_ONLY);
            if (resolved != null) {
                for (String pref : preferredBrowsers) {
                    for (ResolveInfo ri : resolved) {
                        if (ri.activityInfo != null && pref.equals(ri.activityInfo.packageName)) {
                            chosenPkg = pref;
                            break;
                        }
                    }
                    if (chosenPkg != null) break;
                }
                if (chosenPkg == null) {
                    for (ResolveInfo ri : resolved) {
                        if (ri.activityInfo != null && ri.activityInfo.packageName != null && !ownPkg.equals(ri.activityInfo.packageName)) {
                            chosenPkg = ri.activityInfo.packageName;
                            break;
                        }
                    }
                }
            }
            if (chosenPkg != null) {
                intent.setPackage(chosenPkg);
            }
            startActivity(intent);
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Intent.ACTION_VIEW, Uri.parse(targetUrl));
                fallback.addCategory(Intent.CATEGORY_BROWSABLE);
                Intent chooser = Intent.createChooser(fallback, "Open with browser");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(chooser);
            } catch (Exception ignored) {
                Toast.makeText(MainActivity.this, "Could not open browser for download.", Toast.LENGTH_SHORT).show();
            }
        }
    }

    public void clearUpdateNotificationInternal() {
        try {
            NotificationManager notificationManager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (notificationManager != null) {
                notificationManager.cancel(1001);
            }
        } catch (Exception ignored) {}
    }

    public void startDownload(final String url) {
        final boolean isApk = url == null || url.contains("/download/") || url.toLowerCase().endsWith(".apk");
        final String targetUrl = isApk ? GITHUB_DIRECT_APK_URL : url;
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (isApk) {
                    Toast.makeText(MainActivity.this, "Opening browser to download Krono update...", Toast.LENGTH_SHORT).show();
                } else {
                    Toast.makeText(MainActivity.this, "Opening download in browser...", Toast.LENGTH_SHORT).show();
                }
                openInSystemBrowser(targetUrl);
            }
        });
    }

    public void openDownloadsFolder() {
        try {
            Intent intent = new Intent(DownloadManager.ACTION_VIEW_DOWNLOADS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception e) {
            openInSystemBrowser(GITHUB_DIRECT_APK_URL);
        }
    }
    @SuppressLint("SetJavaScriptEnabled")

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        launchTimestamp = System.currentTimeMillis();
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                registerReceiver(downloadCompleteReceiver, new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE), 2);
            } else {
                registerReceiver(downloadCompleteReceiver, new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE));
            }
        } catch (Exception ignored) {}
        // Customize system status bar & navigation bar to match #090D16
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            Window window = getWindow();
            window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
            window.setStatusBarColor(DARK_BG_COLOR);
            window.setNavigationBarColor(DARK_BG_COLOR);
        }
        // Create high-importance NotificationChannel for Ultra Portal Updates (Android 8.0+)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                "krono_updates",
                "Krono Updates",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Notifications about new Krono updates and features");
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
        // On Android 13+ (API 33+), request POST_NOTIFICATIONS permission if not granted
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 101);
            }
        }
        setContentView(R.layout.activity_main);
        webView = findViewById(R.id.webView);
        webView.setBackgroundColor(DARK_BG_COLOR);
        splashOverlay = findViewById(R.id.splashOverlay);
        splashLogo = findViewById(R.id.splashLogo);
        splashProgress = findViewById(R.id.splashProgress);
        splashStatus = findViewById(R.id.splashStatus);
        btnSplashRetry = findViewById(R.id.btnSplashRetry);
        if (splashLogo != null) {
            Animation pulse = AnimationUtils.loadAnimation(this, R.anim.krono_pulse);
            splashLogo.startAnimation(pulse);
        }
        if (btnSplashRetry != null) {
            btnSplashRetry.setOnClickListener(new View.OnClickListener() {

                @Override

                public void onClick(View v) {
                    btnSplashRetry.setVisibility(View.GONE);
                    if (splashProgress != null) splashProgress.setVisibility(View.VISIBLE);
                    if (splashStatus != null) splashStatus.setText("Connecting to Krono…");
                    if (webView != null) webView.reload();
                }
            });
        }
        // Subtitle dynamic pulse
        new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {

            @Override

            public void run() {
                if (!isSplashDismissed && splashStatus != null) {
                    splashStatus.setText("Syncing student workspace…");
                }
            }
        }, 3000);
        // Fallback retry button if network takes > 10 seconds
        new Handler(Looper.getMainLooper()).postDelayed(new Runnable() {

            @Override

            public void run() {
                if (!isSplashDismissed) {
                    showSplashRetry("Slow connection. Tap below to retry or wait.");
                }
            }
        }, 10000);
        // Configure WebView Settings
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportMultipleWindows(false);
        settings.setTextZoom(100);
        settings.setUserAgentString(settings.getUserAgentString() + " KronoApp/" + getInstalledVersionName());
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        // Enable Cookies
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            cookieManager.setAcceptThirdPartyCookies(webView, true);
        }
        // Bridge native Android Print & Share capabilities
        webView.addJavascriptInterface(new WebAppInterface(this), "AndroidApp");
        // Clear stale update notifications and cache immediately after app version upgrade
        try {
            SharedPreferences prefs = getSharedPreferences("ultra_prefs", Context.MODE_PRIVATE);
            int lastCode = prefs.getInt("last_installed_version_code", 0);
            int currentCode = getInstalledVersionCode();
            if (currentCode > lastCode) {
                clearUpdateNotificationInternal();
                SharedPreferences.Editor editor = prefs.edit();
                for (String key : prefs.getAll().keySet()) {
                    if (key != null && (key.startsWith("notified_") || key.startsWith("notified_ver_"))) {
                        editor.remove(key);
                    }
                }
                editor.putInt("last_installed_version_code", currentCode);
                editor.apply();
                webView.clearCache(true);
            }
        } catch (Exception ignored) {}
        // Custom WebViewClient with native intent interception
        webView.setWebViewClient(new WebViewClient() {

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (request != null && request.getUrl() != null) {
                    String url = request.getUrl().toString();
                    if (url.startsWith("whatsapp:") || url.startsWith("intent:") || url.startsWith("mailto:") || url.startsWith("tel:")) {
                        try {
                            Intent intent = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                            if (intent != null) {
                                view.getContext().startActivity(intent);
                                return true;
                            }
                        } catch (Exception ignored) {}
                    }
                    if (url.contains("api.whatsapp.com") || url.contains("wa.me")) {
                        try {
                            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                            intent.setPackage("com.whatsapp");
                            view.getContext().startActivity(intent);
                            return true;
                        } catch (Exception e) {
                            try {
                                Intent genericIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                                view.getContext().startActivity(genericIntent);
                                return true;
                            } catch (Exception ignored) {}
                        }
                    }
                    // External links (e.g. github.com) must open in external system browser
                    Uri parsedUri = request.getUrl();
                    String host = parsedUri != null ? parsedUri.getHost() : null;
                    if (host != null && !host.contains("vercel.app") && !host.contains("attendance")) {
                        openInSystemBrowser(url);
                        return true;
                    }
                    if (url.contains("/download/") || url.endsWith(".apk")) {
                        openInSystemBrowser(GITHUB_DIRECT_APK_URL);
                        return true;
                    }
                }
                return false;
            }

            @Override

            public void onPageCommitVisible(WebView view, String url) {
                super.onPageCommitVisible(view, url);
                dismissSplash();
            }

            @Override

            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                CookieManager.getInstance().flush();
                dismissSplash();
            }

            @Override

            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                super.onReceivedError(view, errorCode, description, failingUrl);
                showSplashRetry("Could not connect to Krono. Check internet connection.");
            }
        });
        // Set native DownloadListener to handle all file downloads via system download manager
        webView.setDownloadListener(new DownloadListener() {

            @Override

            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
                startDownload(url);
            }
        });
        webView.setWebChromeClient(new WebChromeClient());
        // Restore state or load portal
        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(PORTAL_URL);
            handleIncomingIntent(getIntent());
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        try {
            unregisterReceiver(downloadCompleteReceiver);
        } catch (Exception ignored) {}
    }

    public void installDownloadedApk() {
        openDownloadsFolder();
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();

        // Notification Click: User tapped "Download complete" in Android notification shade
        if (DownloadManager.ACTION_NOTIFICATION_CLICKED.equals(action)) {
            openDownloadsFolder();
            return;
        }

        if ("krono_update".equals(intent.getStringExtra("action"))) {
            openInSystemBrowser(GITHUB_DIRECT_APK_URL);
            return;
        }

        Uri launchUri = intent.getData();
        if (launchUri != null && launchUri.getPath() != null) {
            String path = launchUri.getPath();
            if (path.contains("/download/") || path.endsWith(".apk")) {
                openInSystemBrowser(GITHUB_DIRECT_APK_URL);
            } else if (path.startsWith("/update") && webView != null) {
                webView.loadUrl(PORTAL_URL + "/update");
            }
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    @Override
    protected void onResume() {
        super.onResume();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }
    // Hardware Back Button Navigation

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && webView.canGoBack()) {
            webView.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        webView.saveState(outState);
    }
}
