// Applies this app's native parts to the generated Capacitor Android project.
// Run after `npx cap add android` (CI does it automatically). Safe to run more than once.
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const A = 'android/app/src/main';
const PKG_DIR = join(A, 'java/ir/leitner/medvocab');
const RES = join(A, 'res');
mkdirSync(PKG_DIR, { recursive: true });

// 1) Java sources (alarm + plugin + MainActivity)
for (const f of readdirSync('native').filter(f => f.endsWith('.java'))) copyFileSync(join('native', f), join(PKG_DIR, f));

// 2) Manifest: permissions, alarm activity, boot receiver
const mfPath = join(A, 'AndroidManifest.xml');
let mf = readFileSync(mfPath, 'utf8');
const perms = ['USE_EXACT_ALARM', 'USE_FULL_SCREEN_INTENT', 'VIBRATE', 'RECEIVE_BOOT_COMPLETED', 'WAKE_LOCK', 'POST_NOTIFICATIONS'];
for (const p of perms) {
  const tag = `<uses-permission android:name="android.permission.${p}" />`;
  if (!mf.includes(`android.permission.${p}"`)) mf = mf.replace('</manifest>', `    ${tag}\n</manifest>`);
}
if (!mf.includes('.AlarmActivity')) {
  mf = mf.replace('</application>', `
        <activity
            android:name=".AlarmActivity"
            android:exported="false"
            android:excludeFromRecents="true"
            android:launchMode="singleInstance"
            android:showWhenLocked="true"
            android:turnScreenOn="true"
            android:theme="@android:style/Theme.Material.NoActionBar" />

        <receiver android:name=".AlarmReceiver" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
                <action android:name="android.intent.action.TIME_SET" />
                <action android:name="android.intent.action.TIMEZONE_CHANGED" />
            </intent-filter>
        </receiver>
    </application>`);
}
writeFileSync(mfPath, mf);

// 3) App icon (adaptive vector), notification icon, splash
const TEAL = '#0F766E';
const card = 'M42,32 H66 A5,5 0 0 1 71,37 V71 A5,5 0 0 1 66,76 H42 A5,5 0 0 1 37,71 V37 A5,5 0 0 1 42,32 Z';
mkdirSync(join(RES, 'drawable'), { recursive: true });
writeFileSync(join(RES, 'drawable/ic_launcher_foreground_v.xml'), `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">
  <group android:pivotX="54" android:pivotY="54" android:scaleX="1.12" android:scaleY="1.12">
    <group android:pivotX="54" android:pivotY="54" android:rotation="-14" android:translateX="-6" android:translateY="3"><path android:fillColor="#73FFFFFF" android:pathData="${card}"/></group>
    <group android:pivotX="54" android:pivotY="54" android:rotation="-6" android:translateX="-2" android:translateY="1"><path android:fillColor="#B3FFFFFF" android:pathData="${card}"/></group>
    <group android:pivotX="54" android:pivotY="54" android:rotation="4" android:translateX="2">
      <path android:fillColor="#FFFFFFFF" android:pathData="${card}"/>
      <path android:strokeColor="${TEAL}" android:strokeWidth="4.2" android:strokeLineCap="round" android:strokeLineJoin="round" android:fillColor="#00000000" android:pathData="M46,55 L52,61 L63,48"/>
      <path android:strokeColor="#590F766E" android:strokeWidth="2.2" android:strokeLineCap="round" android:fillColor="#00000000" android:pathData="M45,41 L63,41 M45,68 L58,68"/>
    </group>
  </group>
</vector>
`);
writeFileSync(join(RES, 'values/ic_launcher_background.xml'), `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${TEAL}</color>\n</resources>\n`);
for (const n of ['ic_launcher', 'ic_launcher_round']) {
  writeFileSync(join(RES, `mipmap-anydpi-v26/${n}.xml`), `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@drawable/ic_launcher_foreground_v"/>
    <monochrome android:drawable="@drawable/ic_launcher_foreground_v"/>
</adaptive-icon>
`);
}
writeFileSync(join(RES, 'drawable/ic_stat_notify.xml'), `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
  <path android:fillColor="#FFFFFFFF" android:pathData="M7,3h10a2,2 0,0 1,2 2v14a2,2 0,0 1,-2 2H7a2,2 0,0 1,-2 -2V5a2,2 0,0 1,2 -2zM10.6,15.2l6,-6 -1.4,-1.4 -4.6,4.6 -2.1,-2.1 -1.4,1.4z"/>
</vector>
`);
// splash: remove default bitmaps, use colour + icon
for (const d of readdirSync(RES).filter(d => d.startsWith('drawable'))) {
  const p = join(RES, d, 'splash.png'); if (existsSync(p)) rmSync(p);
}
writeFileSync(join(RES, 'drawable/splash.xml'), `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="@color/ic_launcher_background"/>
    <item android:gravity="center" android:width="180dp" android:height="180dp" android:drawable="@drawable/ic_launcher_foreground_v"/>
</layer-list>
`);
// 4) Version: every CI build gets a higher versionCode so it installs as an update
const gradlePath = 'android/app/build.gradle';
let g = readFileSync(gradlePath, 'utf8');
const run = parseInt(process.env.GITHUB_RUN_NUMBER || '1', 10);
g = g.replace(/versionCode \d+/, `versionCode ${run}`).replace(/versionName "[^"]*"/, `versionName "2.0.${run}"`);
writeFileSync(gradlePath, g);
// 5) Signing: always sign with the app's own fixed key (CI writes it to ~/.android/debug.keystore from a secret)
//    so every new version installs over the old one without losing data.
const home = process.env.HOME || process.env.USERPROFILE || '';
const ks = [process.env.LEITNER_KEYSTORE, join(home, '.android', 'debug.keystore')].find(f => f && existsSync(f));
if (ks && process.env.CI) {
  copyFileSync(ks, 'android/app/leitner.keystore');
  let g2 = readFileSync(gradlePath, 'utf8');
  if (!g2.includes('leitner.keystore')) {
    g2 = g2.replace(/android\s*\{/, `android {
    signingConfigs {
        debug {
            storeFile file('leitner.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
            storeType 'pkcs12'
        }
    }`);
    writeFileSync(gradlePath, g2);
  }
  console.log('signing with fixed key from', ks);
} else console.log('WARNING: fixed signing key not found, default debug key will be used');
console.log('android project prepared');
