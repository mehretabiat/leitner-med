// Bridges to Android features (via Capacitor). Everything degrades gracefully in a normal browser.
const Cap = () => window.Capacitor;
export const isNative = () => !!Cap()?.isNativePlatform?.();

function plugin(name) {
  if (!isNative()) return null;
  const c = Cap();
  return c.Plugins?.[name] || (c.registerPlugin ? c.registerPlugin(name) : null);
}

/* ---------------- Notifications ---------------- */
const REMINDER_BASE_ID = 1000;
const HORIZON_DAYS = 21;

export async function notificationsAllowed(ask = false) {
  const LN = plugin('LocalNotifications');
  if (!LN) return 'Notification' in window ? Notification.permission === 'granted' : false;
  let st = await LN.checkPermissions();
  if (st.display !== 'granted' && ask) st = await LN.requestPermissions();
  return st.display === 'granted';
}

export async function exactAlarmStatus() {
  const LN = plugin('LocalNotifications');
  if (!LN?.checkExactNotificationSetting) return 'granted';
  try { return (await LN.checkExactNotificationSetting()).exact_alarm; } catch { return 'granted'; }
}
export async function openExactAlarmSettings() {
  const LN = plugin('LocalNotifications');
  try { await LN?.changeExactNotificationSetting?.(); } catch {}
}

/**
 * Schedule reminders for the next weeks at the chosen times.
 * plan: array of {date: Date, count: number} already computed by the app.
 */
export async function scheduleReminders(plan) {
  const LN = plugin('LocalNotifications');
  if (!LN) return false;
  try {
    const pending = await LN.getPending();
    const ours = (pending.notifications || []).filter(n => n.id >= REMINDER_BASE_ID && n.id < REMINDER_BASE_ID + 5000);
    if (ours.length) await LN.cancel({ notifications: ours.map(n => ({ id: n.id })) });
  } catch {}
  if (!plan.length) return true;
  try {
    await LN.createChannel?.({ id: 'review', name: 'یادآوری مرور', description: 'یادآوری روزانه مرور لغت‌ها', importance: 4, vibration: true });
  } catch {}
  const notifications = plan.slice(0, 200).map((p, i) => ({
    id: REMINDER_BASE_ID + i,
    title: p.title,
    body: p.body,
    channelId: 'review',
    smallIcon: 'ic_stat_notify',
    schedule: { at: p.date, allowWhileIdle: true },
  }));
  await LN.schedule({ notifications });
  return true;
}

export async function testNotification() {
  const LN = plugin('LocalNotifications');
  if (!LN) {
    if ('Notification' in window) {
      if (Notification.permission !== 'granted') await Notification.requestPermission();
      if (Notification.permission === 'granted') new Notification('لایتنر پزشکی', { body: 'یادآوری‌ها درست کار می‌کنند ✅' });
    }
    return;
  }
  await LN.schedule({ notifications: [{ id: 999, title: 'لایتنر پزشکی', body: 'یادآوری‌ها درست کار می‌کنند ✅', channelId: 'review', smallIcon: 'ic_stat_notify', schedule: { at: new Date(Date.now() + 5000), allowWhileIdle: true } }] });
}

export function onNotificationTap(cb) {
  const LN = plugin('LocalNotifications');
  LN?.addListener?.('localNotificationActionPerformed', cb);
}

export { HORIZON_DAYS };

/* ---------------- Text to speech ---------------- */
export async function speak(text, lang = 'en-US', rate = 0.85) {
  if (!text) return;
  const T = plugin('TextToSpeech');
  if (T) {
    try { await T.stop(); await T.speak({ text, lang, rate, pitch: 1.0, volume: 1.0, category: 'ambient' }); return; } catch {}
  }
  if ('speechSynthesis' in window) {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text); u.lang = lang; u.rate = rate;
    speechSynthesis.speak(u);
  }
}

/* ---------------- Files (export) ---------------- */
function blobToBase64(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
}
/** Save an exported file. On the phone: into Documents/LeitnerMed and open the share sheet. */
export async function saveFile(name, blob) {
  const FS = plugin('Filesystem');
  if (FS) {
    const data = await blobToBase64(blob);
    let res, where = 'Documents/LeitnerMed';
    try {
      res = await FS.writeFile({ path: `LeitnerMed/${name}`, data, directory: 'DOCUMENTS', recursive: true });
    } catch {
      res = await FS.writeFile({ path: name, data, directory: 'CACHE' });
      where = '';
    }
    const Share = plugin('Share');
    if (Share) { try { await Share.share({ title: name, files: [res.uri], dialogTitle: 'ارسال یا ذخیره فایل' }); } catch {} }
    return where;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return 'Downloads';
}

/* ---------------- Ringing alarm (native) ---------------- */
export async function configureAlarm(cfg) {
  const P = plugin('LeitnerAlarm');
  if (!P) return null;
  try { return await P.configure(cfg); } catch (e) { console.warn(e); return null; }
}
export async function alarmStatus() {
  const P = plugin('LeitnerAlarm');
  if (!P) return null;
  try { return await P.status(); } catch { return null; }
}
export async function testAlarm() { const P = plugin('LeitnerAlarm'); if (P) await P.test(); return !!P; }
export async function openSystemSettings(which) { const P = plugin('LeitnerAlarm'); if (P) await P.openSettings({ which }); }

/* ---------------- Offline voice ---------------- */
export async function installVoice() {
  const T = plugin('TextToSpeech');
  if (T?.openInstall) { try { await T.openInstall(); return; } catch {} }
  await openSystemSettings('tts');
}

/* ---------------- Back button ---------------- */
export function onBackButton(cb) {
  const App = plugin('App');
  App?.addListener?.('backButton', cb);
}

/* ---------------- External links ---------------- */
export async function openUrl(url) {
  const B = plugin('Browser');
  if (B) { try { await B.open({ url }); return; } catch {} }
  window.open(url, '_blank', 'noopener');
}
