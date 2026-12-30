package com.wellsey001.snippy;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Keeps a long job (AutoCut, export, captions) running when Snippy is minimised or the screen goes off:
// a foreground service with a progress notification keeps the app alive, and the main activity keeps
// the page treating itself as on screen, so videos keep decoding.
@CapacitorPlugin(name = "KeepAwake")
public class KeepAwakePlugin extends Plugin {
    static volatile boolean active = false;

    @PluginMethod
    public void start(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getContext().checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            getActivity().requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 71);
        }
        active = true;
        Intent i = new Intent(getContext(), WorkService.class)
            .setAction(WorkService.START)
            .putExtra("title", call.getString("title", "Snippy"))
            .putExtra("text", call.getString("text", ""));
        try {
            if (Build.VERSION.SDK_INT >= 26) getContext().startForegroundService(i); else getContext().startService(i);
        } catch (Exception e) {
            // Android can refuse while the app is in the background; the job still runs while on screen
        }
        call.resolve();
    }

    @PluginMethod
    public void update(PluginCall call) {
        if (!active) { call.resolve(); return; }
        Intent i = new Intent(getContext(), WorkService.class)
            .setAction(WorkService.UPDATE)
            .putExtra("text", call.getString("text", ""))
            .putExtra("progress", call.getDouble("progress", -1.0));
        try { getContext().startService(i); } catch (Exception ignored) { }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        active = false;
        Intent i = new Intent(getContext(), WorkService.class).setAction(WorkService.STOP)
            .putExtra("done", call.getString("done", ""));
        try { getContext().startService(i); } catch (Exception ignored) { }
        call.resolve();
    }

    /** The page has been drawn: Android's opening picture can go. Says how far the page's middle is from the screen's. */
    @PluginMethod
    public void drawn(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            JSObject r = new JSObject();
            try {
                android.view.View w = getBridge().getWebView();
                android.view.View all = getActivity().getWindow().getDecorView();
                int[] at = new int[2];
                w.getLocationInWindow(at);
                float dp = getActivity().getResources().getDisplayMetrics().density;
                r.put("shift", (all.getHeight() / 2.0 - (at[1] + w.getHeight() / 2.0)) / dp);
            } catch (Exception e) { /* it starts in the middle of the page */ }
            MainActivity.drawn = true;
            call.resolve(r);
        });
    }

    /** Filming a wide video: the screen turns sideways with the phone, then back to upright. */
    @PluginMethod
    public void turn(PluginCall call) {
        boolean wide = Boolean.TRUE.equals(call.getBoolean("wide", false));
        getActivity().runOnUiThread(() -> getActivity().setRequestedOrientation(wide
            ? android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            : android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT));
        call.resolve();
    }

    /** Did the job end while Snippy wasn't on screen? Then the page says so with a notification. */
    @PluginMethod
    public void visible(PluginCall call) {
        call.resolve(new JSObject().put("visible", MainActivity.onScreen));
    }
}
