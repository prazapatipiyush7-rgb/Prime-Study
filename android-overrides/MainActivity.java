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
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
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
          nm.createNotificationChannel(channel);
        }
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

  private void openExternalUrl(String rawUrl) {
    if (!isSafeHttpUrl(rawUrl)) return;
    try {
      Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl.trim()));
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      startActivity(intent);
    } catch (Exception e) {
      Toast.makeText(this, "Unable to open browser for download.", Toast.LENGTH_SHORT).show();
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

    getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
      @Override
      public void handleOnBackPressed() {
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
      if (isImmersiveFullscreen) {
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
}
