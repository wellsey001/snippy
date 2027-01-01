package com.wellsey001.snippy;

import android.net.Uri;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;

// Converts files the page can't open (see Converter), inside the app's own cache folder.
@CapacitorPlugin(name = "Convert")
public class ConvertPlugin extends Plugin {
    private final Converter converter = new Converter();
    private PluginCall current;

    @PluginMethod
    public void run(PluginCall call) {
        String path = call.getString("path");
        String kind = call.getString("kind", "video");
        try {
            File in = new File(Uri.parse(path).getPath());
            if (!in.getCanonicalPath().startsWith(getContext().getCacheDir().getCanonicalPath() + File.separator)) { call.reject("Not one of Snippy's files"); return; }
            File out = new File(in.getParentFile(), in.getName() + ("image".equals(kind) ? ".jpg" : ".mp4"));
            if ("image".equals(kind)) {
                new Thread(() -> {
                    try { Converter.picture(in, out); call.resolve(new JSObject().put("uri", Uri.fromFile(out).toString())); }
                    catch (Throwable e) { call.reject(String.valueOf(e.getMessage())); }
                }).start();
                return;
            }
            current = call;
            converter.video(getContext(), in, out, "audio".equals(kind), (p) -> notifyListeners("progress", new JSObject().put("percent", p)), new Converter.Done() {
                @Override public void ok() { if (current == call) current = null; call.resolve(new JSObject().put("uri", Uri.fromFile(out).toString())); }
                @Override public void failed(String why) { if (current == call) current = null; out.delete(); call.reject(why); }
            });
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        converter.cancel();
        if (current != null) { PluginCall c = current; current = null; c.reject("cancelled"); }
        call.resolve();
    }
}
