package com.wellsey001.snippy;

import android.content.Context;

import org.json.JSONObject;

import java.util.Collections;
import java.util.List;

/** What each app can add to its link with Knock-Off. SuiteHooks fills in the parts this app needs. */
public abstract class SuiteBase {
    /** Paths to leave out of backups, such as "files/store/". */
    public String[] skip() { return new String[0]; }

    /** True if the app keeps its data in a web page's storage. */
    public boolean web() { return false; }

    /** Passwords this phone locks with its own key, unlocked so another phone can use them. The backup itself is encrypted. */
    public JSONObject secrets(Context ctx) throws Exception { return null; }

    public void restoreSecrets(Context ctx, JSONObject o) throws Exception { }

    public boolean searches() { return false; }

    public List<Suite.Hit> search(Context ctx, String text) { return Collections.emptyList(); }

    /** mode: 0 the app's own, 1 match the phone, 2 light, 3 dark. accent: a colour, or 0 for the app's own. */
    public void look(Context ctx, int mode, int accent) { }
}
