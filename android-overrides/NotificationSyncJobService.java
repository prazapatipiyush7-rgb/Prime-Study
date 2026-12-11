package edu.primestudy.class10.v2;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public class NotificationSyncJobService extends JobService {
  public static final int JOB_ID = 7042;
  public static final int ALARM_REQUEST_CODE = 7043;
  public static final String ACTION_NOTIFICATION_POLL = "edu.primestudy.class10.v2.ACTION_NOTIFICATION_POLL";
  public static final String PREFS_NAME = "prime_study_native_prefs";
  public static final String KEY_SEEN_NOTIF_IDS = "seen_notif_ids_v1";
  public static final String KEY_ACTIVE_USER_ID = "active_user_id_v1";
  public static final String KEY_BATCH_API_URL = "batch_api_url_v1";
  public static final String KEY_SUPABASE_API_KEY = "supabase_api_key_v1";
  public static final String NOTIF_CHANNEL_ID = "prime_study_alerts";
  public static final String NOTIF_CHANNEL_NAME = "Prime Study Alerts";
  private static final long ALARM_INTERVAL_MS = 90L * 1000L;
  private static final String DEFAULT_BATCH_API_URL =
    "https://hpcjpczhqjsmygjuexzq.supabase.co/functions/v1/batch-api";
  private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

  public static void schedulePeriodicAlarm(Context context) {
    if (context == null) return;
    try {
      Context appContext = context.getApplicationContext();
      AlarmManager am = (AlarmManager) appContext.getSystemService(Context.ALARM_SERVICE);
      if (am == null) return;

      Intent alarmIntent = new Intent(appContext, NotificationAlarmReceiver.class);
      alarmIntent.setAction(ACTION_NOTIFICATION_POLL);
      int flags = PendingIntent.FLAG_UPDATE_CURRENT;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        flags |= PendingIntent.FLAG_IMMUTABLE;
      }
      PendingIntent pendingIntent = PendingIntent.getBroadcast(appContext, ALARM_REQUEST_CODE, alarmIntent, flags);
      long triggerAt = SystemClock.elapsedRealtime() + ALARM_INTERVAL_MS;

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        if (am.canScheduleExactAlarms()) {
          try {
            am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pendingIntent);
            return;
          } catch (SecurityException ignored) {
            // fall back to inexact allow-while-idle alarm
          }
        }
        am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pendingIntent);
      } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        try {
          am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pendingIntent);
        } catch (SecurityException ignored) {
          am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pendingIntent);
        }
      } else {
        am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pendingIntent);
      }
    } catch (Exception ignored) {
      // ignore alarm scheduling restriction
    }
  }

  public static void schedulePeriodicSync(Context context) {
    if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) return;
    try {
      JobScheduler scheduler = (JobScheduler) context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
      if (scheduler != null) {
        boolean alreadyPending = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
          alreadyPending = scheduler.getPendingJob(JOB_ID) != null;
        }
        if (!alreadyPending) {
          ComponentName component = new ComponentName(context, NotificationSyncJobService.class);
          JobInfo.Builder builder = new JobInfo.Builder(JOB_ID, component)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPersisted(true);
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            builder.setPeriodic(15L * 60L * 1000L, 5L * 60L * 1000L);
          } else {
            builder.setPeriodic(15L * 60L * 1000L);
          }
          scheduler.schedule(builder.build());
        }
      }
    } catch (Exception ignored) {
      // ignore scheduler restriction on specific OEM ROMs
    }
    schedulePeriodicAlarm(context);
  }

  public static void syncNowInBackground(final Context context) {
    if (context == null) return;
    final Context appContext = context.getApplicationContext();
    EXECUTOR.execute(() -> pollAndDispatchNotifications(appContext));
  }

  public static synchronized void markNotificationIdSeen(Context context, String notifId) {
    if (context == null || notifId == null || notifId.trim().isEmpty()) return;
    SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
    Set<String> existing = prefs.getStringSet(KEY_SEEN_NOTIF_IDS, null);
    Set<String> next = existing != null ? new HashSet<>(existing) : new HashSet<>();
    next.add(notifId.trim());
    if (next.size() > 300) {
      List<String> trimmed = new ArrayList<>(next);
      next = new HashSet<>(trimmed.subList(trimmed.size() - 250, trimmed.size()));
    }
    prefs.edit().putStringSet(KEY_SEEN_NOTIF_IDS, next).apply();
  }

  private static boolean canPostNotifications(Context context) {
    if (Build.VERSION.SDK_INT >= 33) {
      if (
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
          != PackageManager.PERMISSION_GRANTED
      ) {
        return false;
      }
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null && !nm.areNotificationsEnabled()) {
        return false;
      }
    }
    return true;
  }

  private static void ensureNotificationChannel(Context context) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm != null && nm.getNotificationChannel(NOTIF_CHANNEL_ID) == null) {
        NotificationChannel channel = new NotificationChannel(
          NOTIF_CHANNEL_ID,
          NOTIF_CHANNEL_NAME,
          NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Live classes, test schedules, broadcasts, and study updates from Prime Study.");
        channel.enableLights(true);
        channel.enableVibration(true);
        channel.setShowBadge(true);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(channel);
      }
    }
  }

  public static synchronized void pollAndDispatchNotifications(Context context) {
    if (context == null || !canPostNotifications(context)) return;

    PowerManager.WakeLock wakeLock = null;
    HttpURLConnection conn = null;
    try {
      PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
      if (pm != null) {
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "PrimeStudy:NotificationPoll");
        wakeLock.setReferenceCounted(false);
        wakeLock.acquire(20L * 1000L);
      }

      SharedPreferences configPrefs = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
      String configuredUrl = configPrefs.getString(KEY_BATCH_API_URL, DEFAULT_BATCH_API_URL);
      String targetUrl = (configuredUrl != null && !configuredUrl.trim().isEmpty())
        ? configuredUrl.trim()
        : DEFAULT_BATCH_API_URL;
      String configuredApiKey = configPrefs.getString(KEY_SUPABASE_API_KEY, "");
      if (configuredApiKey == null) configuredApiKey = "";
      configuredApiKey = configuredApiKey.trim();

      URL url = new URL(targetUrl);
      conn = (HttpURLConnection) url.openConnection();
      conn.setRequestMethod("POST");
      conn.setConnectTimeout(10000);
      conn.setReadTimeout(12000);
      conn.setDoOutput(true);
      conn.setRequestProperty("Content-Type", "application/json");
      conn.setRequestProperty("Accept", "application/json");
      if (!configuredApiKey.isEmpty()) {
        conn.setRequestProperty("apikey", configuredApiKey);
        conn.setRequestProperty("Authorization", "Bearer " + configuredApiKey);
      }

      byte[] bodyBytes = "{\"action\":\"pull\"}".getBytes(StandardCharsets.UTF_8);
      try (OutputStream os = conn.getOutputStream()) {
        os.write(bodyBytes);
        os.flush();
      }

      if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) {
        return;
      }

      StringBuilder sb = new StringBuilder();
      try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
        String line;
        while ((line = br.readLine()) != null) {
          sb.append(line);
        }
      }

      JSONObject root = new JSONObject(sb.toString());
      JSONArray notifs = root.optJSONArray("notifications");
      if (notifs == null || notifs.length() == 0) return;

      SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
      String activeUserId = prefs.getString(KEY_ACTIVE_USER_ID, "");
      if (activeUserId == null) activeUserId = "";
      activeUserId = activeUserId.trim();

      Set<String> seenPrev = prefs.getStringSet(KEY_SEEN_NOTIF_IDS, null);
      Set<String> seenSet = seenPrev != null ? new HashSet<>(seenPrev) : new HashSet<>();

      List<JSONObject> toDeliver = new ArrayList<>();
      for (int i = 0; i < notifs.length(); i++) {
        JSONObject item = notifs.optJSONObject(i);
        if (item == null) continue;
        String id = item.optString("id", "").trim();
        if (id.isEmpty() || seenSet.contains(id)) continue;

        String type = item.optString("type", "").trim();
        if (
          "student_activity_sync".equals(type) ||
          "entity_meta_sync".equals(type) ||
          "support_ticket_sync".equals(type) ||
          id.startsWith("stu_act_") ||
          id.startsWith("meta_") ||
          id.startsWith("tkt_sync_")
        ) {
          continue;
        }

        String targetUser = item.isNull("user_id") ? "" : item.optString("user_id", "").trim();
        if (!targetUser.isEmpty() && !"null".equalsIgnoreCase(targetUser)) {
          if (activeUserId.isEmpty() || !activeUserId.equals(targetUser)) {
            continue;
          }
        }

        toDeliver.add(item);
      }

      if (toDeliver.isEmpty()) return;

      Collections.sort(toDeliver, (a, b) -> {
        String ca = a.optString("created_at", "");
        String cb = b.optString("created_at", "");
        return cb.compareTo(ca);
      });

      int delivered = 0;
      for (JSONObject item : toDeliver) {
        String id = item.optString("id", "").trim();
        seenSet.add(id);
        if (delivered < 5) {
          String title = item.optString("title", "Prime Study").trim();
          String message = item.optString("message", "").trim();
          String targetScreen = item.optString("target_screen", "home").trim();
          String targetId = item.optString("target_id", "").trim();
          postTrayNotification(context, id, title, message, targetScreen, targetId);
          delivered++;
        }
      }

      if (seenSet.size() > 300) {
        List<String> list = new ArrayList<>(seenSet);
        seenSet = new HashSet<>(list.subList(list.size() - 250, list.size()));
      }
      prefs.edit().putStringSet(KEY_SEEN_NOTIF_IDS, seenSet).apply();
    } catch (Exception ignored) {
      // non-fatal network/parse skip
    } finally {
      if (conn != null) {
        conn.disconnect();
      }
      if (wakeLock != null && wakeLock.isHeld()) {
        try {
          wakeLock.release();
        } catch (Exception ignored) {
          // ignore wake lock release error
        }
      }
    }
  }

  public static void postTrayNotification(
    Context context,
    String notificationKey,
    String title,
    String body,
    String targetScreen,
    String targetId
  ) {
    if (context == null || !canPostNotifications(context)) return;
    ensureNotificationChannel(context);

    String safeTitle = (title != null && !title.trim().isEmpty()) ? title.trim() : "Prime Study";
    String safeBody = (body != null) ? body.trim() : "";

    Intent launchIntent = new Intent(context, MainActivity.class);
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

    int notifId = (notificationKey != null && !notificationKey.isEmpty())
      ? ((notificationKey.hashCode() & 0x7fffffff) + 1000)
      : ((int) (System.currentTimeMillis() & 0x7fffffff) + 1000);

    PendingIntent contentIntent = PendingIntent.getActivity(context, notifId, launchIntent, pendingFlags);
    int smallIcon = context.getApplicationInfo().icon != 0
      ? context.getApplicationInfo().icon
      : android.R.drawable.ic_dialog_info;

    NotificationCompat.Builder builder = new NotificationCompat.Builder(context, NOTIF_CHANNEL_ID)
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

    NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
    if (nm != null) {
      nm.notify(notifId, builder.build());
    }
  }

  @Override
  public boolean onStartJob(final JobParameters params) {
    final Context appContext = getApplicationContext();
    EXECUTOR.execute(() -> {
      try {
        schedulePeriodicAlarm(appContext);
        pollAndDispatchNotifications(appContext);
      } finally {
        jobFinished(params, false);
      }
    });
    return true;
  }

  @Override
  public boolean onStopJob(JobParameters params) {
    return true;
  }
}
