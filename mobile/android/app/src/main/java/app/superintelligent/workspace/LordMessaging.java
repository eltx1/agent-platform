package app.superintelligent.workspace;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

public final class LordMessaging extends FirebaseMessagingService {
    @Override public void onMessageReceived(RemoteMessage message) {
        RemoteMessage.Notification notice=message.getNotification();
        if (notice==null || !AppPolicy.alerts(this)) return;
        Intent intent=new Intent(this,WorkspaceActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent open=PendingIntent.getActivity(this,0,intent,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        Notification notification=new Notification.Builder(this,AppPolicy.CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(notice.getTitle()==null?"Lord AI":notice.getTitle())
            .setContentText(notice.getBody()).setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(open).setAutoCancel(true).build();
        getSystemService(NotificationManager.class).notify((int)System.currentTimeMillis(),notification);
    }
}
