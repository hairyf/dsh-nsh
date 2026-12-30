package dev.dshnsh;

import android.app.Notification;
import android.app.KeyguardManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import org.json.JSONArray;
import org.json.JSONObject;

/** DSH Go chat actions and DS Bot Live Updates, sharing NSH's launch intent. */
public final class Notices {
    private static final String LIVE = "dsh.live";
    private static final String URGENT = "dsh.requests";
    private static final String REPLIES = "dsh.replies";

    private static PendingIntent open(Context app, String id) {
        Intent launch = app.getPackageManager().getLaunchIntentForPackage(app.getPackageName());
        if (launch == null) return null;
        launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        launch.putExtra("com.longbridge.nsh.NOTIFICATION", id);
        launch.setData(new Uri.Builder().scheme("dsh-notification").authority("open").appendPath(id).build());
        return PendingIntent.getActivity(app, 0, launch, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    public static boolean post(Context app, String json) throws Exception {
        JSONObject notice = new JSONObject(json);
        NotificationManager manager = app.getSystemService(NotificationManager.class);
        boolean live = notice.optBoolean("live");
        String id = notice.optString("id");
        String tag = live ? LIVE : id;
        if (notice.optBoolean("close")) {
            manager.cancel(tag, 1);
            return true;
        }
        if (!manager.areNotificationsEnabled()) return false;
        boolean urgent = notice.optBoolean("urgent");
        String channel = live ? LIVE : urgent ? URGENT : REPLIES;
        int importance = live ? NotificationManager.IMPORTANCE_DEFAULT : urgent ? NotificationManager.IMPORTANCE_HIGH : NotificationManager.IMPORTANCE_DEFAULT;
        NotificationChannel group = new NotificationChannel(channel, notice.getString("channel"), importance);
        if (live) {
            group.setSound(null, null);
            group.enableVibration(false);
        }
        manager.createNotificationChannel(group);
        if (manager.getNotificationChannel(channel).getImportance() == NotificationManager.IMPORTANCE_NONE) return true;
        int icon = app.getApplicationInfo().icon;
        if (icon == 0) icon = android.R.drawable.ic_dialog_info;
        boolean locked = app.getSystemService(KeyguardManager.class).isDeviceLocked();
        String body = notice.getString(locked ? "publicText" : "body");
        Notification.Builder builder = new Notification.Builder(app, channel)
            .setSmallIcon(icon).setContentTitle(locked ? "DSH NSH" : notice.getString("title")).setContentText(body)
            .setContentIntent(open(app, id)).setAutoCancel(!live)
            .setStyle(new Notification.BigTextStyle().bigText(body))
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(new Notification.Builder(app, channel).setSmallIcon(icon)
                .setContentTitle("DSH NSH").setContentText(notice.getString("publicText")).build());
        if (live) {
            boolean running = "running".equals(notice.getString("kind"));
            boolean ongoing = running || "waiting".equals(notice.getString("kind"));
            builder.setOngoing(ongoing).setOnlyAlertOnce(true).setTimeoutAfter(ongoing ? 300000 : 15000)
                .setCategory(Notification.CATEGORY_PROGRESS);
            long since = notice.optLong("sinceMs");
            if (running && since > 0) builder.setWhen(since).setUsesChronometer(true);
            int more = notice.optInt("badgeCount");
            if (more > 0) builder.setSubText("+" + more);
            if (Build.VERSION.SDK_INT >= 36 && ongoing && manager.canPostPromotedNotifications()) {
                builder.setShortCriticalText(notice.optString("chip"));
                builder.getExtras().putBoolean("android.requestPromotedOngoing", true);
            }
            if (ongoing) focus(app, builder, notice, icon);
        } else {
            builder.setCategory(urgent ? Notification.CATEGORY_REMINDER : Notification.CATEGORY_MESSAGE);
        }
        JSONArray actions = notice.optJSONArray("actions");
        boolean canAuthenticate = !locked || Build.VERSION.SDK_INT >= 31;
        for (int i = 0; canAuthenticate && actions != null && i < actions.length(); i++) {
            JSONObject item = actions.getJSONObject(i);
            Notification.Action.Builder action = new Notification.Action.Builder(null, item.getString("label"), open(app, item.getString("id")));
            if (Build.VERSION.SDK_INT >= 31) action.setAuthenticationRequired(true);
            builder.addAction(action.build());
        }
        manager.notify(tag, 1, builder.build());
        return true;
    }

    // HyperOS Focus v2, from DS Bot e818174. Use only public text, even if
    // the device locks after SystemUI has received the extra.
    private static void focus(Context app, Notification.Builder builder, JSONObject data, int icon) {
        try {
            if (Settings.System.getInt(app.getContentResolver(), "notification_focus_protocol", 0) < 1) return;
            Bundle request = new Bundle();
            request.putString("package", app.getPackageName());
            Bundle grant = app.getContentResolver().call(Uri.parse("content://miui.statusbar.notification.public"), "canShowFocus", null, request);
            if (grant == null || !grant.getBoolean("canShowFocus")) return;
            String word = data.optString("focusChip", data.optString("chip"));
            String key = "miui.focus.pic_icon";
            JSONObject picture = new JSONObject().put("type", 1).put("pic", key);
            JSONObject left = new JSONObject().put("type", 1).put("picInfo", picture).put("textInfo", new JSONObject().put("title", word));
            JSONObject island = new JSONObject().put("islandProperty", 1)
                .put("bigIslandArea", new JSONObject().put("imageTextInfoLeft", left))
                .put("smallIslandArea", new JSONObject().put("picInfo", picture));
            JSONObject params = new JSONObject().put("protocol", 1).put("business", "dsh_live").put("updatable", true)
                .put("enableFloat", false).put("ticker", word).put("aodTitle", word).put("param_island", island)
                .put("baseInfo", new JSONObject().put("type", 2).put("title", "DSH NSH").put("content", data.optString("publicText")));
            Bundle pictures = new Bundle();
            pictures.putParcelable(key, Icon.createWithResource(app, icon));
            Bundle extras = new Bundle();
            extras.putString("miui.focus.param", new JSONObject().put("param_v2", params).toString());
            extras.putBundle("miui.focus.pics", pictures);
            builder.addExtras(extras);
        } catch (Exception unavailable) {
            // Vendor support is optional. Keep the standard live update.
        }
    }
}
