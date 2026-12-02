package edu.primestudy.class10;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

public class MainActivity extends BridgeActivity {
  private View customView;
  private WebChromeClient.CustomViewCallback customViewCallback;
  private boolean isImmersiveFullscreen = false;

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
      runOnUiThread(() -> startNativeDownload(rawUrl, rawFileName, null, "application/vnd.android.package-archive"));
    }

    @JavascriptInterface
    public void openInBrowser(final String rawUrl) {
      runOnUiThread(() -> openExternalUrl(rawUrl));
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

  private void startNativeDownload(String rawUrl, String suggestedFileName, String contentDisposition, String mimeType) {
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
    String safeFileName = guessedName.replaceAll("[^a-zA-Z0-9._-]", "_");
    if (safeFileName.isEmpty()) {
      safeFileName = "PrimeStudy.apk";
    }
    if (resolvedMime.contains("android.package-archive") && !safeFileName.toLowerCase().endsWith(".apk")) {
      safeFileName = safeFileName + ".apk";
    }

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
      request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, safeFileName);

      DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
      if (dm != null) {
        dm.enqueue(request);
        Toast.makeText(this, "Downloading " + safeFileName + " to Downloads folder...", Toast.LENGTH_LONG).show();
        return;
      }
    } catch (Exception ignored) {
      // Fall back to external browser / system download handler if DownloadManager rejects request
    }
    openExternalUrl(cleanUrl);
  }

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);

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
          startNativeDownload(url, null, contentDisposition, mimetype);
        }
      });
      webView.setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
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
