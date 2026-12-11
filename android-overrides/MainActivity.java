package edu.primestudy.class10.v2;

import android.Manifest;
import android.app.DownloadManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.provider.MediaStore;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import android.content.res.AssetManager;
import android.os.SystemClock;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
  private static final int REQ_APP_PERMISSIONS = 4001;
  private static final String PREFS_NAME = "prime_study_native_prefs";
  private static final String KEY_HAS_PROMPTED_OS_BEFORE = "has_prompted_os_permissions_v2";
  private static final String KEY_HAS_PROMPTED_BATTERY_OPT = "has_prompted_battery_opt_v1";
  private static final String KEY_OTA_ACTIVE_VERSION = "ota_active_bundle_version_v1";
  private static final String KEY_OTA_ACTIVE_SHA256 = "ota_active_bundle_sha256_v1";
  private static final String KEY_OTA_PENDING_VERSION = "ota_pending_verify_version_v1";
  private static final String KEY_OTA_FAILED_VERSIONS = "ota_failed_versions_v1";
  private static final String CAP_WEBVIEW_PREFS_NAME = "CapWebViewSettings";
  private static final String CAP_SERVER_PATH = "serverBasePath";
  private static final String DEFAULT_BATCH_API_URL =
    "https://hpcjpczhqjsmygjuexzq.supabase.co/functions/v1/batch-api";
  private static final String NOTIF_CHANNEL_ID = "prime_study_alerts";
  private static final String NOTIF_CHANNEL_NAME = "Prime Study Alerts";
  private static final AtomicInteger NOTIF_ID_SEQ = new AtomicInteger(100);
  private static final ExecutorService OTA_EXECUTOR = Executors.newSingleThreadExecutor();

  private View customView;
  private WebChromeClient.CustomViewCallback customViewCallback;
  private boolean isImmersiveFullscreen = false;
  private boolean promptedThisLaunch = false;
  private volatile boolean otaSyncInFlight = false;
  private volatile boolean uiBootConfirmed = false;
  private long launchElapsedMs = 0L;
  private final Handler otaWatchdogHandler = new Handler(Looper.getMainLooper());
  private final Runnable otaBootWatchdogRunnable = () -> {
    if (!uiBootConfirmed) {
      rollbackOtaBundleToBuiltIn();
    }
  };

  private FrameLayout securePortalOverlay;
  private WebView securePortalWebView;
  private FrameLayout securePortalLoadingPanel;
  private FrameLayout securePortalErrorPanel;
  private FrameLayout securePortalSubmitDialog;
  private Button securePortalHeaderSubmitBtn;
  private Button securePortalHeaderBackBtn;
  private String securePortalTargetUrl = "";
  private String securePortalOriginHost = "";
  private String securePortalTestId = "";
  private long securePortalStartedElapsedMs = 0L;
  private boolean securePortalLoadFailed = false;
  private boolean securePortalPageReady = false;
  private final Handler securePortalHandler = new Handler(Looper.getMainLooper());
  private final Runnable securePortalTimeoutRunnable = () -> {
    if (securePortalOverlay != null && !securePortalPageReady && !securePortalLoadFailed) {
      showSecurePortalErrorState();
    }
  };

  public class AndroidBridge {
    @JavascriptInterface
    public void setFullscreen(final boolean fullscreen) {
      runOnUiThread(() -> applyImmersiveFullscreen(fullscreen));
    }

    @JavascriptInterface
    public void exitApp() {
      runOnUiThread(() -> finish());
    }

    @JavascriptInterface
    public void downloadApk(final String rawUrl, final String rawFileName) {
      runOnUiThread(() -> startNativeDownload(rawUrl, rawFileName, null, "application/vnd.android.package-archive", false));
    }

    @JavascriptInterface
    public void downloadFileToDevice(final String rawUrl, final String rawFileName, final String mimeType) {
      runOnUiThread(() -> startNativeDownload(rawUrl, rawFileName, null, mimeType, true));
    }

    @JavascriptInterface
    public boolean saveFileToDownloads(final String base64Data, final String rawFileName, final String mimeType) {
      return saveBase64ToDeviceDownloads(base64Data, rawFileName, mimeType);
    }

    @JavascriptInterface
    public boolean openFileWithDefaultViewer(final String base64Data, final String rawFileName, final String mimeType) {
      return openBase64WithDefaultViewer(base64Data, rawFileName, mimeType);
    }

    @JavascriptInterface
    public void openUrlWithDefaultViewer(final String rawUrl, final String rawFileName, final String mimeType) {
      downloadAndOpenUrlWithDefaultViewer(rawUrl, rawFileName, mimeType);
    }

    @JavascriptInterface
    public void openInBrowser(final String rawUrl) {
      runOnUiThread(() -> openExternalUrl(rawUrl));
    }

    @JavascriptInterface
    public void requestAppPermissions() {
      runOnUiThread(() -> requestAllMissingPermissions(true));
    }

    @JavascriptInterface
    public String getPermissionStatus() {
      return buildPermissionStatusJson();
    }

    @JavascriptInterface
    public void showNotification(
      final String title,
      final String body,
      final String targetScreen,
      final String targetId
    ) {
      runOnUiThread(() -> postSystemNotification(title, body, targetScreen, targetId));
    }

    @JavascriptInterface
    public void setActiveUserId(final String userId) {
      SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
      prefs.edit().putString(NotificationSyncJobService.KEY_ACTIVE_USER_ID, userId != null ? userId.trim() : "").apply();
      if (userId != null && !userId.trim().isEmpty()) {
        NotificationSyncJobService.syncNowInBackground(MainActivity.this);
      }
    }

    @JavascriptInterface
    public void markNotificationSeen(final String notifId) {
      NotificationSyncJobService.markNotificationIdSeen(MainActivity.this, notifId);
    }

    @JavascriptInterface
    public void setNotificationPollConfig(final String batchApiUrl, final String supabaseApiKey) {
      SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
      SharedPreferences.Editor editor = prefs.edit();
      if (batchApiUrl != null && !batchApiUrl.trim().isEmpty()) {
        editor.putString(NotificationSyncJobService.KEY_BATCH_API_URL, batchApiUrl.trim());
      }
      if (supabaseApiKey != null && !supabaseApiKey.trim().isEmpty()) {
        editor.putString(NotificationSyncJobService.KEY_SUPABASE_API_KEY, supabaseApiKey.trim());
      }
      editor.apply();
    }

    @JavascriptInterface
    public boolean isBatteryOptimizationIgnored() {
      return isIgnoringBatteryOptimizationsCompat();
    }

    @JavascriptInterface
    public void requestBatteryOptimizationExemption() {
      runOnUiThread(() -> requestIgnoreBatteryOptimizationCompat(true));
    }

    @JavascriptInterface
    public void confirmUiBooted() {
      uiBootConfirmed = true;
      otaWatchdogHandler.removeCallbacks(otaBootWatchdogRunnable);
      SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
      prefs.edit().remove(KEY_OTA_PENDING_VERSION).apply();
    }

    @JavascriptInterface
    public void checkLiveUiUpdate() {
      syncLiveUiBundleInBackground(true);
    }

    @JavascriptInterface
    public String getActiveUiBundleVersion() {
      SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
      return prefs.getString(KEY_OTA_ACTIVE_VERSION, "");
    }

    @JavascriptInterface
    public void applyDownloadedUiUpdateNow() {
      runOnUiThread(() -> {
        File activeDir = new File(getFilesDir(), "ota_active");
        File indexHtml = new File(activeDir, "index.html");
        if (indexHtml.exists() && getBridge() != null) {
          armOtaBootWatchdog();
          getBridge().setServerBasePath(activeDir.getAbsolutePath());
        }
      });
    }

    @JavascriptInterface
    public boolean hasNativeTestPortal() {
      return true;
    }

    @JavascriptInterface
    public void openSecureTestPortal(
      final String targetUrl,
      final String testTitle,
      final String testSubject,
      final String testId
    ) {
      runOnUiThread(() -> launchSecureTestPortal(targetUrl, testTitle, testSubject, testId));
    }

    @JavascriptInterface
    public void closeSecureTestPortal() {
      runOnUiThread(() -> closeSecureTestPortalInternal(false));
    }
  }

  private boolean isSafeHttpUrl(String rawUrl) {
    if (rawUrl == null) return false;
    String trimmed = rawUrl.trim();
    if (trimmed.isEmpty()) return false;
    try {
      Uri uri = Uri.parse(trimmed);
      String scheme = uri.getScheme();
      return "https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme);
    } catch (Exception e) {
      return false;
    }
  }

  private String sanitizeDownloadFileName(String rawName, String fallbackName) {
    String clean = (rawName != null ? rawName.trim() : "");
    clean = clean.replaceAll("[^a-zA-Z0-9._-]", "_");
    while (clean.startsWith(".")) {
      clean = clean.substring(1);
    }
    if (clean.isEmpty()) {
      return fallbackName;
    }
    return clean.length() > 120 ? clean.substring(0, 120) : clean;
  }

  private void createNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null) {
        NotificationChannel existing = nm.getNotificationChannel(NOTIF_CHANNEL_ID);
        if (existing == null) {
          NotificationChannel channel = new NotificationChannel(
            NOTIF_CHANNEL_ID,
            NOTIF_CHANNEL_NAME,
            NotificationManager.IMPORTANCE_HIGH
          );
          channel.setDescription("Live classes, test schedules, broadcasts, and study updates from Prime Study.");
          channel.enableLights(true);
          channel.enableVibration(true);
          channel.setShowBadge(true);
          channel.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
          nm.createNotificationChannel(channel);
        }
      }
    }
  }

  private boolean isIgnoringBatteryOptimizationsCompat() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
      return true;
    }
    try {
      android.os.PowerManager pm = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
      return pm == null || pm.isIgnoringBatteryOptimizations(getPackageName());
    } catch (Exception e) {
      return true;
    }
  }

  private void requestIgnoreBatteryOptimizationCompat(boolean forcePrompt) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || isIgnoringBatteryOptimizationsCompat()) {
      return;
    }
    SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
    if (!forcePrompt && prefs.getBoolean(KEY_HAS_PROMPTED_BATTERY_OPT, false)) {
      return;
    }
    prefs.edit().putBoolean(KEY_HAS_PROMPTED_BATTERY_OPT, true).apply();
    try {
      Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
      intent.setData(Uri.parse("package:" + getPackageName()));
      startActivity(intent);
    } catch (Exception e) {
      try {
        Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
        startActivity(fallback);
      } catch (Exception ignored) {
        // ignore unsupported OEM settings activity
      }
    }
  }

  private boolean hasStoragePermission() {
    if (Build.VERSION.SDK_INT >= 33) {
      boolean imagesGranted =
        ContextCompat.checkSelfPermission(this, "android.permission.READ_MEDIA_IMAGES")
          == PackageManager.PERMISSION_GRANTED;
      boolean videoGranted =
        ContextCompat.checkSelfPermission(this, "android.permission.READ_MEDIA_VIDEO")
          == PackageManager.PERMISSION_GRANTED;
      boolean audioGranted =
        ContextCompat.checkSelfPermission(this, "android.permission.READ_MEDIA_AUDIO")
          == PackageManager.PERMISSION_GRANTED;
      return imagesGranted && videoGranted && audioGranted;
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      boolean readGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.READ_EXTERNAL_STORAGE)
        == PackageManager.PERMISSION_GRANTED;
      if (Build.VERSION.SDK_INT <= 29) {
        boolean writeGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE)
          == PackageManager.PERMISSION_GRANTED;
        return readGranted && writeGranted;
      }
      return readGranted;
    }
    return true;
  }

  private boolean hasNotificationPermission() {
    if (Build.VERSION.SDK_INT >= 33) {
      return ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
        == PackageManager.PERMISSION_GRANTED;
    }
    return true;
  }

  private String buildPermissionStatusJson() {
    try {
      JSONObject obj = new JSONObject();
      obj.put("storage", hasStoragePermission() ? "granted" : "denied");
      obj.put("notifications", hasNotificationPermission() ? "granted" : "denied");
      return obj.toString();
    } catch (Exception e) {
      return "{\"storage\":\"granted\",\"notifications\":\"granted\"}";
    }
  }

  private void notifyWebPermissionStatus() {
    if (getBridge() != null && getBridge().getWebView() != null) {
      final String json = buildPermissionStatusJson();
      getBridge().getWebView().evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('prime-study-android-permissions', { detail: " + json + " }));",
        null
      );
    }
  }

  private void openAppPermissionSettings() {
    try {
      Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
      intent.setData(Uri.fromParts("package", getPackageName(), null));
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      startActivity(intent);
      Toast.makeText(
        this,
        "Please enable Notifications and Storage permissions for Prime Study.",
        Toast.LENGTH_LONG
      ).show();
    } catch (Exception ignored) {
      // ignore fallback failure
    }
  }

  private void requestAllMissingPermissions(boolean forcePrompt) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
      notifyWebPermissionStatus();
      return;
    }

    if (!forcePrompt && promptedThisLaunch) {
      return;
    }

    List<String> needed = new ArrayList<>();
    if (Build.VERSION.SDK_INT >= 33) {
      if (!hasNotificationPermission()) {
        needed.add(Manifest.permission.POST_NOTIFICATIONS);
      }
      if (
        ContextCompat.checkSelfPermission(this, "android.permission.READ_MEDIA_IMAGES")
          != PackageManager.PERMISSION_GRANTED
      ) {
        needed.add("android.permission.READ_MEDIA_IMAGES");
      }
      if (
        ContextCompat.checkSelfPermission(this, "android.permission.READ_MEDIA_VIDEO")
          != PackageManager.PERMISSION_GRANTED
      ) {
        needed.add("android.permission.READ_MEDIA_VIDEO");
      }
      if (
        ContextCompat.checkSelfPermission(this, "android.permission.READ_MEDIA_AUDIO")
          != PackageManager.PERMISSION_GRANTED
      ) {
        needed.add("android.permission.READ_MEDIA_AUDIO");
      }
    }
    if (Build.VERSION.SDK_INT <= 32) {
      if (
        ContextCompat.checkSelfPermission(this, Manifest.permission.READ_EXTERNAL_STORAGE)
          != PackageManager.PERMISSION_GRANTED
      ) {
        needed.add(Manifest.permission.READ_EXTERNAL_STORAGE);
      }
    }
    if (Build.VERSION.SDK_INT <= 29) {
      if (
        ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE)
          != PackageManager.PERMISSION_GRANTED
      ) {
        needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
      }
    }

    promptedThisLaunch = true;

    if (!needed.isEmpty()) {
      SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
      boolean askedBefore = prefs.getBoolean(KEY_HAS_PROMPTED_OS_BEFORE, false);
      boolean canShowSystemDialog = false;
      for (String perm : needed) {
        if (!askedBefore || ActivityCompat.shouldShowRequestPermissionRationale(this, perm)) {
          canShowSystemDialog = true;
          break;
        }
      }

      if (forcePrompt && askedBefore && !canShowSystemDialog) {
        openAppPermissionSettings();
        notifyWebPermissionStatus();
        return;
      }

      prefs.edit().putBoolean(KEY_HAS_PROMPTED_OS_BEFORE, true).apply();
      ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), REQ_APP_PERMISSIONS);
    } else {
      notifyWebPermissionStatus();
    }
  }

  private void postSystemNotification(String title, String body, String targetScreen, String targetId) {
    if (Build.VERSION.SDK_INT >= 33 && !hasNotificationPermission()) {
      return;
    }
    createNotificationChannel();

    String safeTitle = (title != null && !title.trim().isEmpty()) ? title.trim() : "Prime Study";
    String safeBody = (body != null) ? body.trim() : "";

    Intent launchIntent = new Intent(this, MainActivity.class);
    launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    if (targetScreen != null && !targetScreen.trim().isEmpty()) {
      launchIntent.putExtra("targetScreen", targetScreen.trim());
    }
    if (targetId != null && !targetId.trim().isEmpty()) {
      launchIntent.putExtra("targetId", targetId.trim());
    }

    int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
    }
    int notifId = NOTIF_ID_SEQ.incrementAndGet();
    PendingIntent contentIntent = PendingIntent.getActivity(this, notifId, launchIntent, pendingFlags);

    int smallIcon = getApplicationInfo().icon != 0 ? getApplicationInfo().icon : android.R.drawable.ic_dialog_info;

    NotificationCompat.Builder builder = new NotificationCompat.Builder(this, NOTIF_CHANNEL_ID)
      .setSmallIcon(smallIcon)
      .setContentTitle(safeTitle)
      .setContentText(safeBody)
      .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setDefaults(NotificationCompat.DEFAULT_ALL)
      .setAutoCancel(true)
      .setContentIntent(contentIntent);

    NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
    if (nm != null) {
      nm.notify(notifId, builder.build());
    }
  }

  private void dispatchIntentNavigation(Intent intent) {
    if (intent == null) return;
    String targetScreen = intent.getStringExtra("targetScreen");
    String targetId = intent.getStringExtra("targetId");
    if ((targetScreen == null || targetScreen.isEmpty()) && (targetId == null || targetId.isEmpty())) {
      return;
    }
    if (getBridge() != null && getBridge().getWebView() != null) {
      try {
        JSONObject payload = new JSONObject();
        payload.put("targetScreen", targetScreen != null ? targetScreen : "home");
        payload.put("targetId", targetId != null ? targetId : "");
        final String js =
          "window.dispatchEvent(new CustomEvent('prime-study-notification-open', { detail: " +
          payload.toString() +
          " }));";
        getBridge().getWebView().postDelayed(() -> {
          if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().evaluateJavascript(js, null);
          }
        }, 450);
      } catch (Exception ignored) {
        // ignore JSON error
      }
    }
  }

  private boolean saveBase64ToDeviceDownloads(String base64Data, String rawFileName, String mimeType) {
    if (base64Data == null || base64Data.trim().isEmpty()) {
      return false;
    }
    String safeName = sanitizeDownloadFileName(rawFileName, "PrimeStudy_Material.pdf");
    String resolvedMime = (mimeType != null && !mimeType.trim().isEmpty()) ? mimeType.trim() : "application/octet-stream";

    try {
      String pureBase64 = base64Data.trim();
      int commaIdx = pureBase64.indexOf(',');
      if (commaIdx >= 0) {
        pureBase64 = pureBase64.substring(commaIdx + 1);
      }
      byte[] bytes = Base64.decode(pureBase64, Base64.DEFAULT);
      if (bytes == null || bytes.length == 0) {
        return false;
      }

      boolean savedViaMediaStore = false;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        try {
          ContentValues values = new ContentValues();
          values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
          values.put(MediaStore.MediaColumns.MIME_TYPE, resolvedMime);
          values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/PrimeStudy");

          ContentResolver resolver = getContentResolver();
          Uri itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
          if (itemUri != null) {
            try (OutputStream out = resolver.openOutputStream(itemUri)) {
              if (out != null) {
                out.write(bytes);
                out.flush();
                savedViaMediaStore = true;
              }
            }
          }
        } catch (Exception ignored) {
          savedViaMediaStore = false;
        }
      }

      if (!savedViaMediaStore) {
        File downloadsRoot = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        File primeDir = new File(downloadsRoot, "PrimeStudy");
        if (!primeDir.exists() && !primeDir.mkdirs()) {
          primeDir = downloadsRoot;
        }
        File targetFile = new File(primeDir, safeName);
        String canonicalDir = primeDir.getCanonicalPath();
        String canonicalFile = targetFile.getCanonicalPath();
        if (!canonicalFile.startsWith(canonicalDir + File.separator)) {
          return false;
        }
        try (FileOutputStream fos = new FileOutputStream(targetFile)) {
          fos.write(bytes);
          fos.flush();
        }
        MediaScannerConnection.scanFile(
          this,
          new String[] { targetFile.getAbsolutePath() },
          new String[] { resolvedMime },
          null
        );
      }

      final String displaySavedName = safeName;
      runOnUiThread(() ->
        Toast.makeText(MainActivity.this, "Saved to Downloads/PrimeStudy/" + displaySavedName, Toast.LENGTH_LONG).show()
      );
      return true;
    } catch (Exception e) {
      return false;
    }
  }

  private String resolveViewerMimeType(String rawName, String mimeType) {
    String cleanedMime = (mimeType != null) ? mimeType.trim() : "";
    int semiIdx = cleanedMime.indexOf(';');
    if (semiIdx >= 0) {
      cleanedMime = cleanedMime.substring(0, semiIdx).trim();
    }
    if (!cleanedMime.isEmpty() && !"application/octet-stream".equalsIgnoreCase(cleanedMime)) {
      return cleanedMime;
    }
    String safeName = (rawName != null) ? rawName.trim().toLowerCase() : "";
    int dotIdx = safeName.lastIndexOf('.');
    if (dotIdx >= 0 && dotIdx < safeName.length() - 1) {
      String ext = safeName.substring(dotIdx + 1);
      String mapped = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
      if (mapped != null && !mapped.trim().isEmpty()) {
        return mapped;
      }
      if ("pdf".equals(ext)) return "application/pdf";
      if ("docx".equals(ext)) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      if ("doc".equals(ext)) return "application/msword";
      if ("pptx".equals(ext)) return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
      if ("ppt".equals(ext)) return "application/vnd.ms-powerpoint";
      if ("xlsx".equals(ext)) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      if ("xls".equals(ext)) return "application/vnd.ms-excel";
    }
    return "application/pdf";
  }

  private boolean launchDefaultViewerForFile(File targetFile, String resolvedMime) {
    if (targetFile == null || !targetFile.exists()) return false;
    Uri contentUri = null;
    try {
      contentUri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", targetFile);
    } catch (Exception ignored) {
      contentUri = null;
    }
    if (contentUri == null) {
      return false;
    }

    final Uri finalUri = contentUri;
    final String finalMime = (resolvedMime != null && !resolvedMime.trim().isEmpty()) ? resolvedMime : "*/*";
    runOnUiThread(() -> {
      try {
        Intent viewIntent = new Intent(Intent.ACTION_VIEW);
        viewIntent.setDataAndType(finalUri, finalMime);
        viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(viewIntent);
      } catch (Exception e) {
        try {
          Intent fallbackIntent = new Intent(Intent.ACTION_VIEW);
          fallbackIntent.setDataAndType(finalUri, "*/*");
          fallbackIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
          startActivity(fallbackIntent);
        } catch (Exception e2) {
          Toast.makeText(
            MainActivity.this,
            "No app found on this device to open this file type.",
            Toast.LENGTH_LONG
          ).show();
        }
      }
    });
    return true;
  }

  private boolean openBase64WithDefaultViewer(String base64Data, String rawFileName, String mimeType) {
    if (base64Data == null || base64Data.trim().isEmpty()) {
      return false;
    }
    String safeName = sanitizeDownloadFileName(rawFileName, "PrimeStudy_File.pdf");
    String resolvedMime = resolveViewerMimeType(safeName, mimeType);
    try {
      String pureBase64 = base64Data.trim();
      int commaIdx = pureBase64.indexOf(',');
      if (commaIdx >= 0) {
        pureBase64 = pureBase64.substring(commaIdx + 1);
      }
      byte[] bytes = Base64.decode(pureBase64, Base64.DEFAULT);
      if (bytes == null || bytes.length == 0) {
        return false;
      }

      File sharedDir = new File(getCacheDir(), "shared_files");
      if (!sharedDir.exists()) {
        sharedDir.mkdirs();
      }
      File[] existingFiles = sharedDir.listFiles();
      if (existingFiles != null && existingFiles.length > 20) {
        long cutoff = System.currentTimeMillis() - (24L * 60L * 60L * 1000L);
        for (File f : existingFiles) {
          if (f.lastModified() < cutoff) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
          }
        }
      }

      File targetFile = new File(sharedDir, safeName);
      String canonicalDir = sharedDir.getCanonicalPath();
      String canonicalFile = targetFile.getCanonicalPath();
      if (!canonicalFile.startsWith(canonicalDir + File.separator)) {
        return false;
      }
      try (FileOutputStream fos = new FileOutputStream(targetFile)) {
        fos.write(bytes);
        fos.flush();
      }
      if (launchDefaultViewerForFile(targetFile, resolvedMime)) {
        return true;
      }

      // Fallback on devices where FileProvider is unavailable: write to MediaStore.Downloads and open its content:// URI
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
        values.put(MediaStore.MediaColumns.MIME_TYPE, resolvedMime);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/PrimeStudy");
        ContentResolver resolver = getContentResolver();
        Uri itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (itemUri != null) {
          try (OutputStream out = resolver.openOutputStream(itemUri)) {
            if (out != null) {
              out.write(bytes);
              out.flush();
            }
          }
          runOnUiThread(() -> {
            try {
              Intent intent = new Intent(Intent.ACTION_VIEW);
              intent.setDataAndType(itemUri, resolvedMime);
              intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
              startActivity(intent);
            } catch (Exception ignored) {
              Toast.makeText(
                MainActivity.this,
                "Saved to Downloads/PrimeStudy/" + safeName,
                Toast.LENGTH_LONG
              ).show();
            }
          });
          return true;
        }
      }
      return false;
    } catch (Exception e) {
      return false;
    }
  }

  private void downloadAndOpenUrlWithDefaultViewer(final String rawUrl, final String rawFileName, final String mimeType) {
    if (!isSafeHttpUrl(rawUrl)) return;
    final String cleanUrl = rawUrl.trim();
    OTA_EXECUTOR.execute(() -> {
      try {
        HttpURLConnection conn = (HttpURLConnection) new URL(cleanUrl).openConnection();
        conn.setInstanceFollowRedirects(true);
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(25000);
        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) {
          conn.disconnect();
          runOnUiThread(() -> openExternalUrl(cleanUrl));
          return;
        }
        String ct = conn.getContentType();
        if (ct != null && ct.toLowerCase().contains("text/html")) {
          conn.disconnect();
          runOnUiThread(() -> openExternalUrl(cleanUrl));
          return;
        }
        String guessedName = (rawFileName != null && !rawFileName.trim().isEmpty())
          ? rawFileName.trim()
          : URLUtil.guessFileName(cleanUrl, conn.getHeaderField("Content-Disposition"), ct);
        String safeName = sanitizeDownloadFileName(guessedName, "PrimeStudy_File.pdf");
        String resolvedMime = resolveViewerMimeType(safeName, (ct != null && !ct.isEmpty()) ? ct : mimeType);

        File sharedDir = new File(getCacheDir(), "shared_files");
        if (!sharedDir.exists()) {
          sharedDir.mkdirs();
        }
        File targetFile = new File(sharedDir, safeName);
        try (InputStream is = new BufferedInputStream(conn.getInputStream());
             FileOutputStream fos = new FileOutputStream(targetFile)) {
          byte[] buf = new byte[16384];
          int read;
          while ((read = is.read(buf)) != -1) {
            fos.write(buf, 0, read);
          }
          fos.flush();
        }
        conn.disconnect();
        if (!launchDefaultViewerForFile(targetFile, resolvedMime)) {
          runOnUiThread(() -> openExternalUrl(cleanUrl));
        }
      } catch (Exception e) {
        runOnUiThread(() -> openExternalUrl(cleanUrl));
      }
    });
  }

  private void openExternalUrl(String rawUrl) {
    if (!isSafeHttpUrl(rawUrl)) return;
    try {
      Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl.trim()));
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      startActivity(intent);
    } catch (Exception e) {
      Toast.makeText(this, "Unable to open file in external viewer.", Toast.LENGTH_SHORT).show();
    }
  }

  private void startNativeDownload(
    String rawUrl,
    String suggestedFileName,
    String contentDisposition,
    String mimeType,
    boolean insidePrimeFolder
  ) {
    if (!isSafeHttpUrl(rawUrl)) return;
    String cleanUrl = rawUrl.trim();
    String resolvedMime = (mimeType != null && !mimeType.trim().isEmpty())
      ? mimeType.trim()
      : "application/vnd.android.package-archive";
    if (cleanUrl.toLowerCase().contains(".apk")) {
      resolvedMime = "application/vnd.android.package-archive";
    }

    String guessedName = (suggestedFileName != null && !suggestedFileName.trim().isEmpty())
      ? suggestedFileName.trim()
      : URLUtil.guessFileName(cleanUrl, contentDisposition, resolvedMime);
    String safeFileName = sanitizeDownloadFileName(guessedName, "PrimeStudy_File");
    if (resolvedMime.contains("android.package-archive") && !safeFileName.toLowerCase().endsWith(".apk")) {
      safeFileName = safeFileName + ".apk";
    }

    try {
      if (insidePrimeFolder && Build.VERSION.SDK_INT <= Build.VERSION_CODES.Q && hasStoragePermission()) {
        File downloadsRoot = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        File primeDir = new File(downloadsRoot, "PrimeStudy");
        if (!primeDir.exists()) {
          primeDir.mkdirs();
        }
      }
    } catch (Exception ignored) {
      // non-fatal directory pre-create
    }

    DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
    if (dm != null) {
      for (int attempt = 0; attempt < 2; attempt++) {
        if (attempt == 1 && !insidePrimeFolder) break;
        try {
          DownloadManager.Request request = new DownloadManager.Request(Uri.parse(cleanUrl));
          request.setMimeType(resolvedMime);
          String cookies = CookieManager.getInstance().getCookie(cleanUrl);
          if (cookies != null && !cookies.isEmpty()) {
            request.addRequestHeader("Cookie", cookies);
          }
          request.setTitle(safeFileName);
          request.setDescription("Downloading Prime Study file...");
          request.allowScanningByMediaScanner();
          request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
          String subPath = (attempt == 0 && insidePrimeFolder) ? "PrimeStudy/" + safeFileName : safeFileName;
          request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, subPath);
          dm.enqueue(request);
          Toast.makeText(this, "Downloading " + safeFileName + " to Downloads folder...", Toast.LENGTH_LONG).show();
          return;
        } catch (Exception ignored) {
          // Retry without subfolder on strict Android 10 OEMs before falling back to browser
        }
      }
    }
    openExternalUrl(cleanUrl);
  }

  @Override
  public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    if (requestCode == REQ_APP_PERMISSIONS) {
      notifyWebPermissionStatus();
      if (hasNotificationPermission()) {
        NotificationSyncJobService.schedulePeriodicSync(this);
        NotificationSyncJobService.syncNowInBackground(this);
        new Handler(Looper.getMainLooper()).postDelayed(() -> requestIgnoreBatteryOptimizationCompat(false), 450);
      }
    }
  }

  @Override
  public void onResume() {
    super.onResume();
    notifyWebPermissionStatus();
    if (!promptedThisLaunch) {
      new Handler(Looper.getMainLooper()).postDelayed(() -> requestAllMissingPermissions(false), 300);
    }
    NotificationSyncJobService.schedulePeriodicSync(this);
    NotificationSyncJobService.schedulePeriodicAlarm(this);
    NotificationSyncJobService.syncNowInBackground(this);
  }

  @Override
  public void onStop() {
    super.onStop();
    NotificationSyncJobService.schedulePeriodicSync(this);
    NotificationSyncJobService.schedulePeriodicAlarm(this);
  }

  @Override
  public void onDestroy() {
    securePortalHandler.removeCallbacks(securePortalTimeoutRunnable);
    destroySecurePortalWebViewOnly();
    NotificationSyncJobService.schedulePeriodicSync(this);
    NotificationSyncJobService.schedulePeriodicAlarm(this);
    super.onDestroy();
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    dispatchIntentNavigation(intent);
  }

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);

    createNotificationChannel();
    applySystemBarColors();
    NotificationSyncJobService.schedulePeriodicSync(this);

    getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
      @Override
      public void handleOnBackPressed() {
        if (securePortalOverlay != null) {
          if (securePortalSubmitDialog != null && securePortalSubmitDialog.getVisibility() == View.VISIBLE) {
            securePortalSubmitDialog.setVisibility(View.GONE);
            return;
          }
          if (securePortalErrorPanel != null && securePortalErrorPanel.getVisibility() == View.VISIBLE) {
            closeSecureTestPortalInternal(true);
            return;
          }
          if (securePortalWebView != null && securePortalWebView.canGoBack()) {
            securePortalWebView.goBack();
            return;
          }
          if (securePortalSubmitDialog != null) {
            securePortalSubmitDialog.setVisibility(View.VISIBLE);
          }
          return;
        }
        if (customView != null) {
          exitCustomViewFullscreen();
          return;
        }
        if (isImmersiveFullscreen) {
          applyImmersiveFullscreen(false);
          if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().evaluateJavascript(
              "window.dispatchEvent(new Event('prime-study-exit-fullscreen'));",
              null
            );
          }
          return;
        }
        if (getBridge() != null && getBridge().getWebView() != null) {
          getBridge().getWebView().evaluateJavascript(
            "window.dispatchEvent(new CustomEvent('prime-study-hardware-back'));",
            null
          );
          return;
        }
        setEnabled(false);
        getOnBackPressedDispatcher().onBackPressed();
        setEnabled(true);
      }
    });

    if (getBridge() != null && getBridge().getWebView() != null) {
      WebView webView = getBridge().getWebView();
      WebSettings settings = webView.getSettings();
      settings.setMediaPlaybackRequiresUserGesture(false);
      settings.setDomStorageEnabled(true);

      webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");
      webView.setDownloadListener(new DownloadListener() {
        @Override
        public void onDownloadStart(
          String url,
          String userAgent,
          String contentDisposition,
          String mimetype,
          long contentLength
        ) {
          startNativeDownload(url, null, contentDisposition, mimetype, false);
        }
      });
      webView.setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
        @Override
        public void onPermissionRequest(final PermissionRequest request) {
          if (request != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            runOnUiThread(() -> request.grant(request.getResources()));
          }
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
          if (customView != null) {
            if (callback != null) {
              callback.onCustomViewHidden();
            }
            return;
          }

          customView = view;
          customViewCallback = callback;

          FrameLayout decor = (FrameLayout) getWindow().getDecorView();
          decor.addView(
            customView,
            new FrameLayout.LayoutParams(
              ViewGroup.LayoutParams.MATCH_PARENT,
              ViewGroup.LayoutParams.MATCH_PARENT
            )
          );

          applyImmersiveFullscreen(true);
        }

        @Override
        public void onHideCustomView() {
          exitCustomViewFullscreen();
        }
      });
    }

    // Automatically request Storage & Notification permissions once Activity is resumed in onResume()
    launchElapsedMs = SystemClock.elapsedRealtime();
    SharedPreferences capPrefs = getSharedPreferences(CAP_WEBVIEW_PREFS_NAME, MODE_PRIVATE);
    String activeOtaPath = capPrefs.getString(CAP_SERVER_PATH, "");
    if (activeOtaPath != null && !activeOtaPath.trim().isEmpty()) {
      armOtaBootWatchdog();
    }
    syncLiveUiBundleInBackground(false);

    NotificationSyncJobService.schedulePeriodicSync(this);
    NotificationSyncJobService.schedulePeriodicAlarm(this);
    NotificationSyncJobService.syncNowInBackground(this);
    dispatchIntentNavigation(getIntent());
  }

  private void armOtaBootWatchdog() {
    uiBootConfirmed = false;
    otaWatchdogHandler.removeCallbacks(otaBootWatchdogRunnable);
    otaWatchdogHandler.postDelayed(otaBootWatchdogRunnable, 9000L);
  }

  private void rollbackOtaBundleToBuiltIn() {
    try {
      SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
      String pendingVer = prefs.getString(KEY_OTA_PENDING_VERSION, "");
      if (pendingVer == null || pendingVer.trim().isEmpty()) {
        pendingVer = prefs.getString(KEY_OTA_ACTIVE_VERSION, "");
      }
      if (pendingVer != null && !pendingVer.trim().isEmpty()) {
        String failedRaw = prefs.getString(KEY_OTA_FAILED_VERSIONS, "");
        Set<String> failedSet = new HashSet<>();
        if (failedRaw != null && !failedRaw.trim().isEmpty()) {
          failedSet.addAll(Arrays.asList(failedRaw.split(",")));
        }
        failedSet.add(pendingVer.trim());
        StringBuilder sb = new StringBuilder();
        for (String item : failedSet) {
          if (item == null || item.trim().isEmpty()) continue;
          if (sb.length() > 0) sb.append(",");
          sb.append(item.trim());
        }
        prefs.edit().putString(KEY_OTA_FAILED_VERSIONS, sb.toString()).apply();
      }
      prefs.edit()
        .remove(KEY_OTA_ACTIVE_VERSION)
        .remove(KEY_OTA_ACTIVE_SHA256)
        .remove(KEY_OTA_PENDING_VERSION)
        .apply();

      SharedPreferences capPrefs = getSharedPreferences(CAP_WEBVIEW_PREFS_NAME, MODE_PRIVATE);
      capPrefs.edit().putString(CAP_SERVER_PATH, "").apply();

      File activeDir = new File(getFilesDir(), "ota_active");
      deleteDirRecursively(activeDir);

      if (getBridge() != null) {
        getBridge().setServerAssetPath("public");
      }
    } catch (Exception ignored) {
      // keep safe fallback
    }
  }

  private void syncLiveUiBundleInBackground(final boolean manualTrigger) {
    if (otaSyncInFlight) return;
    otaSyncInFlight = true;
    OTA_EXECUTOR.execute(() -> {
      try {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String configuredUrl = prefs.getString(NotificationSyncJobService.KEY_BATCH_API_URL, DEFAULT_BATCH_API_URL);
        String targetUrl = (configuredUrl != null && !configuredUrl.trim().isEmpty())
          ? configuredUrl.trim()
          : DEFAULT_BATCH_API_URL;
        String configuredApiKey = prefs.getString(NotificationSyncJobService.KEY_SUPABASE_API_KEY, "");
        if (configuredApiKey == null) configuredApiKey = "";
        configuredApiKey = configuredApiKey.trim();

        HttpURLConnection conn = (HttpURLConnection) new URL(targetUrl).openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(12000);
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setRequestProperty("Accept", "application/json");
        if (!configuredApiKey.isEmpty()) {
          conn.setRequestProperty("apikey", configuredApiKey);
          conn.setRequestProperty("Authorization", "Bearer " + configuredApiKey);
        }
        try (OutputStream os = conn.getOutputStream()) {
          os.write("{\"action\":\"pull\"}".getBytes(StandardCharsets.UTF_8));
          os.flush();
        }
        if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) {
          conn.disconnect();
          return;
        }
        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
          String line;
          while ((line = br.readLine()) != null) {
            sb.append(line);
          }
        }
        conn.disconnect();

        JSONObject root = new JSONObject(sb.toString());
        JSONArray notifs = root.optJSONArray("notifications");
        JSONObject uiBundleJson = null;
        if (notifs != null) {
          for (int i = 0; i < notifs.length(); i++) {
            JSONObject row = notifs.optJSONObject(i);
            if (row == null) continue;
            String type = row.optString("type", "").trim();
            String id = row.optString("id", "").trim();
            String targetId = row.optString("target_id", "").trim();
            if ("entity_meta_sync".equals(type) && ("ui_bundle_latest".equals(targetId) || "meta_ui_bundle_latest".equals(id))) {
              String msg = row.optString("message", "").trim();
              if (!msg.isEmpty()) {
                uiBundleJson = new JSONObject(msg);
              }
              break;
            }
          }
        }

        if (uiBundleJson == null) {
          SharedPreferences capPrefs = getSharedPreferences(CAP_WEBVIEW_PREFS_NAME, MODE_PRIVATE);
          String existingPath = capPrefs.getString(CAP_SERVER_PATH, "");
          if (existingPath != null && !existingPath.trim().isEmpty()) {
            runOnUiThread(() -> {
              capPrefs.edit().putString(CAP_SERVER_PATH, "").apply();
              prefs.edit().remove(KEY_OTA_ACTIVE_VERSION).remove(KEY_OTA_ACTIVE_SHA256).apply();
              if (getBridge() != null) {
                getBridge().setServerAssetPath("public");
              }
            });
          }
          return;
        }

        String remoteVersion = uiBundleJson.optString("version", "").trim();
        String bundleUrl = uiBundleJson.optString("bundle_url", uiBundleJson.optString("bundleUrl", "")).trim();
        String bundleFormat = uiBundleJson.optString("bundle_format", uiBundleJson.optString("bundleFormat", "zip")).trim();
        String expectedSha = uiBundleJson.optString("sha256", "").trim().toLowerCase();
        String notes = uiBundleJson.optString("notes", "").trim();

        if (remoteVersion.isEmpty() || !isSafeHttpUrl(bundleUrl)) {
          return;
        }

        String failedRaw = prefs.getString(KEY_OTA_FAILED_VERSIONS, "");
        if (failedRaw != null && Arrays.asList(failedRaw.split(",")).contains(remoteVersion)) {
          return;
        }

        String activeVersion = prefs.getString(KEY_OTA_ACTIVE_VERSION, "");
        String activeSha = prefs.getString(KEY_OTA_ACTIVE_SHA256, "");
        File activeDir = new File(getFilesDir(), "ota_active");
        File activeIndex = new File(activeDir, "index.html");
        if (
          remoteVersion.equals(activeVersion) &&
          (expectedSha.isEmpty() || expectedSha.equalsIgnoreCase(activeSha)) &&
          activeIndex.exists()
        ) {
          return;
        }

        byte[] downloadedBytes = downloadUrlBytesWithLimit(bundleUrl, 16 * 1024 * 1024);
        if (downloadedBytes == null || downloadedBytes.length < 64) {
          return;
        }
        if (!expectedSha.isEmpty()) {
          String actualSha = computeSha256Hex(downloadedBytes);
          if (!expectedSha.equalsIgnoreCase(actualSha)) {
            return;
          }
        }

        File stagingDir = new File(getFilesDir(), "ota_staging");
        deleteDirRecursively(stagingDir);
        if (!stagingDir.mkdirs()) {
          return;
        }

        copyAssetDirRecursively("public", stagingDir);

        if ("json".equalsIgnoreCase(bundleFormat)) {
          JSONObject bundleObj = new JSONObject(new String(downloadedBytes, StandardCharsets.UTF_8));
          JSONArray filesArr = bundleObj.optJSONArray("files");
          if (filesArr == null || filesArr.length() == 0) {
            deleteDirRecursively(stagingDir);
            return;
          }
          String stagingCanonical = stagingDir.getCanonicalPath();
          for (int i = 0; i < filesArr.length(); i++) {
            JSONObject fObj = filesArr.optJSONObject(i);
            if (fObj == null) continue;
            String relName = fObj.optString("name", "").trim();
            String b64 = fObj.optString("base64", "").trim();
            if (relName.isEmpty() || b64.isEmpty()) continue;
            File outFile = new File(stagingDir, relName);
            String outCanonical = outFile.getCanonicalPath();
            if (!outCanonical.startsWith(stagingCanonical + File.separator)) {
              continue;
            }
            File parent = outFile.getParentFile();
            if (parent != null && !parent.exists()) {
              parent.mkdirs();
            }
            byte[] fileData = Base64.decode(b64, Base64.DEFAULT);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
              fos.write(fileData);
            }
          }
        } else {
          unzipBytesSafely(downloadedBytes, stagingDir);
        }

        File stagedIndex = new File(stagingDir, "index.html");
        File stagedAssets = new File(stagingDir, "assets");
        if (!stagedIndex.exists() || stagedIndex.length() < 100 || !stagedAssets.isDirectory()) {
          deleteDirRecursively(stagingDir);
          return;
        }

        File prevDir = new File(getFilesDir(), "ota_prev");
        deleteDirRecursively(prevDir);
        if (activeDir.exists()) {
          activeDir.renameTo(prevDir);
        }
        if (!stagingDir.renameTo(activeDir)) {
          if (prevDir.exists() && !activeDir.exists()) {
            prevDir.renameTo(activeDir);
          }
          deleteDirRecursively(stagingDir);
          return;
        }
        deleteDirRecursively(prevDir);

        SharedPreferences capPrefs = getSharedPreferences(CAP_WEBVIEW_PREFS_NAME, MODE_PRIVATE);
        capPrefs.edit().putString(CAP_SERVER_PATH, activeDir.getAbsolutePath()).apply();
        prefs.edit()
          .putString(KEY_OTA_ACTIVE_VERSION, remoteVersion)
          .putString(KEY_OTA_ACTIVE_SHA256, expectedSha)
          .putString(KEY_OTA_PENDING_VERSION, remoteVersion)
          .apply();

        final boolean shouldAutoReloadNow =
          manualTrigger || (SystemClock.elapsedRealtime() - launchElapsedMs) < 8500L;
        final String safeVersionJson = JSONObject.quote(remoteVersion);
        final String safeNotesJson = JSONObject.quote(notes);

        runOnUiThread(() -> {
          if (isFinishing() || isDestroyed()) return;
          if (shouldAutoReloadNow && getBridge() != null) {
            armOtaBootWatchdog();
            getBridge().setServerBasePath(activeDir.getAbsolutePath());
          } else if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().evaluateJavascript(
              "window.dispatchEvent(new CustomEvent('prime-study-ui-bundle-ready', { detail: { version: "
                + safeVersionJson
                + ", notes: "
                + safeNotesJson
                + " } }));",
              null
            );
          }
        });
      } catch (Exception ignored) {
        // non-fatal background OTA skip
      } finally {
        otaSyncInFlight = false;
      }
    });
  }

  private byte[] downloadUrlBytesWithLimit(String rawUrl, int maxBytes) {
    HttpURLConnection conn = null;
    try {
      conn = (HttpURLConnection) new URL(rawUrl).openConnection();
      conn.setInstanceFollowRedirects(true);
      conn.setConnectTimeout(10000);
      conn.setReadTimeout(25000);
      if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) {
        return null;
      }
      try (InputStream is = new BufferedInputStream(conn.getInputStream());
           ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
        byte[] buf = new byte[8192];
        int total = 0;
        int n;
        while ((n = is.read(buf)) != -1) {
          total += n;
          if (total > maxBytes) {
            return null;
          }
          baos.write(buf, 0, n);
        }
        return baos.toByteArray();
      }
    } catch (Exception e) {
      return null;
    } finally {
      if (conn != null) {
        conn.disconnect();
      }
    }
  }

  private String computeSha256Hex(byte[] data) {
    try {
      MessageDigest md = MessageDigest.getInstance("SHA-256");
      byte[] digest = md.digest(data);
      StringBuilder sb = new StringBuilder(digest.length * 2);
      for (byte b : digest) {
        sb.append(String.format("%02x", b & 0xff));
      }
      return sb.toString();
    } catch (Exception e) {
      return "";
    }
  }

  private void unzipBytesSafely(byte[] zipBytes, File targetDir) throws Exception {
    String canonicalTarget = targetDir.getCanonicalPath();
    try (ZipInputStream zis = new ZipInputStream(new java.io.ByteArrayInputStream(zipBytes))) {
      ZipEntry entry;
      byte[] buffer = new byte[8192];
      while ((entry = zis.getNextEntry()) != null) {
        String name = entry.getName();
        if (name == null || name.trim().isEmpty()) {
          zis.closeEntry();
          continue;
        }
        File outFile = new File(targetDir, name);
        String outCanonical = outFile.getCanonicalPath();
        if (!outCanonical.startsWith(canonicalTarget + File.separator) && !outCanonical.equals(canonicalTarget)) {
          zis.closeEntry();
          continue;
        }
        if (entry.isDirectory()) {
          outFile.mkdirs();
        } else {
          File parent = outFile.getParentFile();
          if (parent != null && !parent.exists()) {
            parent.mkdirs();
          }
          try (FileOutputStream fos = new FileOutputStream(outFile)) {
            int len;
            while ((len = zis.read(buffer)) > 0) {
              fos.write(buffer, 0, len);
            }
          }
        }
        zis.closeEntry();
      }
    }
  }

  private void copyAssetDirRecursively(String assetPath, File destDir) {
    try {
      AssetManager am = getAssets();
      String[] children = am.list(assetPath);
      if (children == null || children.length == 0) {
        File parent = destDir.getParentFile();
        if (parent != null && !parent.exists()) {
          parent.mkdirs();
        }
        try (InputStream in = am.open(assetPath); FileOutputStream out = new FileOutputStream(destDir)) {
          byte[] buf = new byte[8192];
          int n;
          while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
          }
        }
        return;
      }
      if (!destDir.exists()) {
        destDir.mkdirs();
      }
      for (String child : children) {
        copyAssetDirRecursively(assetPath + "/" + child, new File(destDir, child));
      }
    } catch (Exception ignored) {
      // skip missing optional asset paths
    }
  }

  private void deleteDirRecursively(File dir) {
    if (dir == null || !dir.exists()) return;
    File[] files = dir.listFiles();
    if (files != null) {
      for (File f : files) {
        if (f.isDirectory()) {
          deleteDirRecursively(f);
        } else {
          f.delete();
        }
      }
    }
    dir.delete();
  }

  private void exitCustomViewFullscreen() {
    if (customView != null) {
      FrameLayout decor = (FrameLayout) getWindow().getDecorView();
      decor.removeView(customView);
      customView = null;
    }
    if (customViewCallback != null) {
      customViewCallback.onCustomViewHidden();
      customViewCallback = null;
    }
    applyImmersiveFullscreen(false);
  }

  private void applySystemBarColors() {
    Window window = getWindow();
    window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
    window.setStatusBarColor(Color.BLACK);
    window.setNavigationBarColor(Color.BLACK);
    WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
    if (controller != null) {
      controller.setAppearanceLightStatusBars(false);
      controller.setAppearanceLightNavigationBars(false);
    }
  }

  private void applyImmersiveFullscreen(boolean fullscreen) {
    isImmersiveFullscreen = fullscreen;
    Window window = getWindow();
    View decorView = window.getDecorView();
    WindowInsetsControllerCompat insetsController = WindowCompat.getInsetsController(window, decorView);

    if (fullscreen) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        WindowManager.LayoutParams lp = window.getAttributes();
        lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        window.setAttributes(lp);
      }

      WindowCompat.setDecorFitsSystemWindows(window, false);
      setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);

      if (insetsController != null) {
        insetsController.setSystemBarsBehavior(
          WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        );
        insetsController.hide(WindowInsetsCompat.Type.systemBars());
      }
    } else {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        WindowManager.LayoutParams lp = window.getAttributes();
        lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
        window.setAttributes(lp);
      }

      WindowCompat.setDecorFitsSystemWindows(window, true);
      setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);

      if (insetsController != null) {
        insetsController.show(WindowInsetsCompat.Type.systemBars());
      }
      applySystemBarColors();
    }
  }

  @Override
  public void onWindowFocusChanged(boolean hasFocus) {
    super.onWindowFocusChanged(hasFocus);
    View decorView = getWindow().getDecorView();
    if (!hasFocus) {
      getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
      if (decorView != null) {
        decorView.setAlpha(0f);
      }
    } else {
      if (decorView != null) {
        decorView.setAlpha(1f);
      }
      if (isImmersiveFullscreen || securePortalOverlay != null) {
        Window window = getWindow();
        WindowInsetsControllerCompat insetsController = WindowCompat.getInsetsController(window, window.getDecorView());
        if (insetsController != null) {
          insetsController.setSystemBarsBehavior(
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
          );
          insetsController.hide(WindowInsetsCompat.Type.systemBars());
        }
      }
    }
  }

  private int dpToPx(int dp) {
    return Math.round(TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      dp,
      getResources().getDisplayMetrics()
    ));
  }

  private GradientDrawable makeRoundedBg(int fillColor, int radiusDp, int strokeColor, int strokeWidthDp) {
    GradientDrawable gd = new GradientDrawable();
    gd.setColor(fillColor);
    gd.setCornerRadius(dpToPx(radiusDp));
    if (strokeWidthDp > 0) {
      gd.setStroke(dpToPx(strokeWidthDp), strokeColor);
    }
    return gd;
  }

  private void dispatchWebEvent(final String jsCode) {
    if (getBridge() != null && getBridge().getWebView() != null) {
      getBridge().getWebView().post(() -> {
        if (getBridge() != null && getBridge().getWebView() != null) {
          getBridge().getWebView().evaluateJavascript(jsCode, null);
        }
      });
    }
  }

  private void launchSecureTestPortal(
    final String targetUrl,
    final String testTitle,
    final String testSubject,
    final String testId
  ) {
    if (!isSafeHttpUrl(targetUrl)) {
      dispatchWebEvent("window.dispatchEvent(new CustomEvent('prime-study-native-portal-error'));");
      return;
    }

    closeSecureTestPortalInternal(false);

    securePortalTargetUrl = targetUrl.trim();
    securePortalTestId = testId != null ? testId.trim() : "";
    securePortalStartedElapsedMs = SystemClock.elapsedRealtime();
    securePortalLoadFailed = false;
    securePortalPageReady = false;
    try {
      Uri parsed = Uri.parse(securePortalTargetUrl);
      securePortalOriginHost = parsed.getHost() != null ? parsed.getHost().toLowerCase() : "";
    } catch (Exception ignored) {
      securePortalOriginHost = "";
    }

    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
    Window window = getWindow();
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      WindowManager.LayoutParams lp = window.getAttributes();
      lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
      window.setAttributes(lp);
    }
    WindowCompat.setDecorFitsSystemWindows(window, false);
    WindowInsetsControllerCompat insetsController = WindowCompat.getInsetsController(window, window.getDecorView());
    if (insetsController != null) {
      insetsController.setSystemBarsBehavior(
        WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      );
      insetsController.hide(WindowInsetsCompat.Type.systemBars());
    }

    final FrameLayout contentRoot = (FrameLayout) findViewById(android.R.id.content);
    if (contentRoot == null) {
      dispatchWebEvent("window.dispatchEvent(new CustomEvent('prime-study-native-portal-error'));");
      return;
    }

    final FrameLayout overlay = new FrameLayout(this);
    overlay.setBackgroundColor(Color.WHITE);
    overlay.setClickable(true);
    overlay.setFocusable(true);
    securePortalOverlay = overlay;

    final LinearLayout mainColumn = new LinearLayout(this);
    mainColumn.setOrientation(LinearLayout.VERTICAL);
    mainColumn.setLayoutParams(new FrameLayout.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.MATCH_PARENT
    ));

    // Top Secure Exam Header Bar
    final LinearLayout headerBar = new LinearLayout(this);
    headerBar.setOrientation(LinearLayout.HORIZONTAL);
    headerBar.setGravity(Gravity.CENTER_VERTICAL);
    headerBar.setBackgroundColor(Color.parseColor("#0A192F"));
    final int baseSidePad = dpToPx(12);
    final int baseTopPad = dpToPx(10);
    final int baseBotPad = dpToPx(10);
    headerBar.setPadding(baseSidePad, baseTopPad, baseSidePad, baseBotPad);
    headerBar.setLayoutParams(new LinearLayout.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.WRAP_CONTENT
    ));

    ViewCompat.setOnApplyWindowInsetsListener(overlay, (v, insets) -> {
      Insets cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout());
      headerBar.setPadding(baseSidePad, Math.max(baseTopPad, cutout.top + dpToPx(6)), baseSidePad, baseBotPad);
      return insets;
    });

    TextView shieldBadge = new TextView(this);
    shieldBadge.setText("\u2713");
    shieldBadge.setTextColor(Color.parseColor("#FBBF24"));
    shieldBadge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
    shieldBadge.setTypeface(Typeface.DEFAULT_BOLD);
    shieldBadge.setGravity(Gravity.CENTER);
    shieldBadge.setBackground(makeRoundedBg(Color.parseColor("#1E293B"), 8, Color.parseColor("#475569"), 1));
    LinearLayout.LayoutParams badgeLp = new LinearLayout.LayoutParams(dpToPx(30), dpToPx(30));
    badgeLp.setMarginEnd(dpToPx(10));
    shieldBadge.setLayoutParams(badgeLp);
    headerBar.addView(shieldBadge);

    LinearLayout titleCol = new LinearLayout(this);
    titleCol.setOrientation(LinearLayout.VERTICAL);
    LinearLayout.LayoutParams titleColLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
    titleColLp.setMarginEnd(dpToPx(8));
    titleCol.setLayoutParams(titleColLp);

    TextView subjectView = new TextView(this);
    String safeSubj = (testSubject != null && !testSubject.trim().isEmpty()) ? testSubject.trim() : "Online Test";
    subjectView.setText(safeSubj + " \u00b7 Secure Exam Mode");
    subjectView.setTextColor(Color.parseColor("#FBBF24"));
    subjectView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
    subjectView.setTypeface(Typeface.DEFAULT_BOLD);
    subjectView.setSingleLine(true);
    subjectView.setEllipsize(TextUtils.TruncateAt.END);
    titleCol.addView(subjectView);

    TextView titleView = new TextView(this);
    String safeTitle = (testTitle != null && !testTitle.trim().isEmpty()) ? testTitle.trim() : "Prime Study Test";
    titleView.setText(safeTitle);
    titleView.setTextColor(Color.WHITE);
    titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
    titleView.setTypeface(Typeface.DEFAULT_BOLD);
    titleView.setSingleLine(true);
    titleView.setEllipsize(TextUtils.TruncateAt.END);
    titleCol.addView(titleView);

    headerBar.addView(titleCol);

    final Button submitBtn = new Button(this);
    submitBtn.setText("Submit & Return");
    submitBtn.setAllCaps(false);
    submitBtn.setTextColor(Color.parseColor("#0A192F"));
    submitBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
    submitBtn.setTypeface(Typeface.DEFAULT_BOLD);
    submitBtn.setBackground(makeRoundedBg(Color.parseColor("#FBBF24"), 8, 0, 0));
    submitBtn.setPadding(dpToPx(12), dpToPx(6), dpToPx(12), dpToPx(6));
    submitBtn.setMinHeight(dpToPx(34));
    submitBtn.setMinimumHeight(dpToPx(34));
    securePortalHeaderSubmitBtn = submitBtn;
    headerBar.addView(submitBtn);

    final Button backErrorBtn = new Button(this);
    backErrorBtn.setText("Back to Tests");
    backErrorBtn.setAllCaps(false);
    backErrorBtn.setTextColor(Color.WHITE);
    backErrorBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
    backErrorBtn.setTypeface(Typeface.DEFAULT_BOLD);
    backErrorBtn.setBackground(makeRoundedBg(Color.parseColor("#1E293B"), 8, 0, 0));
    backErrorBtn.setPadding(dpToPx(12), dpToPx(6), dpToPx(12), dpToPx(6));
    backErrorBtn.setMinHeight(dpToPx(34));
    backErrorBtn.setMinimumHeight(dpToPx(34));
    backErrorBtn.setVisibility(View.GONE);
    backErrorBtn.setOnClickListener(v -> closeSecureTestPortalInternal(true));
    securePortalHeaderBackBtn = backErrorBtn;
    headerBar.addView(backErrorBtn);

    mainColumn.addView(headerBar);

    // Body Stack (WebView + Loading Overlay + Generic Error Card)
    FrameLayout bodyFrame = new FrameLayout(this);
    bodyFrame.setLayoutParams(new LinearLayout.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      0,
      1f
    ));
    bodyFrame.setBackgroundColor(Color.parseColor("#F8FAFC"));

    final WebView portalWeb = new WebView(this);
    portalWeb.setLayoutParams(new FrameLayout.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.MATCH_PARENT
    ));
    portalWeb.setLongClickable(false);
    portalWeb.setHapticFeedbackEnabled(false);
    portalWeb.setOnLongClickListener(v -> true);
    securePortalWebView = portalWeb;

    WebSettings ws = portalWeb.getSettings();
    ws.setJavaScriptEnabled(true);
    ws.setDomStorageEnabled(true);
    ws.setDatabaseEnabled(true);
    ws.setMediaPlaybackRequiresUserGesture(false);
    ws.setSupportMultipleWindows(false);
    ws.setJavaScriptCanOpenWindowsAutomatically(false);
    ws.setLoadWithOverviewMode(true);
    ws.setUseWideViewPort(true);
    ws.setBuiltInZoomControls(false);
    ws.setDisplayZoomControls(false);
    ws.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
    String defaultUa = ws.getUserAgentString();
    if (defaultUa != null && !defaultUa.isEmpty()) {
      String cleanUa = defaultUa.replace("; wv)", ")").replace(" wv)", ")");
      if (!cleanUa.equals(defaultUa)) {
        ws.setUserAgentString(cleanUa);
      }
    }

    CookieManager cm = CookieManager.getInstance();
    cm.setAcceptCookie(true);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
      cm.setAcceptThirdPartyCookies(portalWeb, true);
    }

    portalWeb.setWebChromeClient(new WebChromeClient() {
      @Override
      public void onPermissionRequest(final PermissionRequest request) {
        if (request != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
          runOnUiThread(() -> request.grant(request.getResources()));
        }
      }

      @Override
      public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
        return false;
      }
    });

    portalWeb.setWebViewClient(new WebViewClient() {
      @Override
      public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        if (request == null || request.getUrl() == null) return false;
        Uri u = request.getUrl();
        String scheme = u.getScheme() != null ? u.getScheme().toLowerCase() : "";
        if (!"https".equals(scheme) && !"http".equals(scheme)) {
          return true;
        }
        return false;
      }

      @Override
      public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
        super.onPageStarted(view, url, favicon);
        if (url == null || "about:blank".equals(url) || url.startsWith("data:")) return;
        securePortalHandler.removeCallbacks(securePortalTimeoutRunnable);
        securePortalHandler.postDelayed(securePortalTimeoutRunnable, 35000L);
      }

      @Override
      public void onPageFinished(WebView view, String url) {
        super.onPageFinished(view, url);
        if (securePortalLoadFailed || url == null || url.startsWith("data:") || "about:blank".equals(url)) {
          return;
        }
        securePortalPageReady = true;
        securePortalHandler.removeCallbacks(securePortalTimeoutRunnable);
        if (securePortalLoadingPanel != null) {
          securePortalLoadingPanel.setVisibility(View.GONE);
        }
        String originJs = JSONObject.quote(securePortalOriginHost != null ? securePortalOriginHost : "");
        String hardenJs =
          "(function(){"
            + "window.open=function(){return null;};"
            + "var allowedHost=" + originJs + ";"
            + "try{document.addEventListener('contextmenu',function(e){e.preventDefault();},true);"
            + "document.addEventListener('click',function(e){"
            + "var el=e.target&&e.target.closest?e.target.closest('a[href]'):null;"
            + "if(!el)return;"
            + "var h=el.getAttribute('href')||'';"
            + "if(!h||h.charAt(0)==='#'||/^javascript:/i.test(h))return;"
            + "if(/^https?:\\/\\//i.test(h)){try{var u=new URL(h);if(allowedHost&&u.hostname.toLowerCase()!==allowedHost&&u.hostname.toLowerCase().indexOf('.'+allowedHost)===-1){e.preventDefault();return;}}catch(err){e.preventDefault();return;}}"
            + "if(el.getAttribute('target')){el.setAttribute('target','_self');}"
            + "},true);}catch(e){}"
            + "})();";
        view.evaluateJavascript(hardenJs, null);
        dispatchWebEvent("window.dispatchEvent(new CustomEvent('prime-study-native-portal-ready'));");
      }

      @Override
      public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        if (securePortalLoadFailed || securePortalWebView == null || request == null || !request.isForMainFrame()) {
          return;
        }
        String reqUrl = request.getUrl() != null ? request.getUrl().toString() : "";
        if (reqUrl.isEmpty() || "about:blank".equals(reqUrl) || reqUrl.startsWith("data:")) {
          return;
        }
        int code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && error != null ? error.getErrorCode() : -2;
        if (code == WebViewClient.ERROR_UNKNOWN || securePortalPageReady) {
          return;
        }
        view.stopLoading();
        showSecurePortalErrorState();
      }

      @Override
      public void onReceivedHttpError(
        WebView view,
        WebResourceRequest request,
        WebResourceResponse errorResponse
      ) {
        if (securePortalLoadFailed || securePortalWebView == null || request == null || !request.isForMainFrame()) {
          return;
        }
        String reqUrl = request.getUrl() != null ? request.getUrl().toString() : "";
        if (reqUrl.isEmpty() || "about:blank".equals(reqUrl) || reqUrl.startsWith("data:")) {
          return;
        }
        if (!securePortalPageReady && errorResponse != null && errorResponse.getStatusCode() >= 400) {
          view.stopLoading();
          showSecurePortalErrorState();
        }
      }

      @Override
      public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
        if (handler != null) {
          handler.cancel();
        }
        if (!securePortalLoadFailed) {
          view.stopLoading();
          showSecurePortalErrorState();
        }
      }
    });

    bodyFrame.addView(portalWeb);

    // Loading Spinner Panel
    final FrameLayout loadingPanel = new FrameLayout(this);
    loadingPanel.setBackgroundColor(Color.parseColor("#F8FAFC"));
    loadingPanel.setClickable(true);
    LinearLayout loadingStack = new LinearLayout(this);
    loadingStack.setOrientation(LinearLayout.VERTICAL);
    loadingStack.setGravity(Gravity.CENTER);
    FrameLayout.LayoutParams loadingStackLp = new FrameLayout.LayoutParams(
      ViewGroup.LayoutParams.WRAP_CONTENT,
      ViewGroup.LayoutParams.WRAP_CONTENT,
      Gravity.CENTER
    );
    loadingStack.setLayoutParams(loadingStackLp);
    ProgressBar spinner = new ProgressBar(this);
    loadingStack.addView(spinner);
    TextView loadingText = new TextView(this);
    loadingText.setText("Loading test screen...");
    loadingText.setTextColor(Color.parseColor("#475569"));
    loadingText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
    loadingText.setTypeface(Typeface.DEFAULT_BOLD);
    loadingText.setPadding(0, dpToPx(12), 0, 0);
    loadingStack.addView(loadingText);
    loadingPanel.addView(loadingStack);
    securePortalLoadingPanel = loadingPanel;
    bodyFrame.addView(loadingPanel);

    // Generic Error Card Panel (Never shows any URL)
    final FrameLayout errorPanel = new FrameLayout(this);
    errorPanel.setBackgroundColor(Color.parseColor("#F8FAFC"));
    errorPanel.setClickable(true);
    errorPanel.setVisibility(View.GONE);
    errorPanel.setPadding(dpToPx(20), dpToPx(20), dpToPx(20), dpToPx(20));

    LinearLayout errorCard = new LinearLayout(this);
    errorCard.setOrientation(LinearLayout.VERTICAL);
    errorCard.setGravity(Gravity.CENTER_HORIZONTAL);
    errorCard.setBackground(makeRoundedBg(Color.WHITE, 16, Color.parseColor("#E2E8F0"), 1));
    errorCard.setPadding(dpToPx(22), dpToPx(24), dpToPx(22), dpToPx(24));
    FrameLayout.LayoutParams errorCardLp = new FrameLayout.LayoutParams(
      dpToPx(340),
      ViewGroup.LayoutParams.WRAP_CONTENT,
      Gravity.CENTER
    );
    errorCard.setLayoutParams(errorCardLp);

    TextView errTitle = new TextView(this);
    errTitle.setText("Unable to Open Test");
    errTitle.setTextColor(Color.parseColor("#0A192F"));
    errTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
    errTitle.setTypeface(Typeface.DEFAULT_BOLD);
    errTitle.setGravity(Gravity.CENTER);
    errorCard.addView(errTitle);

    TextView errDesc = new TextView(this);
    errDesc.setText("There is an error in loading the test. Please try again.");
    errDesc.setTextColor(Color.parseColor("#475569"));
    errDesc.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
    errDesc.setGravity(Gravity.CENTER);
    errDesc.setPadding(0, dpToPx(8), 0, dpToPx(18));
    errorCard.addView(errDesc);

    LinearLayout errActions = new LinearLayout(this);
    errActions.setOrientation(LinearLayout.HORIZONTAL);
    errActions.setLayoutParams(new LinearLayout.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.WRAP_CONTENT
    ));

    Button retryBtn = new Button(this);
    retryBtn.setText("Try Again");
    retryBtn.setAllCaps(false);
    retryBtn.setTextColor(Color.parseColor("#FBBF24"));
    retryBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
    retryBtn.setTypeface(Typeface.DEFAULT_BOLD);
    retryBtn.setBackground(makeRoundedBg(Color.parseColor("#0A192F"), 10, 0, 0));
    LinearLayout.LayoutParams retryLp = new LinearLayout.LayoutParams(0, dpToPx(42), 1f);
    retryLp.setMarginEnd(dpToPx(8));
    retryBtn.setLayoutParams(retryLp);
    retryBtn.setOnClickListener(v -> reloadSecurePortalTarget());
    errActions.addView(retryBtn);

    Button closeErrBtn = new Button(this);
    closeErrBtn.setText("Back to Tests");
    closeErrBtn.setAllCaps(false);
    closeErrBtn.setTextColor(Color.parseColor("#334155"));
    closeErrBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
    closeErrBtn.setTypeface(Typeface.DEFAULT_BOLD);
    closeErrBtn.setBackground(makeRoundedBg(Color.parseColor("#F1F5F9"), 10, 0, 0));
    LinearLayout.LayoutParams closeErrLp = new LinearLayout.LayoutParams(0, dpToPx(42), 1f);
    closeErrBtn.setLayoutParams(closeErrLp);
    closeErrBtn.setOnClickListener(v -> closeSecureTestPortalInternal(true));
    errActions.addView(closeErrBtn);

    errorCard.addView(errActions);
    errorPanel.addView(errorCard);
    securePortalErrorPanel = errorPanel;
    bodyFrame.addView(errorPanel);

    // Submit Confirmation Modal Overlay inside Native Portal
    final FrameLayout submitOverlay = new FrameLayout(this);
    submitOverlay.setBackgroundColor(Color.argb(195, 0, 0, 0));
    submitOverlay.setClickable(true);
    submitOverlay.setVisibility(View.GONE);
    submitOverlay.setPadding(dpToPx(18), dpToPx(18), dpToPx(18), dpToPx(18));

    LinearLayout submitCard = new LinearLayout(this);
    submitCard.setOrientation(LinearLayout.VERTICAL);
    submitCard.setBackground(makeRoundedBg(Color.WHITE, 16, Color.parseColor("#E2E8F0"), 1));
    submitCard.setPadding(dpToPx(20), dpToPx(20), dpToPx(20), dpToPx(20));
    FrameLayout.LayoutParams submitCardLp = new FrameLayout.LayoutParams(
      dpToPx(340),
      ViewGroup.LayoutParams.WRAP_CONTENT,
      Gravity.CENTER
    );
    submitCard.setLayoutParams(submitCardLp);

    TextView subTitle = new TextView(this);
    subTitle.setText("Confirm Test Submission");
    subTitle.setTextColor(Color.parseColor("#0A192F"));
    subTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
    subTitle.setTypeface(Typeface.DEFAULT_BOLD);
    submitCard.addView(subTitle);

    TextView subDesc = new TextView(this);
    subDesc.setText("To return to Prime Study, please confirm that you have submitted your test inside the test screen.");
    subDesc.setTextColor(Color.parseColor("#475569"));
    subDesc.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
    subDesc.setPadding(0, dpToPx(6), 0, dpToPx(12));
    submitCard.addView(subDesc);

    final CheckBox confirmCheck = new CheckBox(this);
    confirmCheck.setText("Yes, I have completed and submitted my test.");
    confirmCheck.setTextColor(Color.parseColor("#0A192F"));
    confirmCheck.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
    confirmCheck.setPadding(dpToPx(8), dpToPx(10), dpToPx(8), dpToPx(10));
    confirmCheck.setBackground(makeRoundedBg(Color.parseColor("#F8FAFC"), 10, Color.parseColor("#E2E8F0"), 1));
    LinearLayout.LayoutParams chkLp = new LinearLayout.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.WRAP_CONTENT
    );
    chkLp.bottomMargin = dpToPx(14);
    confirmCheck.setLayoutParams(chkLp);
    submitCard.addView(confirmCheck);

    LinearLayout subActions = new LinearLayout(this);
    subActions.setOrientation(LinearLayout.HORIZONTAL);
    subActions.setLayoutParams(new LinearLayout.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.WRAP_CONTENT
    ));

    Button continueBtn = new Button(this);
    continueBtn.setText("Continue Test");
    continueBtn.setAllCaps(false);
    continueBtn.setTextColor(Color.parseColor("#334155"));
    continueBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
    continueBtn.setTypeface(Typeface.DEFAULT_BOLD);
    continueBtn.setBackground(makeRoundedBg(Color.parseColor("#F1F5F9"), 10, 0, 0));
    LinearLayout.LayoutParams contLp = new LinearLayout.LayoutParams(0, dpToPx(42), 1f);
    contLp.setMarginEnd(dpToPx(8));
    continueBtn.setLayoutParams(contLp);
    continueBtn.setOnClickListener(v -> submitOverlay.setVisibility(View.GONE));
    subActions.addView(continueBtn);

    final Button confirmReturnBtn = new Button(this);
    confirmReturnBtn.setText("Submit & Return");
    confirmReturnBtn.setAllCaps(false);
    confirmReturnBtn.setTextColor(Color.parseColor("#FBBF24"));
    confirmReturnBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
    confirmReturnBtn.setTypeface(Typeface.DEFAULT_BOLD);
    confirmReturnBtn.setBackground(makeRoundedBg(Color.parseColor("#0A192F"), 10, 0, 0));
    confirmReturnBtn.setEnabled(false);
    confirmReturnBtn.setAlpha(0.45f);
    confirmReturnBtn.setLayoutParams(new LinearLayout.LayoutParams(0, dpToPx(42), 1f));
    confirmCheck.setOnCheckedChangeListener((btn, checked) -> {
      confirmReturnBtn.setEnabled(checked);
      confirmReturnBtn.setAlpha(checked ? 1f : 0.45f);
    });
    confirmReturnBtn.setOnClickListener(v -> {
      if (!confirmCheck.isChecked()) return;
      long elapsedSecs = Math.max(1L, (SystemClock.elapsedRealtime() - securePortalStartedElapsedMs) / 1000L);
      String completedTestId = securePortalTestId;
      closeSecureTestPortalInternal(false);
      dispatchWebEvent(
        "window.dispatchEvent(new CustomEvent('prime-study-native-portal-submitted', { detail: { testId: "
          + JSONObject.quote(completedTestId)
          + ", timeTakenSeconds: "
          + elapsedSecs
          + " } }));"
      );
    });
    subActions.addView(confirmReturnBtn);

    submitCard.addView(subActions);
    submitOverlay.addView(submitCard);
    securePortalSubmitDialog = submitOverlay;
    bodyFrame.addView(submitOverlay);

    submitBtn.setOnClickListener(v -> {
      confirmCheck.setChecked(false);
      confirmReturnBtn.setEnabled(false);
      confirmReturnBtn.setAlpha(0.45f);
      submitOverlay.setVisibility(View.VISIBLE);
    });

    mainColumn.addView(bodyFrame);
    overlay.addView(mainColumn);
    contentRoot.addView(
      overlay,
      new FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT
      )
    );
    overlay.bringToFront();
    ViewCompat.requestApplyInsets(overlay);
    portalWeb.requestFocus(View.FOCUS_DOWN);

    securePortalHandler.removeCallbacks(securePortalTimeoutRunnable);
    securePortalHandler.postDelayed(securePortalTimeoutRunnable, 35000L);
    portalWeb.loadUrl(securePortalTargetUrl);
  }

  private void reloadSecurePortalTarget() {
    if (securePortalWebView == null || securePortalTargetUrl.isEmpty()) return;
    securePortalLoadFailed = false;
    securePortalPageReady = false;
    if (securePortalErrorPanel != null) {
      securePortalErrorPanel.setVisibility(View.GONE);
    }
    if (securePortalLoadingPanel != null) {
      securePortalLoadingPanel.setVisibility(View.VISIBLE);
    }
    if (securePortalHeaderSubmitBtn != null) {
      securePortalHeaderSubmitBtn.setVisibility(View.VISIBLE);
    }
    if (securePortalHeaderBackBtn != null) {
      securePortalHeaderBackBtn.setVisibility(View.GONE);
    }
    securePortalHandler.removeCallbacks(securePortalTimeoutRunnable);
    securePortalHandler.postDelayed(securePortalTimeoutRunnable, 35000L);
    securePortalWebView.loadUrl(securePortalTargetUrl);
  }

  private void showSecurePortalErrorState() {
    securePortalLoadFailed = true;
    securePortalPageReady = false;
    securePortalHandler.removeCallbacks(securePortalTimeoutRunnable);
    if (securePortalWebView != null) {
      try {
        securePortalWebView.loadData("<!doctype html><html><body style=\"background:#f8fafc;\"></body></html>", "text/html", "UTF-8");
      } catch (Exception ignored) {
        // ignore WebView cleanup error
      }
    }
    if (securePortalLoadingPanel != null) {
      securePortalLoadingPanel.setVisibility(View.GONE);
    }
    if (securePortalSubmitDialog != null) {
      securePortalSubmitDialog.setVisibility(View.GONE);
    }
    if (securePortalErrorPanel != null) {
      securePortalErrorPanel.setVisibility(View.VISIBLE);
    }
    if (securePortalHeaderSubmitBtn != null) {
      securePortalHeaderSubmitBtn.setVisibility(View.GONE);
    }
    if (securePortalHeaderBackBtn != null) {
      securePortalHeaderBackBtn.setVisibility(View.VISIBLE);
    }
    dispatchWebEvent("window.dispatchEvent(new CustomEvent('prime-study-native-portal-error'));");
  }

  private void destroySecurePortalWebViewOnly() {
    if (securePortalWebView != null) {
      try {
        securePortalWebView.stopLoading();
        securePortalWebView.loadUrl("about:blank");
        securePortalWebView.removeAllViews();
        ViewGroup parent = (ViewGroup) securePortalWebView.getParent();
        if (parent != null) {
          parent.removeView(securePortalWebView);
        }
        securePortalWebView.destroy();
      } catch (Exception ignored) {
        // ignore teardown errors
      }
      securePortalWebView = null;
    }
  }

  private void closeSecureTestPortalInternal(boolean notifyCancelled) {
    securePortalHandler.removeCallbacks(securePortalTimeoutRunnable);
    destroySecurePortalWebViewOnly();
    if (securePortalOverlay != null) {
      ViewGroup parent = (ViewGroup) securePortalOverlay.getParent();
      if (parent != null) {
        parent.removeView(securePortalOverlay);
      }
      securePortalOverlay = null;
    }
    securePortalLoadingPanel = null;
    securePortalErrorPanel = null;
    securePortalSubmitDialog = null;
    securePortalHeaderSubmitBtn = null;
    securePortalHeaderBackBtn = null;
    securePortalTargetUrl = "";
    securePortalOriginHost = "";
    securePortalTestId = "";
    securePortalLoadFailed = false;
    securePortalPageReady = false;

    Window window = getWindow();
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      WindowManager.LayoutParams lp = window.getAttributes();
      lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
      window.setAttributes(lp);
    }
    WindowCompat.setDecorFitsSystemWindows(window, true);
    setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
    WindowInsetsControllerCompat insetsController = WindowCompat.getInsetsController(window, window.getDecorView());
    if (insetsController != null) {
      insetsController.show(WindowInsetsCompat.Type.systemBars());
    }
    applySystemBarColors();

    if (notifyCancelled) {
      dispatchWebEvent("window.dispatchEvent(new CustomEvent('prime-study-native-portal-closed'));");
    }
  }
}
