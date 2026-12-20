package com.wellsey001.snippy;

// This app's data is in its page's storage.
public final class SuiteHooks extends SuiteBase {
    public static final SuiteHooks INSTANCE = new SuiteHooks();

    @Override
    public boolean web() { return true; }
}
