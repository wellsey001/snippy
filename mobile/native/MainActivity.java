package com.wellsey001.snippy;

import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    static volatile boolean onScreen = false;
    static volatile boolean drawn = false; // the page is up

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Android's opening picture stays until the page is ready (or 4 seconds, whatever happens).
        drawn = false;
        long since = android.os.SystemClock.uptimeMillis();
        SplashScreen.installSplashScreen(this).setKeepOnScreenCondition(() -> !drawn && android.os.SystemClock.uptimeMillis() - since < 4000);
        registerPlugin(SnippySavePlugin.class);
        registerPlugin(SharedInPlugin.class);
        registerPlugin(KeepAwakePlugin.class);
        registerPlugin(ConvertPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onResume() {
        super.onResume();
        onScreen = true;
    }

    @Override
    public void onPause() {
        onScreen = false;
        super.onPause();
        keepGoing();
    }

    @Override
    public void onStop() {
        super.onStop();
        keepGoing();
    }

    // While a long job runs, the page carries on as if it were still on screen: otherwise Android's
    // WebView pauses its timers and stops decoding video the moment Snippy is minimised.
    private void keepGoing() {
        if (!KeepAwakePlugin.active || getBridge() == null) return;
        WebView w = getBridge().getWebView();
        if (w == null) return;
        w.onResume();
        w.resumeTimers();
        w.post(() -> w.dispatchWindowVisibilityChanged(View.VISIBLE));
    }
}
