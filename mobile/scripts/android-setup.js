'use strict';
// Finishes the Android project after `npx cap add android`: Snippy's icons, opening screen and
// colours, the gallery-saving plugin, the permissions it needs, and the version number (taken
// from the main package.json, so the phone and desktop versions match). Run from mobile/:
//   npx cap add android && node scripts/android-setup.js && npx cap sync android
const fs = require('fs');
const path = require('path');

const here = path.join(__dirname, '..');
const app = path.join(here, 'android', 'app');
const main = path.join(app, 'src', 'main');
const res = path.join(main, 'res');
const must = (cond, what) => { if (!cond) { console.error(`android-setup: couldn't ${what}`); process.exit(1); } };
must(fs.existsSync(main), 'find the Android project (run `npx cap add android` first)');

// Icons
for (const d of fs.readdirSync(path.join(here, 'res'))) {
  const from = path.join(here, 'res', d);
  if (!fs.statSync(from).isDirectory()) continue;
  fs.mkdirSync(path.join(res, d), { recursive: true });
  for (const f of fs.readdirSync(from)) fs.copyFileSync(path.join(from, f), path.join(res, d, f));
}
const adaptive = '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n  <background android:drawable="@mipmap/ic_launcher_background"/>\n  <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n</adaptive-icon>\n';
fs.mkdirSync(path.join(res, 'mipmap-anydpi-v26'), { recursive: true });
fs.writeFileSync(path.join(res, 'mipmap-anydpi-v26', 'ic_launcher.xml'), adaptive);
fs.writeFileSync(path.join(res, 'mipmap-anydpi-v26', 'ic_launcher_round.xml'), adaptive);

// Colours, and the opening screen: Snippy's dark background with the logo (instead of the
// Capacitor pictures the template comes with).
fs.mkdirSync(path.join(res, 'values'), { recursive: true });
fs.writeFileSync(path.join(res, 'values', 'snippy_colors.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n  <color name="snippy_bg">#110F17</color>\n</resources>\n');
for (const d of fs.readdirSync(res)) {
  if (!d.startsWith('drawable')) continue;
  const f = path.join(res, d, 'splash.png');
  if (fs.existsSync(f)) fs.rmSync(f);
}
fs.mkdirSync(path.join(res, 'drawable'), { recursive: true });
fs.writeFileSync(path.join(res, 'drawable', 'splash.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<layer-list xmlns:android="http://schemas.android.com/apk/res/android">\n  <item android:drawable="@color/snippy_bg"/>\n  <item android:width="288dp" android:height="288dp" android:gravity="center">\n    <bitmap android:src="@drawable/splash_logo" android:gravity="fill"/>\n  </item>\n</layer-list>\n');
const stylesFile = path.join(res, 'values', 'styles.xml');
if (fs.existsSync(stylesFile)) {
  let st = fs.readFileSync(stylesFile, 'utf8');
  // Adds items to a style, replacing any it already has with the same name.
  const add = (styleName, items) => {
    const re = new RegExp(`(<style name="${styleName.replace(/\./g, '\\.')}"[^>]*>)([\\s\\S]*?)(</style>)`);
    st = st.replace(re, (m, open, body, close) => {
      for (const [k] of items) body = body.replace(new RegExp(`\\s*<item name="${k}">[^<]*</item>`, 'g'), '');
      return `${open}${body}${items.map(([k, v]) => `\n        <item name="${k}">${v}</item>`).join('')}\n    ${close}`;
    });
  };
  add('AppTheme.NoActionBar', [['android:statusBarColor', '@color/snippy_bg'], ['android:navigationBarColor', '@color/snippy_bg'], ['android:windowBackground', '@color/snippy_bg']]);
  add('AppTheme.NoActionBarLaunch', [['windowSplashScreenBackground', '@color/snippy_bg'], ['windowSplashScreenAnimatedIcon', '@drawable/splash_logo'], ['postSplashScreenTheme', '@style/AppTheme.NoActionBar']]);
  fs.writeFileSync(stylesFile, st);
}

// The gallery-saving plugin, registered by Snippy's main activity.
const javaDir = path.join(main, 'java', 'com', 'wellsey001', 'snippy');
fs.mkdirSync(javaDir, { recursive: true });
for (const f of fs.readdirSync(path.join(here, 'native'))) fs.copyFileSync(path.join(here, 'native', f), path.join(javaDir, f));

// Permissions and settings.
const manFile = path.join(main, 'AndroidManifest.xml');
let man = fs.readFileSync(manFile, 'utf8');
if (!man.includes('WRITE_EXTERNAL_STORAGE')) man = man.replace(/(\s*)<application/, '$1<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />$1<application');
if (!man.includes('largeHeap')) man = man.replace('<application', '<application\n        android:largeHeap="true"');
// The editor is laid out for holding the phone upright.
man = man.replace(/(<activity[^>]*?)(\s*android:name="\.?MainActivity")/, (m, a, b) => (m.includes('screenOrientation') ? m : `${a}\n            android:screenOrientation="portrait"${b}`));
// The link with Knock-Off (backups, look, crash reports), and photos and videos shared from other apps.
if (!man.includes('.Suite"')) {
  man = man.replace('</application>', `    <provider android:name="com.wellsey001.snippy.Suite" android:authorities="com.wellsey001.snippy.suite" android:exported="true" android:initOrder="1000" />\n    </application>`);
  man = man.replace(/(\s*)<application/, '$1<queries>\n        <package android:name="com.wellsey.knockoff" />\n    </queries>$1<application');
  const takes = (action) => `
            <intent-filter>
                <action android:name="android.intent.action.${action}" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="image/*" />\n                <data android:mimeType="video/*" />
            </intent-filter>`;
  must(/<\/intent-filter>/.test(man), 'find the main activity in the manifest');
  man = man.replace('</intent-filter>', '</intent-filter>' + takes('SEND') + takes('SEND_MULTIPLE'));
}
// The microphone and camera, for voiceovers and filming (asked for the first time they're used).
if (!man.includes('android.hardware.camera"')) man = man.replace(/(\s*)<application/, '$1<uses-feature android:name="android.hardware.camera" android:required="false" />$1<application');
for (const p of ['RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS', 'CAMERA']) {
  if (!man.includes(`android.permission.${p}"`)) man = man.replace(/(\s*)<application/, `$1<uses-permission android:name="android.permission.${p}" />$1<application`);
}
// Long jobs keep going in the background: a foreground service with a progress notification.
if (!man.includes('.WorkService"')) {
  for (const p of ['FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_DATA_SYNC', 'WAKE_LOCK', 'POST_NOTIFICATIONS']) {
    if (!man.includes(`android.permission.${p}"`)) man = man.replace(/(\s*)<application/, `$1<uses-permission android:name="android.permission.${p}" />$1<application`);
  }
  man = man.replace('</application>', `    <service android:name="com.wellsey001.snippy.WorkService" android:exported="false" android:foregroundServiceType="dataSync" />\n    </application>`);
}
fs.writeFileSync(manFile, man);

// Version, from the main package.json (0.49.0 → versionCode 4900).
const version = require(path.join(here, '..', 'package.json')).version;
const [a, b, c] = version.split('.').map(Number);
const code = a * 1000000 + b * 100 + c;
const gradleFile = path.join(app, 'build.gradle');
let g = fs.readFileSync(gradleFile, 'utf8');
// Google's video converter, for files the page can't open (Converter.java).
if (!g.includes('media3-transformer')) g = g.replace(/dependencies\s*\{/, (x) => `${x}\n${['transformer', 'effect', 'common'].map((m) => `    implementation "androidx.media3:media3-${m}:1.6.1"`).join('\n')}`);
must(g.includes('media3-transformer'), 'add the video converter to app/build.gradle');
must(/versionCode\s+\d+/.test(g), 'find versionCode in app/build.gradle');
g = g.replace(/versionCode\s+\d+/, `versionCode ${code}`).replace(/versionName\s+"[^"]*"/, `versionName "${version}"`);
fs.writeFileSync(gradleFile, g);
console.log(`Android project set up: Snippy ${version} (version code ${code})`);
