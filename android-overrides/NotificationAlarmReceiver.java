package edu.primestudy.class10.v2;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class NotificationAlarmReceiver extends BroadcastReceiver {
  private static final ExecutorService RECEIVER_EXECUTOR = Executors.newSingleThreadExecutor();

  @Override
  public void onReceive(final Context context, final Intent intent) {
    if (context == null) return;
    final Context appContext = context.getApplicationContext();
    final PendingResult pendingResult = goAsync();
    RECEIVER_EXECUTOR.execute(() -> {
      try {
        NotificationSyncJobService.schedulePeriodicSync(appContext);
        NotificationSyncJobService.schedulePeriodicAlarm(appContext);
        NotificationSyncJobService.pollAndDispatchNotifications(appContext);
      } catch (Exception ignored) {
        // non-fatal receiver failure
      } finally {
        if (pendingResult != null) {
          pendingResult.finish();
        }
      }
    });
  }
}
