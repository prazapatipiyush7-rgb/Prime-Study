package edu.primestudy.class10;

import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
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
