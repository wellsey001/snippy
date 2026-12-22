package com.wellsey001.snippy;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

// Takes photos and clips shared from other apps (Glimpse, or any share sheet) and hands them to the page.
@CapacitorPlugin(name = "SharedIn")
public class SharedInPlugin extends Plugin {
    private final List<JSObject> waiting = new ArrayList<>();
    // 'Member Berries (and anything else) can ask for the files to go straight into AutoCut, with a title.
    private volatile boolean autoCut = false;
    private volatile String title = "";

    @Override
    public void load() {
        File[] old = folder().listFiles();
        if (old != null) for (File f : old) f.delete();
        receive(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        receive(intent);
    }

    private File folder() { return new File(getContext().getCacheDir(), "shared-in"); }

    @SuppressWarnings("deprecation")
    private void receive(Intent intent) {
        if (intent == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            List<Uri> many = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (many != null) uris.addAll(many);
        } else return;
        autoCut = intent.getBooleanExtra("com.wellsey001.snippy.extra.AUTOCUT", false);
        String t = intent.getStringExtra("com.wellsey001.snippy.extra.TITLE");
        title = t == null ? "" : t.replaceAll("[\\p{Cntrl}\"]", "").trim();
        if (title.length() > 60) title = title.substring(0, 60);
        intent.setAction(Intent.ACTION_MAIN);      // so the same files don't arrive again
        new Thread(() -> {
            folder().mkdirs();
            int n = 0;
            for (Uri u : uris) {
                if (n == 120) break;
                // Only files another app has handed over, never this app's own
                if (!"content".equals(u.getScheme()) || u.getAuthority() == null || u.getAuthority().contains(getContext().getPackageName())) continue;
                try {
                    String name = name(u), type = getContext().getContentResolver().getType(u);
                    File to = new File(folder(), System.nanoTime() + "-" + (n++));
                    try (InputStream in = getContext().getContentResolver().openInputStream(u); OutputStream out = new FileOutputStream(to)) {
                        byte[] b = new byte[1 << 16];
                        for (int r; (r = in.read(b)) > 0; ) out.write(b, 0, r);
                    }
                    synchronized (waiting) {
                        waiting.add(new JSObject().put("path", Uri.fromFile(to).toString()).put("name", name).put("type", type == null ? "" : type));
                    }
                } catch (Exception e) {
                    // That one can't be read; carry on with the rest
                }
            }
            notifyListeners("files", new JSObject(), true);
        }).start();
    }

    private String name(Uri u) {
        try (Cursor c = getContext().getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
        } catch (Exception ignored) {
        }
        return "Shared file";
    }

    // The files waiting to be opened. Each is only handed over once.
    @PluginMethod
    public void take(PluginCall call) {
        JSArray files = new JSArray();
        synchronized (waiting) {
            for (JSObject f : waiting) files.put(f);
            waiting.clear();
        }
        call.resolve(new JSObject().put("files", files).put("autocut", autoCut).put("title", title));
        autoCut = false;
        title = "";
    }

    @PluginMethod
    public void done(PluginCall call) {
        File[] old = folder().listFiles();
        if (old != null) for (File f : old) f.delete();
        call.resolve();
    }
}
