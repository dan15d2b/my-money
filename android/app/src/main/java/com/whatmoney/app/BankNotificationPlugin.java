package com.whatmoney.app;

import android.content.ComponentName;
import android.content.Intent;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "BankNotification")
public class BankNotificationPlugin extends Plugin {

    private static volatile BankNotificationPlugin activeInstance;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    public static boolean emitLiveNotification(JSONObject item) {
        BankNotificationPlugin instance = activeInstance;
        if (instance == null || !instance.hasListeners("bankNotificationReceived")) {
            return false;
        }
        try {
            JSObject payload = new JSObject();
            payload.put("packageName", item.optString("packageName", ""));
            payload.put("title", item.optString("title", ""));
            payload.put("text", item.optString("text", ""));
            payload.put("postTime", item.optLong("postTime", System.currentTimeMillis()));
            instance.notifyListeners("bankNotificationReceived", payload);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void isPermissionGranted(PluginCall call) {
        boolean granted = checkListenerEnabled();
        JSObject res = new JSObject();
        res.put("granted", granted);
        call.resolve(res);
    }

    @PluginMethod
    public void openPermissionSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject res = new JSObject();
            res.put("opened", true);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Não foi possível abrir as configurações de notificação do Android.", e);
        }
    }

    @PluginMethod
    public void drainPendingNotifications(PluginCall call) {
        JSONArray queued = BankNotificationListenerService.drainQueue(getContext());
        JSArray out = new JSArray();
        for (int i = 0; i < queued.length(); i++) {
            JSONObject obj = queued.optJSONObject(i);
            if (obj != null) {
                JSObject jsObj = new JSObject();
                jsObj.put("packageName", obj.optString("packageName", ""));
                jsObj.put("title", obj.optString("title", ""));
                jsObj.put("text", obj.optString("text", ""));
                jsObj.put("postTime", obj.optLong("postTime", System.currentTimeMillis()));
                out.put(jsObj);
            }
        }
        JSObject res = new JSObject();
        res.put("items", out);
        call.resolve(res);
    }

    private boolean checkListenerEnabled() {
        String flat = Settings.Secure.getString(
            getContext().getContentResolver(),
            "enabled_notification_listeners"
        );
        if (flat == null || flat.isEmpty()) return false;
        String targetPkg = getContext().getPackageName();
        String[] names = flat.split(":");
        for (String name : names) {
            ComponentName cn = ComponentName.unflattenFromString(name);
            if (cn != null && targetPkg.equals(cn.getPackageName())) {
                return true;
            }
        }
        return false;
    }
}
