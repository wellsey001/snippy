package com.wellsey001.snippy;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.Application;
import android.app.ApplicationExitInfo;
import android.app.PendingIntent;
import android.app.UiModeManager;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Binder;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/**
 * This app's side of the link with Knock-Off: backups, the shared look, search and crash reports.
 * The same file goes in every app; what differs is in SuiteHooks.
 *
 * Only Knock-Off can use it. Every request checks that the caller is Knock-Off, signed with
 * Knock-Off's own key, so no other app can read anything through here.
 */
public final class Suite extends ContentProvider {
    private static final String HUB = "com.wellsey.knockoff";
    private static final String HUB_CERT = "612670679a1aebcd4339aecc80650edc5a401b7c8c2213b56e8b63fc2566dad6";
    static final int VERSION = 1;

    /** Files bigger than this (downloads, videos) stay out of backups. */
    private static final long MAX_FILE = 40L << 20;
    /** Web storage bigger than this is left out, apart from settings. */
    private static final long MAX_WEB = 300L << 20;
    private static final long MAX_RESTORE = 1L << 30;

    private static final List<WeakReference<Activity>> screens = new ArrayList<>();

    /** One thing found by a search. {@code open} must name this app's own activity. */
    public static final class Hit {
        final String title, detail;
        final long when;
        final Intent open;

        /** @param when its date in milliseconds, or 0 if it hasn't got one */
        public Hit(String title, String detail, long when, Intent open) {
            this.title = title;
            this.detail = detail;
            this.when = when;
            this.open = open;
        }
    }

    // ---------- starting up ----------

    /** Runs before anything else in the app, so a restored backup is in place before the app reads its settings. */
    @Override
    public boolean onCreate() {
        Context ctx = getContext();
        if (ctx == null) return false;
        catchCrashes(ctx);
        try {
            putBack(ctx);
        } catch (Exception e) {
            note(ctx, "Putting back a backup failed", e);
        }
        if (ctx.getApplicationContext() instanceof Application) watch((Application) ctx.getApplicationContext());
        else if (ctx instanceof Application) watch((Application) ctx);
        return true;
    }

    private static void watch(Application app) {
        app.registerActivityLifecycleCallbacks(new Application.ActivityLifecycleCallbacks() {
            @Override public void onActivityCreated(Activity a, Bundle b) { screens.add(new WeakReference<>(a)); }
            @Override public void onActivityDestroyed(Activity a) {
                for (int i = screens.size() - 1; i >= 0; i--) {
                    Activity s = screens.get(i).get();
                    if (s == null || s == a) screens.remove(i);
                }
            }
            @Override public void onActivityStarted(Activity a) { }
            @Override public void onActivityResumed(Activity a) { }
            @Override public void onActivityPaused(Activity a) { }
            @Override public void onActivityStopped(Activity a) { }
            @Override public void onActivitySaveInstanceState(Activity a, Bundle b) { }
        });
    }

    // ---------- who's asking ----------

    private void guard() {
        Context ctx = getContext();
        boolean ok = false;
        if (ctx != null && Build.VERSION.SDK_INT >= 28 && HUB.equals(getCallingPackage())) {
            String[] owners = ctx.getPackageManager().getPackagesForUid(Binder.getCallingUid());
            ok = owners != null && Arrays.asList(owners).contains(HUB)
                    && ctx.getPackageManager().hasSigningCertificate(HUB, bytes(HUB_CERT), PackageManager.CERT_INPUT_SHA256);
        }
        if (!ok) throw new SecurityException("Only Knock-Off can use this");
    }

    private static byte[] bytes(String hex) {
        byte[] out = new byte[hex.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
        return out;
    }

    @Override
    public Bundle call(String method, String arg, Bundle extras) {
        guard();
        Context ctx = getContext();
        long id = Binder.clearCallingIdentity();
        Bundle out = new Bundle();
        try {
            switch (method) {
                case "hello":
                    out.putInt("version", VERSION);
                    out.putBoolean("search", SuiteHooks.INSTANCE.searches());
                    break;
                case "look":
                    look(ctx, extras);
                    break;
                case "search":
                    out.putParcelableArrayList("hits", search(ctx, arg));
                    break;
                case "crashes":
                    out.putString("crashes", crashes(ctx).toString());
                    break;
                case "clearCrashes":
                    File[] old = crashDir(ctx).listFiles();
                    if (old != null) for (File f : old) f.delete();
                    mine(ctx).edit().putLong("cleared", System.currentTimeMillis()).apply();
                    break;
                case "restore":
                    out.putBoolean("ok", checkRestore(ctx));
                    // The app has to start afresh to read what's been put back
                    if (out.getBoolean("ok")) new Handler(Looper.getMainLooper()).postDelayed(() -> {
                        for (WeakReference<Activity> r : new ArrayList<>(screens)) {
                            Activity a = r.get();
                            if (a != null) a.finishAndRemoveTask();
                        }
                        android.os.Process.killProcess(android.os.Process.myPid());
                    }, 400);
                    break;
                default:
                    break;
            }
        } catch (Exception e) {
            out.putString("error", String.valueOf(e.getMessage()));
        } finally {
            Binder.restoreCallingIdentity(id);
        }
        return out;
    }

    /** "backup" can be read, and a backup can be written to "restore". */
    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        guard();
        Context ctx = getContext();
        String what = uri.getLastPathSegment();
        long id = Binder.clearCallingIdentity();
        try {
            if ("backup".equals(what) && "r".equals(mode)) {
                File f = File.createTempFile("suite", ".zip", ctx.getCacheDir());
                try {
                    pack(ctx, f);
                    // Deleted straight away: the open copy lasts only as long as Knock-Off is reading it
                    return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
                } finally {
                    f.delete();
                }
            }
            if ("restore".equals(what) && mode.startsWith("w")) {
                File f = incoming(ctx);
                f.getParentFile().mkdirs();
                return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_WRITE_ONLY
                        | ParcelFileDescriptor.MODE_CREATE | ParcelFileDescriptor.MODE_TRUNCATE);
            }
        } catch (Exception e) {
            note(ctx, "Backing up failed", e);
            throw new FileNotFoundException(String.valueOf(e.getMessage()));
        } finally {
            Binder.restoreCallingIdentity(id);
        }
        throw new FileNotFoundException(String.valueOf(uri));
    }

    // ---------- the shared look ----------

    private static SharedPreferences mine(Context ctx) {
        return ctx.getSharedPreferences("suite", Context.MODE_PRIVATE);
    }

    /** The accent colour picked in Knock-Off for every app, or 0 for this app's own. */
    public static int accent(Context ctx) {
        return mine(ctx).getInt("accent", 0);
    }

    /** A version of [colour] that reads well on a light or dark background. */
    public static int tuned(int colour, boolean dark) {
        float[] hsv = new float[3];
        android.graphics.Color.colorToHSV(colour, hsv);
        if (dark) { hsv[1] = Math.min(hsv[1], 0.55f); hsv[2] = Math.max(hsv[2], 0.95f); }
        else { hsv[1] = Math.min(1f, Math.max(hsv[1], 0.6f)); }
        int c = android.graphics.Color.HSVToColor(hsv);
        while (!dark && hsv[2] > 0.2f && contrastWithWhite(c) < 4.5) {
            hsv[2] -= 0.04f;
            c = android.graphics.Color.HSVToColor(hsv);
        }
        return c;
    }

    // ---------- links only this app could have made ----------

    private static synchronized String stamp(Context ctx) {
        String s = mine(ctx).getString("stamp", null);
        if (s == null) {
            s = java.util.UUID.randomUUID().toString();
            mine(ctx).edit().putString("stamp", s).commit();
        }
        return s;
    }

    /** Marks an intent as this app's own, so a screen other apps can open will trust what's in it. */
    public static Intent sign(Context ctx, Intent i) {
        return i.putExtra("suite.stamp", stamp(ctx));
    }

    public static boolean signed(Context ctx, Intent i) {
        return i != null && stamp(ctx).equals(i.getStringExtra("suite.stamp"));
    }

    /** Different on every phone, so a backup can tell it's been moved to a new one. */
    @android.annotation.SuppressLint("HardwareIds")
    public static String phone(Context ctx) {
        return String.valueOf(android.provider.Settings.Secure.getString(ctx.getContentResolver(), android.provider.Settings.Secure.ANDROID_ID));
    }

    private static double contrastWithWhite(int c) {
        return 1.05 / (android.graphics.Color.luminance(c) + 0.05);
    }

    private static void look(Context ctx, Bundle b) {
        if (b == null) return;
        int mode = b.getInt("mode", 0);   // 0 the app's own, 1 match the phone, 2 light, 3 dark
        int accent = b.getInt("accent", 0);
        boolean changed = mine(ctx).getInt("mode", 0) != mode || accent(ctx) != accent;
        mine(ctx).edit().putInt("mode", mode).putInt("accent", accent).commit();
        if (!changed) return;
        new Handler(Looper.getMainLooper()).post(() -> {
            if (Build.VERSION.SDK_INT >= 31) {
                UiModeManager ui = ctx.getSystemService(UiModeManager.class);
                if (ui != null) ui.setApplicationNightMode(mode == 2 ? UiModeManager.MODE_NIGHT_NO
                        : mode == 3 ? UiModeManager.MODE_NIGHT_YES : UiModeManager.MODE_NIGHT_AUTO);
            }
            SuiteHooks.INSTANCE.look(ctx, mode, accent);
            for (WeakReference<Activity> r : new ArrayList<>(screens)) {
                Activity a = r.get();
                if (a != null && !a.isFinishing()) a.recreate();
            }
        });
    }

    // ---------- search ----------

    private static ArrayList<Bundle> search(Context ctx, String text) {
        ArrayList<Bundle> out = new ArrayList<>();
        if (text == null || text.trim().length() < 2) return out;
        int n = 0;
        for (Hit h : SuiteHooks.INSTANCE.search(ctx, text.trim())) {
            if (h.open.getComponent() == null || !ctx.getPackageName().equals(h.open.getComponent().getPackageName())) continue;
            Bundle b = new Bundle();
            b.putString("title", h.title);
            b.putString("detail", h.detail);
            b.putLong("when", h.when);
            h.open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            b.putParcelable("open", PendingIntent.getActivity(ctx, 71000 + n, h.open,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
            out.add(b);
            if (++n == 20) break;
        }
        return out;
    }

    // ---------- crash reports ----------

    private static File crashDir(Context ctx) {
        return new File(ctx.getNoBackupFilesDir(), "suite-crashes");
    }

    private static void catchCrashes(Context ctx) {
        Thread.UncaughtExceptionHandler next = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, e) -> {
            try {
                note(ctx, "Crashed", e);
            } catch (Throwable ignored) {
            }
            if (next != null) next.uncaughtException(thread, e);
        });
    }

    private static String version(Context ctx) {
        try {
            PackageInfo p = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            return p.versionName == null ? "build " + p.versionCode : p.versionName;
        } catch (Exception e) {
            return "?";
        }
    }

    /** Keeps the last few problems on the phone, for Knock-Off to show. */
    private static void note(Context ctx, String what, Throwable e) {
        try {
            File dir = crashDir(ctx);
            dir.mkdirs();
            File[] old = dir.listFiles();
            if (old != null && old.length >= 10) {
                Arrays.sort(old);
                old[0].delete();
            }
            StringWriter w = new StringWriter();
            e.printStackTrace(new PrintWriter(w));
            String trace = w.toString();
            JSONObject o = new JSONObject().put("when", System.currentTimeMillis()).put("what", what)
                    .put("summary", e.getClass().getSimpleName() + (e.getMessage() == null ? "" : ": " + e.getMessage()))
                    .put("version", version(ctx)).put("trace", trace.substring(0, Math.min(trace.length(), 12000)));
            write(new File(dir, System.currentTimeMillis() + ".json"), o.toString().getBytes("UTF-8"));
        } catch (Exception ignored) {
        }
    }

    private static JSONArray crashes(Context ctx) throws Exception {
        JSONArray out = new JSONArray();
        File[] files = crashDir(ctx).listFiles();
        if (files != null) {
            Arrays.sort(files);
            for (File f : files) {
                try {
                    out.put(new JSONObject(new String(read(f), "UTF-8")));
                } catch (Exception ignored) {
                }
            }
        }
        // Freezes and crashes outside Java, which only Android sees
        if (Build.VERSION.SDK_INT >= 30) {
            long since = Math.max(mine(ctx).getLong("cleared", 0), System.currentTimeMillis() - 14L * 86400000L);
            ActivityManager am = ctx.getSystemService(ActivityManager.class);
            for (ApplicationExitInfo x : am.getHistoricalProcessExitReasons(ctx.getPackageName(), 0, 20)) {
                boolean froze = x.getReason() == ApplicationExitInfo.REASON_ANR;
                if (x.getTimestamp() <= since || !(froze || x.getReason() == ApplicationExitInfo.REASON_CRASH_NATIVE)) continue;
                String trace = "";
                if (froze) try (InputStream in = x.getTraceInputStream()) {
                    if (in != null) {
                        String all = new String(drain(in, 400000), "UTF-8");
                        int at = all.indexOf("\"main\"");
                        if (at >= 0) trace = all.substring(at, Math.min(all.length(), at + 6000));
                    }
                } catch (Exception ignored) {
                }
                out.put(new JSONObject().put("when", x.getTimestamp()).put("what", froze ? "Stopped responding" : "Crashed")
                        .put("summary", String.valueOf(x.getDescription())).put("version", "").put("trace", trace));
            }
        }
        return out;
    }

    // ---------- backing up ----------

    private static boolean skipped(String path) {
        String n = path.toLowerCase(java.util.Locale.ROOT);
        if (n.startsWith("shared_prefs/")) {
            String f = n.substring(13);
            return f.startsWith("com.google") || f.startsWith("firebase") || f.startsWith("webview") || f.startsWith("androidx.work")
                    || f.equals("suite.xml") || f.endsWith(".bak");
        }
        if (n.startsWith("databases/")) {
            String f = n.substring(10);
            return f.startsWith("com.google") || f.startsWith("google") || f.startsWith("androidx.work") || f.startsWith("firebase");
        }
        if (n.startsWith("files/")) {
            String f = n.substring(6);
            if (f.startsWith(".com.google") || f.startsWith("com.google") || f.startsWith("firebase") || f.startsWith("profile") || f.startsWith("persistedinstallation")) return true;
        }
        for (String s : SuiteHooks.INSTANCE.skip()) if (path.startsWith(s)) return true;
        return false;
    }

    private static void pack(Context ctx, File to) throws Exception {
        File data = ctx.getDataDir();
        JSONArray left = new JSONArray();
        try (ZipOutputStream zip = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(to)))) {
            zip.setLevel(6);
            for (String top : new String[]{"shared_prefs", "files", "databases"}) add(zip, data, new File(data, top), left);
            if (SuiteHooks.INSTANCE.web()) {
                File web = new File(data, "app_webview/Default");
                boolean all = size(web) <= MAX_WEB;
                add(zip, data, new File(web, "Local Storage"), left);
                if (all) add(zip, data, new File(web, "IndexedDB"), left);
                else left.put("Projects (too big)");
            }
            JSONObject secrets = SuiteHooks.INSTANCE.secrets(ctx);
            if (secrets != null) entry(zip, "suite/secrets.json", secrets.toString().getBytes("UTF-8"));
            PackageInfo p = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            entry(zip, "suite/about.json", new JSONObject().put("package", ctx.getPackageName()).put("version", version(ctx))
                    .put("code", p.versionCode).put("made", System.currentTimeMillis()).put("left", left).toString().getBytes("UTF-8"));
        }
    }

    private static void entry(ZipOutputStream zip, String name, byte[] body) throws IOException {
        zip.putNextEntry(new ZipEntry(name));
        zip.write(body);
        zip.closeEntry();
    }

    private static void add(ZipOutputStream zip, File root, File f, JSONArray left) throws IOException {
        if (!f.exists()) return;
        String path = f.getPath().substring(root.getPath().length() + 1);
        if (f.isDirectory()) {
            if (skipped(path + "/")) return;
            File[] inside = f.listFiles();
            if (inside != null) for (File x : inside) add(zip, root, x, left);
            return;
        }
        if (skipped(path) || f.getName().equals("LOCK")) return;
        if (f.length() > MAX_FILE && !path.startsWith("app_webview")) {
            left.put(path);
            return;
        }
        try (InputStream in = new FileInputStream(f)) {
            zip.putNextEntry(new ZipEntry(path));
            copy(in, zip, Long.MAX_VALUE);
            zip.closeEntry();
        } catch (FileNotFoundException gone) {
            // Deleted while we were looking
        }
    }

    private static long size(File f) {
        if (f.isFile()) return f.length();
        long n = 0;
        File[] inside = f.listFiles();
        if (inside != null) for (File x : inside) n += size(x);
        return n;
    }

    // ---------- putting it back ----------

    private static File incoming(Context ctx) {
        return new File(ctx.getNoBackupFilesDir(), "suite-restore/incoming.zip");
    }

    private static File ready(Context ctx) {
        return new File(ctx.getNoBackupFilesDir(), "suite-restore/ready.zip");
    }

    /** Reads the whole backup once, so a damaged one is turned away before anything changes. */
    private static boolean checkRestore(Context ctx) throws Exception {
        File f = incoming(ctx);
        boolean ours = false;
        long total = 0;
        try (ZipInputStream zip = new ZipInputStream(new BufferedInputStream(new FileInputStream(f)))) {
            for (ZipEntry e; (e = zip.getNextEntry()) != null; ) {
                if (e.getName().equals("suite/about.json")) {
                    ours = ctx.getPackageName().equals(new JSONObject(new String(drain(zip, 1 << 20), "UTF-8")).getString("package"));
                } else total += copy(zip, null, MAX_RESTORE - total);
            }
        }
        if (!ours) {
            f.delete();
            throw new IOException("That backup is for a different app");
        }
        return f.renameTo(ready(ctx));
    }

    private static void putBack(Context ctx) throws Exception {
        File f = ready(ctx);
        if (!f.exists()) return;
        File data = ctx.getDataDir();
        String root = data.getCanonicalPath() + File.separator;
        byte[] secrets = null;
        File web = new File(data, "app_webview/Default");
        boolean clearedStorage = false, clearedIndexed = false, clearedDatabases = false;
        try (ZipInputStream zip = new ZipInputStream(new BufferedInputStream(new FileInputStream(f)))) {
            for (ZipEntry e; (e = zip.getNextEntry()) != null; ) {
                String name = e.getName();
                if (name.equals("suite/secrets.json")) secrets = drain(zip, 8 << 20);
                boolean wanted = name.startsWith("shared_prefs/") || name.startsWith("files/") || name.startsWith("databases/")
                        || name.startsWith("app_webview/Default/");
                File to = new File(data, name);
                if (!wanted || e.isDirectory() || !to.getCanonicalPath().startsWith(root)) continue;
                if (name.startsWith("app_webview/Default/Local Storage") && !clearedStorage) {
                    wipe(new File(web, "Local Storage"));
                    clearedStorage = true;
                }
                if (name.startsWith("app_webview/Default/IndexedDB") && !clearedIndexed) {
                    wipe(new File(web, "IndexedDB"));
                    clearedIndexed = true;
                }
                if (name.startsWith("databases/") && !clearedDatabases) {
                    // Leftovers from the old database would corrupt the restored one
                    File[] old = new File(data, "databases").listFiles();
                    if (old != null) for (File x : old) if (!skipped("databases/" + x.getName())) x.delete();
                    clearedDatabases = true;
                }
                to.getParentFile().mkdirs();
                try (OutputStream out = new FileOutputStream(to)) {
                    copy(zip, out, MAX_RESTORE);
                }
            }
        } finally {
            f.delete();
        }
        if (secrets != null) SuiteHooks.INSTANCE.restoreSecrets(ctx, new JSONObject(new String(secrets, "UTF-8")));
    }

    // ---------- small things ----------

    private static void wipe(File f) {
        File[] inside = f.listFiles();
        if (inside != null) for (File x : inside) wipe(x);
        f.delete();
    }

    private static long copy(InputStream in, OutputStream out, long max) throws IOException {
        byte[] b = new byte[64 * 1024];
        long n = 0;
        for (int r; (r = in.read(b)) > 0; ) {
            n += r;
            if (n > max) throw new IOException("That backup is too big");
            if (out != null) out.write(b, 0, r);
        }
        return n;
    }

    private static byte[] drain(InputStream in, int max) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] b = new byte[16 * 1024];
        for (int r; out.size() < max && (r = in.read(b)) > 0; ) out.write(b, 0, r);
        return out.toByteArray();
    }

    private static byte[] read(File f) throws IOException {
        try (InputStream in = new FileInputStream(f)) {
            return drain(in, 1 << 20);
        }
    }

    private static void write(File f, byte[] body) throws IOException {
        try (OutputStream out = new FileOutputStream(f)) {
            out.write(body);
        }
    }

    @Override public Cursor query(Uri u, String[] p, String s, String[] a, String o) { return null; }
    @Override public String getType(Uri u) { return null; }
    @Override public Uri insert(Uri u, ContentValues v) { return null; }
    @Override public int delete(Uri u, String s, String[] a) { return 0; }
    @Override public int update(Uri u, ContentValues v, String s, String[] a) { return 0; }
}
