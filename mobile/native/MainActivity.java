package com.wellsey001.snippy;

import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    static volatile boolean onScreen = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SnippySavePlugin.class);
        registerPlugin(SharedInPlugin.class);
        registerPlugin(KeepAwakePlugin.class);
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
