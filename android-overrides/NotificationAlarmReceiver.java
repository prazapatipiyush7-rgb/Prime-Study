package edu.primestudy.class10.v2;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.PowerManager;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class NotificationAlarmReceiver extends BroadcastReceiver {
  private static final ExecutorService RECEIVER_EXECUTOR = Executors.newSingleThreadExecutor();

  @Override
  public void onReceive(final Context context, final Intent intent) {
    if (context == null) return;
    final Context appContext = context.getApplicationContext();

    PowerManager.WakeLock wakeLock = null;
    try {
      PowerManager pm = (PowerManager) appContext.getSystemService(Context.POWER_SERVICE);
      if (pm != null) {
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "PrimeStudy:AlarmReceiverWake");
        wakeLock.setReferenceCounted(false);
        wakeLock.acquire(25L * 1000L);
      }
    } catch (Exception ignored) {
      wakeLock = null;
    }

    final PowerManager.WakeLock heldWakeLock = wakeLock;
    final PendingResult pendingResult = goAsync();
    RECEIVER_EXECUTOR.execute(() -> {
      try {
        NotificationSyncJobService.schedulePeriodicAlarm(appContext);
        NotificationSyncJobService.schedulePeriodicSync(appContext);
        NotificationSyncJobService.pollAndDispatchNotifications(appContext);
      } catch (Exception ignored) {
        // non-fatal receiver failure
      } finally {
        if (heldWakeLock != null && heldWakeLock.isHeld()) {
          try {
            heldWakeLock.release();
          } catch (Exception ignored) {
            // ignore wake lock release error
          }
        }
        if (pendingResult != null) {
          pendingResult.finish();
        }
      }
    });
  }
}
