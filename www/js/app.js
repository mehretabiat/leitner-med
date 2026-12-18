import { db, uid, persist } from './db.js';
import { grade, reverseGrade, preview, buildQueue, dailyPlan, BOX_LABELS, BOX_NAMES, MASTERED, dayKey, addDays, placeIn } from './srs.js';
import { PROVIDERS, GEMINI_SPEED, modelFor, askJSON, listModels, extractPrompt, textExtractPrompt, enrichPrompt, explainPrompt, normalizeItems } from './ai.js';
import { findImageCandidates, searchImages, toDataURL, shrinkBlob, pageToBase64 } from './images.js';
import * as IMG from './images.js';
import { readFile, exportCards, IMPORT_ACCEPT, EXPORT_FORMATS } from './io.js';
import * as N from './native.js';

/* ================= helpers ================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const fa = n => String(n).replace(/\d/g, d => FA_DIGITS[d]);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nl2br = s => esc(s).replace(/\n/g, '<br>');
function daysLabel(d) {
  if (!isFinite(d)) return 'حفظ شد';
  if (d < 30) return `${fa(d)} روز`;
  if (d < 365) return `${fa(Math.round(d / 30))} ماه`;
  return `${fa(Math.round(d / 365))} سال`;
}
let toastTimer;
function toast(msg, ms = 2600, action) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.appendChild(t); }
  t.innerHTML = `<span class="grow">${msg}</span>${action ? `<button class="toast-btn">${action.label}</button>` : ''}`;
  t.classList.remove('hidden');
  if (action) $('.toast-btn', t).onclick = () => { t.classList.add('hidden'); action.fn(); };
  clearTimeout(toastTimer);
  if (ms) toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}
const hideToast = () => $('#toast')?.classList.add('hidden');
const modalStack = [];
function modal(html, { onOpen, cls = '' } = {}) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal ${cls}"><div class="grip"></div>${html}</div>`;
  const close = () => { bg.remove(); const i = modalStack.indexOf(bg); if (i >= 0) modalStack.splice(i, 1); };
  bg.addEventListener('click', e => { if (e.target === bg) close(); });
  bg.close = close;
  document.body.appendChild(bg);
  modalStack.push(bg);
  onOpen?.(bg.firstElementChild, close);
  return bg;
}
function closeTopModal() { const m = modalStack.pop(); if (m) { m.remove(); return true; } return false; }
function confirmBox(text, okText = 'بله', danger = false) {
  return new Promise(res => {
    modal(`<h3>${text}</h3><div class="row"><button class="btn ${danger ? 'danger' : 'primary'} grow" data-ok>${okText}</button><button class="btn grow" data-no>انصراف</button></div>`, {
      onOpen: (m, close) => {
        $('[data-ok]', m).onclick = () => { close(); res(true); };
        $('[data-no]', m).onclick = () => { close(); res(false); };
      },
    });
  });
}
function alertBox(title, text) {
  modal(`<h3>${title}</h3><p>${text}</p><button class="btn primary block" data-x>باشه</button>`, { onOpen: (m, close) => { $('[data-x]', m).onclick = close; } });
}
function pickFile(sel, cb, accept) {
  const inp = $(sel);
  if (accept) inp.accept = accept;
  inp.value = '';
  inp.onchange = () => cb([...inp.files]);
  inp.click();
}
const busyHTML = t => `<span class="spinner"></span> ${esc(t || 'لطفاً صبر کنید…')}`;

const ICON = {
  speak: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>',
  close: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  undo: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
  camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/></svg>',
  file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 18v-6M9 15l3 3 3-3"/></svg>',
  text: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 10h16M4 14h10M4 18h7"/></svg>',
  pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  export: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/></svg>',
};

/* ================= state ================= */
const DEFAULTS = {
  dailyLimit: 50, newLimit: 50, direction: 'en', showMnemonic: true, reverseMode: 'ask',
  notif: true, notifTimes: ['09:00', '21:00'],
  alarm: true, alarmTimes: ['19:00'],
  autoSpeak: false, speechRate: 0.85,
  theme: 'auto', provider: 'gemini', aiSpeed: 'fast', apiKey: '', model: '', baseUrl: '', autoImages: true, aiComplete: true,
};
const S = {
  settings: { ...DEFAULTS }, decks: [], cards: [],
  day: { key: dayKey(), done: 0, newDone: 0, correct: 0 }, history: {},
  screen: 'home', session: null,
  add: { mode: 'photo', pages: [], results: [], deckId: null, busy: false },
  words: { q: '', deckId: '', filter: 'all' },
};

async function loadAll() {
  const [settings, decks, cards, day, history] = await Promise.all([
    db.get('kv', 'settings'), db.all('decks'), db.all('cards'), db.get('kv', 'day'), db.get('kv', 'history'),
  ]);
  const st = { ...DEFAULTS, ...(settings || {}) };
  if (settings && settings.reminders !== undefined && settings.notif === undefined) { st.notif = settings.reminders; st.notifTimes = settings.times || st.notifTimes; }
  S.settings = st;
  S.decks = decks.sort((a, b) => a.created - b.created);
  // migrate v1 cards (single image stored under the card id)
  const fix = [];
  for (const c of cards) {
    if (!Array.isArray(c.imgs)) { c.imgs = c.hasImg ? [c.id] : []; fix.push(c); }
  }
  if (fix.length) await db.putMany('cards', fix);
  S.cards = cards;
  S.history = history || {};
  S.day = (day && day.key === dayKey()) ? day : { key: dayKey(), done: 0, newDone: 0, correct: 0 };
  if (!S.decks.length) {
    const d = { id: uid(), name: 'عمومی', emoji: '📘', created: Date.now() };
    S.decks.push(d); await db.put('decks', d);
  }
}
const saveSettings = () => db.put('kv', { ...S.settings }, 'settings');
const saveDay = () => Promise.all([db.put('kv', S.day, 'day'), db.put('kv', S.history, 'history')]);
async function saveCard(c) {
  const i = S.cards.findIndex(x => x.id === c.id);
  if (i >= 0) S.cards[i] = c; else S.cards.push(c);
  await db.put('cards', c);
  return c;
}
const cardById = id => S.cards.find(c => c.id === id);
const deckById = id => S.decks.find(d => d.id === id);
function rollDay() { if (S.day.key !== dayKey()) { S.day = { key: dayKey(), done: 0, newDone: 0, correct: 0 }; saveDay(); } }
function streak() {
  let n = 0; let t = Date.now();
  if (!S.history[dayKey(t)]) t = addDays(t, -1);
  while (S.history[dayKey(t)]) { n++; t = addDays(t, -1); }
  return n;
}
function applyTheme() {
  const t = S.settings.theme;
  const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
function todayQueue(deckId = null) {
  rollDay();
  return buildQueue(S.cards, {
    dailyLimit: S.settings.dailyLimit, newLimit: Math.min(S.settings.newLimit, S.settings.dailyLimit),
    doneToday: S.day.done, newToday: S.day.newDone, deckId,
  });
}

/* ================= images ================= */
async function cardImages(card) {
  const out = [];
  for (const k of card.imgs || []) { const d = await db.get('images', k); if (d) out.push({ k, d }); }
  return out;
}
async function mainImage(card) { const k = (card.imgs || [])[0]; return k ? db.get('images', k) : null; }
async function thumbFromDataURL(d) { const b = await (await fetch(d)).blob(); return shrinkBlob(b, 160, 0.72); }
async function addImage(cardId, dataUrl, asMain = false) {
  const k = uid();
  await db.put('images', dataUrl, k);
  const c = { ...cardById(cardId) };
  c.imgs = asMain ? [k, ...(c.imgs || [])] : [...(c.imgs || []), k];
  if (c.imgs[0] === k) c.thumb = await thumbFromDataURL(dataUrl);
  c.imgStatus = 'ok';
  return saveCard(c);
}
async function removeImage(cardId, k) {
  await db.del('images', k);
  const c = { ...cardById(cardId) };
  c.imgs = (c.imgs || []).filter(x => x !== k);
  c.thumb = c.imgs[0] ? await thumbFromDataURL(await db.get('images', c.imgs[0])) : null;
  return saveCard(c);
}
async function setMainImage(cardId, k) {
  const c = { ...cardById(cardId) };
  c.imgs = [k, ...(c.imgs || []).filter(x => x !== k)];
  c.thumb = await thumbFromDataURL(await db.get('images', k));
  return saveCard(c);
}
async function deleteCardData(c) { for (const k of c.imgs || []) await db.del('images', k); await db.del('cards', c.id); }

const imgQueue = [];
let imgRunning = 0;
function queueImages(cards) { cards.forEach(c => imgQueue.push(c.id)); pumpImages(); }
function pumpImages() {
  while (imgRunning < 2 && imgQueue.length) {
    const id = imgQueue.shift();
    imgRunning++;
    (async () => {
      const c = cardById(id);
      if (c && !(c.imgs || []).length) await autoImage(c).catch(() => {});
      imgRunning--;
      const left = imgQueue.length + imgRunning;
      if (S.screen !== 'study') {
        if (left) toast(`🖼 در حال یافتن تصویر… (${fa(left)} مانده)`, 1500);
        else {
          const failed = S.cards.filter(c => c.imgStatus === 'none' && c.en && c.created > Date.now() - 3600e3).length;
          if (failed) toast(`🖼 برای ${fa(failed)} لغت تصویری پیدا نشد${IMG.lastImageError ? ` (${esc(IMG.lastImageError)})` : ''}. از «ویرایش ← جستجوی تصویر» یا گالری اضافه کنید.`, 7000);
          else toast('🖼 تصویرها آماده و در گوشی ذخیره شد');
          if (S.screen === 'words') renderWordList(); if (S.screen === 'home') renderHome();
        }
      }
      pumpImages();
    })();
  }
}
async function autoImage(card) {
  try {
    const cands = await findImageCandidates(card);
    for (const u of cands.slice(0, 5)) {
      try { await addImage(card.id, await toDataURL(u, 800)); return true; } catch {}
    }
  } catch {}
  const cur = cardById(card.id);
  if (cur && !(cur.imgs || []).length) await saveCard({ ...cur, imgStatus: 'none' });
  return false;
}

/* ================= navigation ================= */
const TITLES = { home: 'لایتنر پزشکی', study: 'مرور', add: 'افزودن لغت', words: 'لغت‌های من', settings: 'تنظیمات' };
function go(screen) {
  S.screen = screen;
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === 'screen-' + screen));
  $$('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.go === screen));
  document.body.classList.toggle('studying', screen === 'study');
  $('#title').textContent = TITLES[screen];
  $('#headerActions').innerHTML = '';
  ({ home: renderHome, study: renderStudy, add: renderAdd, words: renderWords, settings: renderSettings })[screen]();
  $('#main').scrollTop = 0;
}
$$('#tabs button').forEach(b => b.onclick = () => { if (S.session && b.dataset.go !== 'study') S.session = null; go(b.dataset.go); });

/* ================= HOME ================= */
function renderHome() {
  const el = $('#screen-home');
  const { queue, dueTotal, newTotal } = todayQueue();
  const goal = Math.max(1, Math.min(S.settings.dailyLimit, S.day.done + queue.length));
  const pct = Math.min(1, S.day.done / goal);
  const total = S.cards.length;
  const mastered = S.cards.filter(c => c.box >= MASTERED).length;
  const counts = new Array(MASTERED + 1).fill(0);
  S.cards.forEach(c => counts[Math.min(c.box || 0, MASTERED)]++);
  const maxC = Math.max(1, ...counts);
  const R = 44, C = 2 * Math.PI * R;
  const hasKey = !!S.settings.apiKey;
  let html = '';
  if (!total) {
    html += `<div class="hero-card">
      <div class="hero-emoji">🩺📚</div>
      <h2>به لایتنر پزشکی خوش آمدید</h2>
      <p>اصطلاحات پزشکی را با تصویر، معنی و توضیح، در فاصله‌های علمی مرور کنید تا برای همیشه در ذهن بمانند.</p>
    </div>
    <div class="card steps">
      <div class="step ${hasKey ? 'done' : ''}" data-act="goAI"><b>۱</b><div class="grow"><div class="st">اتصال هوش مصنوعی رایگان</div><div class="small muted">یک بار، کمتر از ۲ دقیقه</div></div><span>${hasKey ? '✓' : '‹'}</span></div>
      <div class="step" data-act="goAdd"><b>۲</b><div class="grow"><div class="st">افزودن لغت‌ها</div><div class="small muted">عکس از کتاب، فایل اکسل/PDF/Word، یا دستی</div></div><span>‹</span></div>
      <div class="step" data-act="goRem"><b>۳</b><div class="grow"><div class="st">تنظیم آلارم و یادآور</div><div class="small muted">هر روز سر ساعت دلخواه</div></div><span>‹</span></div>
    </div>`;
  } else {
    html += `<div class="hero-card">
      <div class="hero">
        <div class="ring">
          <svg width="104" height="104" viewBox="0 0 104 104">
            <circle cx="52" cy="52" r="${R}" fill="none" stroke="rgba(255,255,255,.25)" stroke-width="10"/>
            <circle cx="52" cy="52" r="${R}" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round"
              stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct)}" style="transition:stroke-dashoffset .5s"/>
          </svg>
          <div class="lbl"><div><b>${fa(S.day.done)}</b><span class="small">از ${fa(goal)}</span></div></div>
        </div>
        <div class="grow">
          ${queue.length
            ? `<div class="hero-title">امروز ${fa(queue.length)} لغت منتظر شماست</div>
               <div class="small op">${fa(Math.min(queue.length, dueTotal))} مرور · ${fa(Math.max(0, queue.length - dueTotal))} لغت جدید</div>`
            : `<div class="hero-title">کار امروز تمام شد 🎉</div>
               <div class="small op">${dueTotal || newTotal ? 'به سهمیه امروز رسیدید. فردا ادامه می‌دهیم.' : 'لغت دیگری برای امروز نمانده.'}</div>`}
        </div>
      </div>
      ${queue.length
        ? `<button class="btn white block big" style="margin-top:16px" data-act="start">شروع مرور ‹</button>`
        : `<button class="btn glass block" style="margin-top:16px" data-act="extra" ${dueTotal + newTotal ? '' : 'disabled'}>مرور اضافه (خارج از سهمیه)</button>`}
    </div>
    <div class="stats3">
      <div class="stat"><b>${fa(total)}</b><small>کل لغت‌ها</small></div>
      <div class="stat"><b>${fa(mastered)}</b><small>حفظ شده</small></div>
      <div class="stat"><b>${fa(streak())}🔥</b><small>روز پیاپی</small></div>
    </div>
    <div class="card">
      <h3>جعبه‌های لایتنر</h3>
      <div class="boxes">${counts.map((n, i) => `<div class="bar ${n ? 'fill' : ''} ${i === MASTERED ? 'gold' : ''}" style="height:${Math.max(6, (n / maxC) * 100)}%"><i>${fa(n)}</i></div>`).join('')}</div>
      <div class="boxes-lbl">${BOX_LABELS.map(l => `<span>${l}</span>`).join('')}</div>
    </div>`;
  }
  html += `<div class="card"><div class="row between"><h3 style="margin:0">دسته‌ها</h3><button class="btn ghost sm" data-act="newDeck">+ دسته جدید</button></div>`;
  for (const d of S.decks) {
    const cs = S.cards.filter(c => c.deckId === d.id);
    const q = todayQueue(d.id).queue.length;
    html += `<div class="deck-item" data-deck="${d.id}">
      <div class="deck-dot">${esc(d.emoji || '📘')}</div>
      <div class="grow"><div style="font-weight:700">${esc(d.name)}</div><div class="small muted">${fa(cs.length)} لغت · ${fa(cs.filter(c => c.box >= MASTERED).length)} حفظ شده</div></div>
      ${q ? `<span class="chip">${fa(q)} برای امروز</span>` : '<span class="chip gray">✓</span>'}
    </div>`;
  }
  html += `</div>`;
  el.innerHTML = html;
  el.onclick = e => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'start') return startSession(null, false);
    if (a === 'extra') return startSession(null, true);
    if (a === 'goAdd') return go('add');
    if (a === 'goAI') { go('settings'); return setTimeout(() => $('#sec-ai')?.scrollIntoView({ behavior: 'smooth' }), 50); }
    if (a === 'goRem') { go('settings'); return setTimeout(() => $('#sec-rem')?.scrollIntoView({ behavior: 'smooth' }), 50); }
    if (a === 'newDeck') return deckDialog();
    const dk = e.target.closest('[data-deck]')?.dataset.deck;
    if (dk) {
      const q = todayQueue(dk).queue.length;
      if (q) startSession(dk, false);
      else if (S.cards.some(c => c.deckId === dk)) confirmBox('کار امروز این دسته تمام شده. مرور اضافه انجام شود؟', 'مرور اضافه').then(ok => ok && startSession(dk, true));
      else { S.add.deckId = dk; go('add'); }
    }
  };
}

const EMOJIS = ['📘', '🦠', '💊', '🫀', '🧠', '🦴', '🧬', '🩸', '🔬', '🧪', '🫁', '👁️', '🦷', '🩻'];
function deckDialog(deck = null, after) {
  modal(`<h3>${deck ? 'ویرایش دسته' : 'دسته جدید'}</h3>
    <label class="field"><span>نام دسته (مثلاً انگل‌شناسی، فارماکولوژی)</span><input type="text" id="dName" value="${esc(deck?.name || '')}"></label>
    <div class="emoji-row" id="dEmo">${EMOJIS.map(x => `<button class="${x === (deck?.emoji || '📘') ? 'on' : ''}" data-e="${x}">${x}</button>`).join('')}</div>
    <div class="row"><button class="btn primary grow" id="dSave">ذخیره</button>${deck ? '<button class="btn danger" id="dDel">حذف دسته</button>' : ''}</div>`, {
    onOpen: (m, close) => {
      let emoji = deck?.emoji || '📘';
      $('#dEmo', m).onclick = e => { const b = e.target.closest('[data-e]'); if (!b) return; emoji = b.dataset.e; $$('#dEmo button', m).forEach(x => x.classList.toggle('on', x === b)); };
      $('#dSave', m).onclick = async () => {
        const name = $('#dName', m).value.trim(); if (!name) return toast('نام دسته را بنویسید');
        const d = deck ? { ...deck, name, emoji } : { id: uid(), name, emoji, created: Date.now() };
        const i = S.decks.findIndex(x => x.id === d.id); if (i >= 0) S.decks[i] = d; else S.decks.push(d);
        await db.put('decks', d); close(); after ? after(d) : go(S.screen);
      };
      if (deck) $('#dDel', m).onclick = async () => {
        const cs = S.cards.filter(c => c.deckId === deck.id);
        if (S.decks.length < 2) return toast('حداقل یک دسته باید بماند');
        if (!await confirmBox(`دسته «${esc(deck.name)}» و ${fa(cs.length)} لغتش حذف شود؟ این کار برگشت‌پذیر نیست.`, 'حذف', true)) return;
        for (const c of cs) await deleteCardData(c);
        S.cards = S.cards.filter(c => c.deckId !== deck.id);
        S.decks = S.decks.filter(d => d.id !== deck.id); await db.del('decks', deck.id);
        if (S.words.deckId === deck.id) S.words.deckId = '';
        close(); go(S.screen); scheduleAllReminders();
      };
      setTimeout(() => $('#dName', m).focus(), 60);
    },
  });
}

/* ================= STUDY ================= */
function startSession(deckId, extra, ids) {
  if (!ids) {
    if (extra) {
      const pool = S.cards.filter(c => !c.suspended && (c.box || 0) < MASTERED && (!deckId || c.deckId === deckId));
      const soon = addDays(Date.now(), 1);
      const due = pool.filter(c => c.box > 0).sort((a, b) => a.due - b.due || a.box - b.box);
      const news = pool.filter(c => !(c.box > 0)).sort((a, b) => a.created - b.created);
      ids = [...due.filter(c => c.due <= soon), ...news, ...due.filter(c => c.due > soon)].slice(0, 25).map(c => c.id);
    } else ids = todayQueue(deckId).queue.map(c => c.id);
  }
  if (!ids.length) return toast('لغتی برای مرور نیست');
  S.session = { mode: 'forward', deckId, extra, items: ids.map(id => ({ id, retry: false })), idx: 0, total: ids.length, answered: 0, flipped: false, results: {}, undo: [] };
  go('study');
}

function startReverse() {
  const ss = S.session;
  const entries = Object.entries(ss.results).filter(([, r]) => r.result !== 'master');
  entries.sort((a, b) => (a[1].result === 'partial' ? 0 : 1) - (b[1].result === 'partial' ? 0 : 1));
  if (!entries.length) return toast('لغتی برای مرور برعکس نیست');
  S.session = { mode: 'reverse', items: entries.map(([id, r]) => ({ id, ...r })), idx: 0, total: entries.length, answered: 0, flipped: false, stats: { known: 0, unknown: 0 }, undo: [], fromResults: ss.results };
  go('study');
}

async function renderImages(card, el) {
  if (!el) return;
  const imgs = await cardImages(card);
  if (!imgs.length) { el.innerHTML = card.imgStatus === 'pending' ? '<span class="small muted pad">در حال یافتن تصویر…</span>' : '<span class="small muted pad">بدون تصویر</span>'; el.classList.add('empty-img'); return; }
  let i = 0;
  const draw = () => {
    el.innerHTML = `<img src="${imgs[i].d}" alt="">${imgs.length > 1 ? `<div class="dots">${imgs.map((_, j) => `<i class="${j === i ? 'on' : ''}"></i>`).join('')}</div>` : ''}`;
  };
  draw();
  if (imgs.length > 1) el.onclick = ev => { ev.stopPropagation(); i = (i + 1) % imgs.length; draw(); };
}

async function renderStudy() {
  const el = $('#screen-study');
  const ss = S.session;
  if (!ss) return go('home');
  if (ss.idx >= ss.items.length) return ss.mode === 'reverse' ? renderReverseDone() : renderDone();
  const item = ss.items[ss.idx];
  const c = cardById(item.id);
  if (!c) { ss.idx++; return renderStudy(); }
  const deck = deckById(c.deckId);
  const pct = (ss.answered / ss.total) * 100;
  const top = `<div class="study-top">
      <button class="icon-btn" data-act="quit" aria-label="خروج">${ICON.close}</button>
      <div class="progress"><div style="width:${pct}%"></div></div>
      <span class="small muted">${fa(ss.answered)}/${fa(ss.total)}</span>
      <button class="icon-btn" data-act="undo" aria-label="برگشت" ${ss.undo.length ? '' : 'disabled'}>${ICON.undo}</button>
    </div>`;

  if (ss.mode === 'reverse') {
    el.innerHTML = `${top}
      <div class="mode-banner">🔄 مرور برعکس — معنی را ببینید و لغت اصلی را به یاد بیاورید</div>
      <div class="flash ${ss.flipped ? 'flipped' : ''}" id="flash">
        <div class="front">
          <div class="row" style="gap:6px">${item.result === 'partial' ? '<span class="chip amber">تا حدی بلد بودید</span>' : ''}${c.category ? `<span class="chip">${esc(c.category)}</span>` : ''}</div>
          <div class="term">${esc(c.fa || '—')}</div>
          ${c.desc ? `<p class="desc center">${nl2br(c.desc)}</p>` : ''}
          <div class="hint">لغت انگلیسی را به یاد بیاورید، بعد لمس کنید</div>
        </div>
        <div class="back">
          <div class="row center-row"><div class="term en ltr">${esc(c.en)}</div><button class="btn ghost sm" data-act="speak">${ICON.speak}</button></div>
          ${c.pron ? `<div class="pron" dir="ltr">${esc(c.pron)}</div>` : ''}
          <div class="img-wrap" id="cardImg"></div>
          ${c.mnemonic && S.settings.showMnemonic ? `<div class="mnemonic">💡 ${nl2br(c.mnemonic)}</div>` : ''}
        </div>
      </div>
      ${ss.flipped ? `<div class="answer-bar two">
        <button class="btn again" data-rev="0">بلد نیستم<small>${item.result === 'good' ? 'برمی‌گردد به جعبه قبل' : 'همین‌جا می‌ماند'}</small></button>
        <button class="btn good" data-rev="1">بلدم<small>${item.result === 'partial' ? 'می‌رود جعبه بعد' : 'تأیید'}</small></button>
      </div>` : `<button class="btn primary block big" style="margin-top:14px" data-act="flip">نمایش لغت</button>`}`;
    if (ss.flipped) { renderImages(c, $('#cardImg')); if (S.settings.autoSpeak) N.speak(c.en, 'en-US', S.settings.speechRate); }
  } else {
    let dir = S.settings.direction;
    if (dir === 'mix') dir = (c.id.charCodeAt(c.id.length - 1) + (c.reviews || 0)) % 2 ? 'en' : 'fa';
    if (!c.fa) dir = 'en'; if (!c.en) dir = 'fa';
    const pv = preview(c);
    el.innerHTML = `${top}
      <div class="flash ${ss.flipped ? 'flipped' : ''}" id="flash">
        <div class="front">
          <div class="row" style="gap:6px"><span class="chip gray">${esc(deck?.emoji || '')} ${esc(deck?.name || '')}</span>${item.retry ? '<span class="chip red">تکرار</span>' : ''}${!(c.box > 0) && !item.retry ? '<span class="chip">جدید</span>' : ''}</div>
          <div class="term ${dir === 'en' ? 'en ltr' : ''}">${esc(dir === 'en' ? c.en : c.fa)}</div>
          ${dir === 'en' ? `<button class="btn ghost sm" data-act="speak">${ICON.speak}</button>` : ''}
          <div class="hint">برای دیدن جواب لمس کنید</div>
        </div>
        <div class="back">
          <div class="img-wrap" id="cardImg"></div>
          ${dir === 'fa' ? `<div class="row center-row"><div class="term en ltr">${esc(c.en)}</div><button class="btn ghost sm" data-act="speak">${ICON.speak}</button></div>` : ''}
          ${dir === 'en' && c.fa ? `<div class="meaning">${esc(c.fa)}</div>` : ''}
          ${c.pron ? `<div class="pron" dir="ltr">${esc(c.pron)}</div>` : ''}
          ${c.category ? `<span class="chip" style="margin-bottom:8px">${esc(c.category)}</span>` : ''}
          ${c.desc ? `<p class="desc">${nl2br(c.desc)}</p>` : ''}
          ${c.mnemonic && S.settings.showMnemonic ? `<div class="mnemonic">💡 ${nl2br(c.mnemonic)}</div>` : ''}
          <div class="tools">
            <button class="btn ghost sm" data-act="explain">🤖 توضیح بیشتر</button>
            <button class="btn ghost sm" data-act="edit">✏️ ویرایش</button>
          </div>
        </div>
      </div>
      ${!ss.flipped ? `<button class="btn primary block big" style="margin-top:14px" data-act="flip">نمایش جواب</button>`
        : item.retry ? `<div class="answer-bar two">
            <button class="btn again" data-ans="again">هنوز بلد نیستم<small>دوباره نشان بده</small></button>
            <button class="btn good" data-ans="good">حالا بلدم<small>فردا دوباره</small></button></div>`
        : `<div class="answer-bar">
            <button class="btn again" data-ans="again">بلد نیستم<small>${daysLabel(pv.again)}</small></button>
            <button class="btn hard" data-ans="partial">تا حدی بلدم<small>تأیید در پایان</small></button>
            <button class="btn good" data-ans="good">بلدم<small>${daysLabel(pv.good)}</small></button>
            <button class="btn easy" data-ans="master">کاملاً بلدم<small>جعبه آخر</small></button>
          </div>`}`;
    if (ss.flipped) { renderImages(c, $('#cardImg')); if (S.settings.autoSpeak && dir === 'fa') N.speak(c.en, 'en-US', S.settings.speechRate); }
    else if (S.settings.autoSpeak && dir === 'en') N.speak(c.en, 'en-US', S.settings.speechRate);
  }

  el.onclick = async e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    const ans = e.target.closest('[data-ans]')?.dataset.ans;
    const rev = e.target.closest('[data-rev]')?.dataset.rev;
    if (act === 'quit') return quitSession();
    if (act === 'undo') return undo();
    if (act === 'speak') { e.stopPropagation(); return N.speak(c.en, 'en-US', S.settings.speechRate); }
    if (act === 'explain') return explainDialog(c);
    if (act === 'edit') return cardDialog(c.id, () => renderStudy());
    if (ans) return answer(c, item, ans);
    if (rev !== undefined) return answerReverse(c, item, rev === '1');
    if (act === 'flip' || (!ss.flipped && e.target.closest('#flash'))) { ss.flipped = true; renderStudy(); }
  };
}

async function quitSession() {
  const ss = S.session;
  if (ss?.mode === 'forward' && ss.answered > 0 && ss.idx < ss.items.length) {
    const partial = Object.values(ss.results).filter(r => r.result === 'partial').length;
    if (partial && S.settings.reverseMode !== 'off') {
      if (await confirmBox(`${fa(partial)} لغت «تا حدی بلدم» دارید. مرور برعکس انجام شود تا اگر بلد بودید به جعبه بعد بروند؟`, 'مرور برعکس')) return startReverse();
    }
  }
  S.session = null; scheduleAllReminders(); go('home');
}

function pushUndo(card) {
  const ss = S.session;
  ss.undo.push({ card: { ...card }, idx: ss.idx, items: ss.items.slice(), answered: ss.answered, results: { ...(ss.results || {}) }, stats: ss.stats ? { ...ss.stats } : null, day: { ...S.day }, hist: S.history[S.day.key] || 0 });
  if (ss.undo.length > 30) ss.undo.shift();
}
async function undo() {
  const ss = S.session; const u = ss?.undo.pop(); if (!u) return;
  await saveCard(u.card);
  Object.assign(ss, { idx: u.idx, items: u.items, answered: u.answered, flipped: true });
  if (ss.results) ss.results = u.results;
  if (u.stats) ss.stats = u.stats;
  S.day = u.day; S.history[S.day.key] = u.hist; saveDay();
  renderStudy();
}

async function answer(card, item, ans) {
  const ss = S.session;
  rollDay();
  pushUndo(card);
  if (item.retry) {
    if (ans === 'again') ss.items.splice(Math.min(ss.items.length, ss.idx + 4), 0, { id: card.id, retry: true });
  } else {
    if (!ss.extra) {
      const wasNew = !(card.box > 0);
      await saveCard(grade(card, ans));
      S.day.done++; if (wasNew) S.day.newDone++;
      if (ans !== 'again') S.day.correct++;
    } else if (ans === 'again' || ans === 'master') await saveCard(grade(card, ans));
    S.history[S.day.key] = (S.history[S.day.key] || 0) + 1;
    saveDay();
    ss.results[card.id] = { result: ans, prevBox: card.box || 0, extra: !!ss.extra };
    ss.answered++;
    if (ans === 'again') ss.items.splice(Math.min(ss.items.length, ss.idx + 5), 0, { id: card.id, retry: true });
    if (ans === 'master') toast('⭐ به «حفظ شد» رفت و دیگر مرور نمی‌شود', 2200, { label: 'برگشت', fn: undo });
  }
  ss.idx++; ss.flipped = false;
  renderStudy();
}

async function answerReverse(card, item, known) {
  const ss = S.session;
  pushUndo(card);
  if (!item.extra) await saveCard(reverseGrade(card, item.result, item.prevBox, known));
  else if (known && item.result === 'partial') { /* extra practice: no schedule change */ }
  ss.stats[known ? 'known' : 'unknown']++;
  ss.answered++; ss.idx++; ss.flipped = false;
  renderStudy();
}

function renderDone() {
  const ss = S.session;
  const el = $('#screen-study');
  const r = Object.values(ss.results);
  const cnt = k => r.filter(x => x.result === k).length;
  const partial = cnt('partial');
  const revN = r.filter(x => x.result !== 'master').length;
  const left = todayQueue().queue.length;
  if (S.settings.reverseMode === 'auto' && revN) return startReverse();
  el.innerHTML = `<div class="card done-box">
    <div class="big">🎉</div>
    <h2>آفرین! ${fa(ss.total)} لغت مرور شد</h2>
    <div class="result-grid">
      <div><b class="c-good">${fa(cnt('good'))}</b><small>بلدم</small></div>
      <div><b class="c-easy">${fa(cnt('master'))}</b><small>کاملاً بلدم</small></div>
      <div><b class="c-hard">${fa(partial)}</b><small>تا حدی</small></div>
      <div><b class="c-again">${fa(cnt('again'))}</b><small>بلد نیستم</small></div>
    </div>
    ${revN && S.settings.reverseMode !== 'off' ? `<div class="reverse-offer">
      <b>🔄 مرور برعکس</b>
      <p class="small">این بار معنی فارسی و توضیح را می‌بینید و باید لغت اصلی را به یاد بیاورید.${partial ? ` <b>${fa(partial)} لغت «تا حدی بلدم»</b> فقط با «بلدم» در این مرور به جعبه بعد می‌روند.` : ''}</p>
      <button class="btn primary block" data-act="reverse">شروع مرور برعکس (${fa(revN)} لغت)</button>
    </div>` : ''}
    ${left ? `<button class="btn block" style="margin-top:10px" data-act="more">ادامه مرور (${fa(left)} لغت دیگر)</button>` : ''}
    <button class="btn ghost block" style="margin-top:10px" data-act="home">بازگشت به خانه</button>
  </div>`;
  el.onclick = e => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'reverse') startReverse();
    if (a === 'more') startSession(null, false);
    if (a === 'home') { S.session = null; go('home'); }
  };
  scheduleAllReminders();
}

function renderReverseDone() {
  const ss = S.session;
  const el = $('#screen-study');
  el.innerHTML = `<div class="card done-box">
    <div class="big">✅</div>
    <h2>مرور برعکس تمام شد</h2>
    <div class="result-grid two">
      <div><b class="c-good">${fa(ss.stats.known)}</b><small>بلدم</small></div>
      <div><b class="c-again">${fa(ss.stats.unknown)}</b><small>بلد نیستم</small></div>
    </div>
    <p class="muted small">لغت‌هایی که بلد نبودید فردا دوباره می‌آیند.</p>
    ${todayQueue().queue.length ? `<button class="btn primary block" data-act="more">ادامه مرور امروز</button>` : ''}
    <button class="btn ghost block" style="margin-top:10px" data-act="home">بازگشت به خانه</button>
  </div>`;
  el.onclick = e => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'more') startSession(null, false);
    if (a === 'home') { S.session = null; go('home'); }
  };
  scheduleAllReminders();
}

/* ================= AI explain ================= */
function explainDialog(card) {
  modal(`<div class="row between"><h3 style="margin:0">🤖 <span class="ltr">${esc(card.en)}</span></h3><button class="icon-btn" data-x>${ICON.close}</button></div>
    <div id="exOut" style="margin:12px 0;min-height:60px">${busyHTML('در حال دریافت توضیح…')}</div>
    <div class="row"><input type="text" id="exQ" class="grow" placeholder="سؤال خودتان را بپرسید…"><button class="btn primary" id="exAsk">بپرس</button></div>
    <button class="btn ghost block sm" style="margin-top:10px" id="exSave" disabled>افزودن این توضیح به کارت</button>`, {
    onOpen: (m, close) => {
      $('[data-x]', m).onclick = close;
      let last = '';
      const run = async q => {
        $('#exOut', m).innerHTML = busyHTML();
        try {
          const j = await askJSON(S.settings, explainPrompt(card, q));
          last = j.text || '';
          $('#exOut', m).innerHTML = `<div style="white-space:pre-wrap">${esc(last)}</div>`;
          $('#exSave', m).disabled = !last;
        } catch (err) { $('#exOut', m).innerHTML = `<div class="err">${esc(err.message)}</div>`; }
      };
      $('#exAsk', m).onclick = () => { const q = $('#exQ', m).value.trim(); if (q) run(q); };
      $('#exSave', m).onclick = async () => {
        const c = cardById(card.id); await saveCard({ ...c, desc: (c.desc ? c.desc + '\n' : '') + last }); toast('به توضیح کارت اضافه شد'); close();
        if (S.screen === 'study') renderStudy();
      };
      run('');
    },
  });
}

/* ================= card editor ================= */
async function cardDialog(cardId, after) {
  const card = cardById(cardId); if (!card) return;
  modal(`<div class="row between"><h3 style="margin:0">ویرایش لغت</h3><button class="icon-btn" data-x>${ICON.close}</button></div>
    <div class="sec-label">تصویرها <span class="small muted">(اولی تصویر اصلی است)</span></div>
    <div class="img-grid" id="eImgs"></div>
    <div class="row wrap gap6" style="margin-bottom:14px">
      <button class="btn ghost sm" data-a="imgCam">📷 دوربین</button>
      <button class="btn ghost sm" data-a="imgGal">🖼 گالری</button>
      <button class="btn ghost sm" data-a="imgSearch">🔎 جستجوی تصویر</button>
    </div>
    <label class="field"><span>لغت انگلیسی/لاتین</span><div class="row"><input type="text" class="ltr grow" id="eEn" value="${esc(card.en)}" dir="ltr"><button class="btn ghost sm" data-a="speak">${ICON.speak}</button></div></label>
    <label class="field"><span>معنی فارسی</span><input type="text" id="eFa" value="${esc(card.fa)}"></label>
    <label class="field"><span>تلفظ</span><input type="text" id="ePron" value="${esc(card.pron)}" placeholder="/ˈæs.kə.rɪs/ | اَسکَریس"></label>
    <label class="field"><span>زیرگروه</span><input type="text" id="eCat" value="${esc(card.category)}"></label>
    <label class="field"><span>توضیح کوتاه</span><textarea id="eDesc">${esc(card.desc)}</textarea></label>
    <label class="field"><span>نکته حفظ کردن</span><textarea id="eMn" style="min-height:60px">${esc(card.mnemonic)}</textarea></label>
    <div class="row gap6">
      <label class="field grow"><span>دسته</span><select id="eDeck">${S.decks.map(d => `<option value="${d.id}" ${d.id === card.deckId ? 'selected' : ''}>${esc(d.emoji)} ${esc(d.name)}</option>`).join('')}</select></label>
      <label class="field grow"><span>جعبه</span><select id="eBox">${BOX_NAMES.map((n, i) => `<option value="${i}" ${i === (card.box || 0) ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    </div>
    <div class="small muted" style="margin-bottom:12px">مرور: ${fa(card.reviews || 0)} بار${card.due && card.box > 0 && card.box < MASTERED ? ` · مرور بعدی: ${new Date(card.due).toLocaleDateString('fa-IR')}` : ''}</div>
    <div class="row gap6"><button class="btn primary grow" data-a="save">ذخیره</button><button class="btn" data-a="ai">✨ تکمیل با AI</button></div>
    <div class="row gap6" style="margin-top:10px">
      <button class="btn grow sm" data-a="jpg">🖼 کارت JPG</button>
      <button class="btn grow sm" data-a="suspend">${card.suspended ? 'فعال کردن' : 'معلق کردن'}</button>
      <button class="btn danger grow sm" data-a="del">حذف</button>
    </div>`, {
    cls: 'tall',
    onOpen: (m, close) => {
      $('[data-x]', m).onclick = close;
      const drawImgs = async () => {
        const imgs = await cardImages(cardById(cardId));
        $('#eImgs', m).innerHTML = imgs.length ? imgs.map((im, i) => `<div class="im ${i === 0 ? 'main' : ''}"><img src="${im.d}">
          <div class="im-tools">${i ? `<button data-main="${im.k}" title="تصویر اصلی">⭐</button>` : '<span>اصلی</span>'}<button data-rm="${im.k}" title="حذف">🗑</button></div></div>`).join('')
          : '<div class="small muted pad">هنوز تصویری ندارد</div>';
      };
      drawImgs();
      const addFiles = async files => {
        for (const f of files) { try { await addImage(cardId, await shrinkBlob(f, 900, 0.82)); } catch { toast('تصویر خوانده نشد'); } }
        drawImgs();
      };
      m.onclick = async e => {
        const mainK = e.target.closest('[data-main]')?.dataset.main;
        if (mainK) { await setMainImage(cardId, mainK); return drawImgs(); }
        const rmK = e.target.closest('[data-rm]')?.dataset.rm;
        if (rmK) { await removeImage(cardId, rmK); return drawImgs(); }
        const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
        const cur = cardById(cardId);
        if (a === 'imgCam') return pickFile('#pickCamera', addFiles);
        if (a === 'imgGal') return pickFile('#pickGallery', addFiles);
        if (a === 'imgSearch') return imageSearchDialog(cur, drawImgs);
        if (a === 'speak') return N.speak($('#eEn', m).value, 'en-US', S.settings.speechRate);
        if (a === 'save') {
          const en = $('#eEn', m).value.trim(), f = $('#eFa', m).value.trim();
          if (!en && !f) return toast('لغت خالی است');
          let c = { ...cur, en, fa: f, pron: $('#ePron', m).value.trim(), category: $('#eCat', m).value.trim(), desc: $('#eDesc', m).value.trim(), mnemonic: $('#eMn', m).value.trim(), deckId: $('#eDeck', m).value };
          const nb = +$('#eBox', m).value;
          if (nb !== (cur.box || 0)) c = nb === 0 ? { ...c, box: 0, due: null } : placeIn(c, nb);
          await saveCard(c); close(); toast('ذخیره شد'); after?.(); scheduleAllReminders();
        }
        if (a === 'ai') {
          const b = e.target.closest('button'); b.innerHTML = busyHTML(''); b.disabled = true;
          try {
            const [r] = normalizeItems(await askJSON(S.settings, enrichPrompt([[ $('#eEn', m).value, $('#eFa', m).value ].filter(Boolean).join(' - ')], deckById(cur.deckId)?.name)));
            if (r) {
              const fill = (id, v) => { const x = $(id, m); if (v && (!x.value.trim() || confirmAll)) x.value = v; };
              const confirmAll = !!($('#eDesc', m).value.trim() && await confirmBox('فیلدهای پرشده هم با متن هوش مصنوعی جایگزین شوند؟', 'جایگزین کن'));
              fill('#eFa', r.fa); fill('#ePron', r.pron); fill('#eCat', r.category); fill('#eDesc', r.desc); fill('#eMn', r.mnemonic);
              if (!$('#eEn', m).value.trim()) $('#eEn', m).value = r.en;
              toast('پر شد؛ برای ذخیره «ذخیره» را بزنید');
            }
          } catch (err) { alertBox('خطا', esc(err.message)); }
          b.innerHTML = '✨ تکمیل با AI'; b.disabled = false;
        }
        if (a === 'jpg') {
          toast(busyHTML('ساخت کارت…'), 0);
          try { const out = await exportCards('jpg', [cur], { getImage: mainImage }); await N.saveFile(out.name, out.blob); hideToast(); }
          catch (err) { toast('خطا: ' + esc(err.message), 4000); }
        }
        if (a === 'suspend') { await saveCard({ ...cur, suspended: !cur.suspended }); close(); after?.(); }
        if (a === 'del') {
          if (!await confirmBox('این لغت حذف شود؟', 'حذف', true)) return;
          await deleteCardData(cur);
          S.cards = S.cards.filter(x => x.id !== cardId);
          if (S.session) S.session.items = S.session.items.filter((it, i) => i < S.session.idx || it.id !== cardId);
          close(); after?.();
        }
      };
    },
  });
}

function imageSearchDialog(card, after) {
  modal(`<div class="row between"><h3 style="margin:0">🔎 جستجوی تصویر</h3><button class="icon-btn" data-x>${ICON.close}</button></div>
    <div class="row gap6" style="margin:10px 0"><input type="search" id="isQ" class="grow ltr" dir="ltr" value="${esc(card.imgQuery || card.en)}"><button class="btn primary" id="isGo">جستجو</button></div>
    <p class="small muted" style="margin:0 0 8px">روی هر تصویر بزنید تا به کارت اضافه و در گوشی ذخیره شود. (برای جستجو اینترنت لازم است)</p>
    <div class="pick-grid" id="isRes"></div>`, {
    cls: 'tall',
    onOpen: (m, close) => {
      $('[data-x]', m).onclick = () => { close(); after?.(); };
      const run = async () => {
        $('#isRes', m).innerHTML = `<div class="pad">${busyHTML('در حال جستجو…')}</div>`;
        const list = await searchImages($('#isQ', m).value.trim() || card.en);
        $('#isRes', m).innerHTML = list.length ? list.map(u => `<button data-u="${esc(u)}"><img src="${esc(u)}" loading="lazy"></button>`).join('')
          : `<div class="pad muted">چیزی پیدا نشد؛ عبارت دیگری امتحان کنید (انگلیسی بهتر جواب می‌دهد).${IMG.lastImageError ? `<br><span class="small err ltr">${esc(IMG.lastImageError)}</span>` : ''}</div>`;
      };
      $('#isGo', m).onclick = run;
      $('#isQ', m).onkeydown = e => { if (e.key === 'Enter') run(); };
      $('#isRes', m).onclick = async e => {
        const b = e.target.closest('[data-u]'); if (!b || b.classList.contains('added')) return;
        b.classList.add('loading');
        try { await addImage(card.id, await toDataURL(b.dataset.u, 900)); b.classList.remove('loading'); b.classList.add('added'); toast('✅ اضافه شد'); }
        catch { b.classList.remove('loading'); toast('دانلود این تصویر نشد'); }
      };
      run();
    },
  });
}

/* ================= ADD ================= */
function renderAdd() {
  const el = $('#screen-add');
  const A = S.add;
  if (!A.deckId || !deckById(A.deckId)) A.deckId = S.decks[S.decks.length - 1].id;
  const deckSel = `<label class="field"><span>به کدام دسته اضافه شود؟</span>
    <div class="row"><select id="aDeck" class="grow">${S.decks.map(d => `<option value="${d.id}" ${d.id === A.deckId ? 'selected' : ''}>${esc(d.emoji)} ${esc(d.name)}</option>`).join('')}</select>
    <button class="btn" data-act="newDeck">+ جدید</button></div></label>`;
  const subj = ph => `<label class="field"><span>موضوع (اختیاری؛ دقت را بالا می‌برد)</span><input type="text" id="aSubj" placeholder="${ph}" value="${esc(A.subject || '')}"></label>`;
  const busyBtn = (act, label, disabled) => `<button class="btn primary block big" data-act="${act}" ${disabled || A.busy ? 'disabled' : ''}>${A.busy ? busyHTML(A.busyText) : label}</button>`;
  let body = '';
  if (A.results.length) {
    const existing = new Set(S.cards.filter(c => c.deckId === A.deckId).map(c => (c.en || c.fa).toLowerCase()));
    const sel = A.results.filter(r => r.on).length;
    const missing = A.results.filter(r => r.on && (!r.fa || !r.desc || !r.en)).length;
    const shown = A.results.slice(0, 200);
    body = `<div class="card">
      <div class="row between"><h3 style="margin:0">${fa(A.results.length)} لغت آماده شد</h3>
      <button class="btn ghost sm" data-act="toggleAll">${sel === A.results.length ? 'هیچ‌کدام' : 'انتخاب همه'}</button></div>
      <p class="small muted">همه بخش‌ها قابل ویرایش است. تیک موارد اضافه را بردارید.</p>
      ${shown.map((r, i) => `<div class="result-item ${r.on ? '' : 'off'}" data-i="${i}">
        <div class="row"><input type="checkbox" data-f="on" ${r.on ? 'checked' : ''}>
          <input type="text" class="grow ltr" dir="ltr" data-f="en" value="${esc(r.en)}" placeholder="English"></div>
        <div class="row" style="margin-top:6px"><input type="text" class="grow" data-f="fa" value="${esc(r.fa)}" placeholder="معنی فارسی"><input type="text" style="width:36%" data-f="category" value="${esc(r.category)}" placeholder="زیرگروه"></div>
        <textarea data-f="desc" placeholder="توضیح">${esc(r.desc)}</textarea>
        <textarea data-f="mnemonic" placeholder="نکته حفظ کردن" class="mn">${esc(r.mnemonic)}</textarea>
        ${existing.has((r.en || r.fa).toLowerCase()) ? '<div class="dup">⚠️ این لغت قبلاً در این دسته هست</div>' : ''}
      </div>`).join('')}
      ${A.results.length > shown.length ? `<p class="small muted">${fa(A.results.length - shown.length)} لغت دیگر هم هست که بعد از ذخیره در «لغت‌ها» قابل ویرایش است.</p>` : ''}
      ${deckSel}
      ${missing && S.settings.apiKey ? `<label class="check"><input type="checkbox" id="aComplete" ${S.settings.aiComplete ? 'checked' : ''}> <span>تکمیل خودکار ${fa(missing)} لغتِ ناقص با هوش مصنوعی (معنی، توضیح، تلفظ، نکته)</span></label>` : ''}
      <label class="check"><input type="checkbox" id="aImgs" ${S.settings.autoImages ? 'checked' : ''}> <span>پیدا کردن و ذخیره خودکار تصویر برای هر لغت</span></label>
      <div class="row">${busyBtn('saveResults', `افزودن ${fa(sel)} لغت به لایتنر`)}<button class="btn" data-act="discard">لغو</button></div>
    </div>`;
  } else if (A.mode === 'photo') {
    body = `<div class="card">
      ${deckSel}${subj('مثلاً انگل‌شناسی - نماتودها')}
      <div class="row gap6">
        <button class="btn big grow" data-act="camera">📷 عکس با دوربین</button>
        <button class="btn big grow" data-act="gallery">🖼 از گالری</button>
      </div>
      ${A.pages.length ? `<div class="thumbs">${A.pages.map((p, i) => `<div class="t"><img src="${p.thumb}"><button data-rm="${i}">×</button></div>`).join('')}</div>` : '<p class="small muted">چند صفحه را می‌توانید با هم انتخاب کنید. عکس را صاف، روشن و بدون سایه بگیرید.</p>'}
      ${busyBtn('extract', '✨ استخراج لغت‌ها با هوش مصنوعی', !A.pages.length)}
    </div>`;
  } else if (A.mode === 'file') {
    body = `<div class="card">
      ${deckSel}${subj('مثلاً فارماکولوژی - آنتی‌بیوتیک‌ها')}
      <div class="drop" data-act="pickImport">
        <div style="font-size:34px">📂</div>
        <b>انتخاب فایل</b>
        <div class="small muted">اکسل (xlsx, csv)، Word (docx, doc)، PDF، متن (txt)، عکس (jpg, png) یا فایل پشتیبان</div>
      </div>
      ${A.busy ? `<p class="center">${busyHTML(A.busyText)}</p>` : ''}
      <details class="help"><summary>فایل باید چه شکلی باشد؟</summary>
        <ul class="small">
          <li><b>اکسل/جدول Word:</b> ستون‌هایی مثل «لغت»، «معنی»، «توضیح» (یا English, Persian, Description). بدون سرستون: ستون اول لغت، دوم معنی، سوم توضیح.</li>
          <li><b>TXT:</b> هر لغت در یک خط؛ مثلاً <span class="ltr">Metformin - متفورمین - داروی دیابت</span></li>
          <li><b>متن کتاب یا جزوه (Word/PDF):</b> هوش مصنوعی اصطلاحات را خودش پیدا می‌کند.</li>
          <li><b>PDF اسکن‌شده و عکس:</b> هوش مصنوعی صفحه‌ها را می‌خواند.</li>
          <li>لغت‌هایی که معنی یا توضیح ندارند با هوش مصنوعی کامل می‌شوند.</li>
        </ul>
      </details>
    </div>`;
  } else if (A.mode === 'text') {
    body = `<div class="card">
      ${deckSel}
      <label class="field"><span>هر لغت در یک خط (انگلیسی، فارسی یا هر دو)</span>
      <textarea id="aText" dir="auto" style="min-height:170px" placeholder="Ascaris lumbricoides&#10;Taenia solium - تنیا سولیوم&#10;Metformin">${esc(A.text || '')}</textarea></label>
      ${subj('مثلاً فارماکولوژی - دیابت')}
      ${busyBtn('enrich', '✨ ساخت کارت کامل با هوش مصنوعی')}
      <button class="btn block" style="margin-top:8px" data-act="plain">افزودن بدون هوش مصنوعی</button>
    </div>`;
  } else {
    const M = A.manual || {};
    body = `<div class="card">
      ${deckSel}
      <label class="field"><span>لغت انگلیسی/لاتین</span><input type="text" id="mEn" dir="ltr" class="ltr" value="${esc(M.en || '')}"></label>
      <label class="field"><span>معنی فارسی</span><input type="text" id="mFa" value="${esc(M.fa || '')}"></label>
      <button class="btn block" data-act="manualAI" style="margin-bottom:12px">${A.busy ? busyHTML('') : '✨ پر کردن بقیه با هوش مصنوعی'}</button>
      <label class="field"><span>تلفظ (اختیاری)</span><input type="text" id="mPron" value="${esc(M.pron || '')}"></label>
      <label class="field"><span>زیرگروه (اختیاری)</span><input type="text" id="mCat" value="${esc(M.category || '')}"></label>
      <label class="field"><span>توضیح کوتاه (اختیاری)</span><textarea id="mDesc">${esc(M.desc || '')}</textarea></label>
      <label class="field"><span>نکته حفظ کردن (اختیاری)</span><textarea id="mMn" style="min-height:50px">${esc(M.mnemonic || '')}</textarea></label>
      <label class="check"><input type="checkbox" id="aImgs" ${S.settings.autoImages ? 'checked' : ''}> <span>تصویر خودکار پیدا شود</span></label>
      <button class="btn primary block big" data-act="manualSave">ذخیره و افزودن تصویر</button>
    </div>`;
  }
  el.innerHTML = `${A.results.length ? '' : `<div class="add-modes">
      <button data-mode="photo" class="${A.mode === 'photo' ? 'on' : ''}">${ICON.camera}عکس کتاب</button>
      <button data-mode="file" class="${A.mode === 'file' ? 'on' : ''}">${ICON.file}فایل</button>
      <button data-mode="text" class="${A.mode === 'text' ? 'on' : ''}">${ICON.text}لیست</button>
      <button data-mode="manual" class="${A.mode === 'manual' ? 'on' : ''}">${ICON.pen}دستی</button>
    </div>`}${body}
    ${!S.settings.apiKey && !A.results.length ? `<div class="card small notice">⚠️ هوش مصنوعی هنوز وصل نشده. <a href="#" data-act="goAI">اتصال رایگان در تنظیمات</a></div>` : ''}`;

  el.oninput = e => {
    const t = e.target;
    if (t.id === 'aSubj') A.subject = t.value;
    if (t.id === 'aText') A.text = t.value;
    if (/^m(En|Fa|Pron|Cat|Desc|Mn)$/.test(t.id)) { A.manual = A.manual || {}; A.manual[{ mEn: 'en', mFa: 'fa', mPron: 'pron', mCat: 'category', mDesc: 'desc', mMn: 'mnemonic' }[t.id]] = t.value; }
    const ri = t.closest('[data-i]');
    if (ri && t.dataset.f && t.dataset.f !== 'on') A.results[+ri.dataset.i][t.dataset.f] = t.value;
  };
  el.onchange = e => {
    const t = e.target;
    if (t.id === 'aDeck') { A.deckId = t.value; if (A.results.length) renderAdd(); }
    if (t.dataset.f === 'on') { const i = +t.closest('[data-i]').dataset.i; A.results[i].on = t.checked; t.closest('.result-item').classList.toggle('off', !t.checked); }
    if (t.id === 'aImgs') { S.settings.autoImages = t.checked; saveSettings(); }
    if (t.id === 'aComplete') { S.settings.aiComplete = t.checked; saveSettings(); }
  };
  el.onclick = async e => {
    const mode = e.target.closest('[data-mode]')?.dataset.mode;
    if (mode) { A.mode = mode; return renderAdd(); }
    const rm = e.target.closest('[data-rm]')?.dataset.rm;
    if (rm !== undefined) { A.pages.splice(+rm, 1); return renderAdd(); }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    e.preventDefault();
    if (act === 'goAI') { go('settings'); return setTimeout(() => $('#sec-ai')?.scrollIntoView({ behavior: 'smooth' }), 50); }
    if (act === 'newDeck') return deckDialog(null, d => { A.deckId = d.id; renderAdd(); });
    if (act === 'camera') return pickFile('#pickCamera', addPages);
    if (act === 'gallery') return pickFile('#pickGallery', addPages);
    if (act === 'pickImport') return pickFile('#pickImport', importFiles, IMPORT_ACCEPT);
    if (act === 'extract') return extractPages();
    if (act === 'enrich') return enrichText();
    if (act === 'plain') return plainText();
    if (act === 'toggleAll') { const all = A.results.every(r => r.on); A.results.forEach(r => r.on = !all); return renderAdd(); }
    if (act === 'discard') { if (await confirmBox('نتایج کنار گذاشته شود؟')) { A.results = []; renderAdd(); } return; }
    if (act === 'saveResults') return saveResults();
    if (act === 'manualSave') return manualSave();
    if (act === 'manualAI') return manualAI();
  };
}

function setBusy(on, text = '') { S.add.busy = on; S.add.busyText = text; if (S.screen === 'add') renderAdd(); }
const needAI = () => { if (S.settings.apiKey) return true; toast('ابتدا هوش مصنوعی را در تنظیمات وصل کنید', 3500); go('settings'); setTimeout(() => $('#sec-ai')?.scrollIntoView(), 50); return false; };
const subjectOf = () => (S.add.subject || deckById(S.add.deckId)?.name || '').trim();

async function addPages(files) {
  for (const f of files) { try { S.add.pages.push(await pageToBase64(f)); } catch { toast('یکی از عکس‌ها خوانده نشد'); } }
  renderAdd();
}

function setResults(items) {
  const A = S.add;
  const seen = new Set();
  const existing = new Set(S.cards.filter(c => c.deckId === A.deckId).map(c => (c.en || c.fa).toLowerCase()));
  A.results = items.filter(r => { const k = (r.en || r.fa || '').toLowerCase(); if (!k || seen.has(k)) return false; seen.add(k); return true; })
    .map(r => ({ en: '', fa: '', pron: '', category: '', desc: '', mnemonic: '', wiki: '', imgQuery: '', ...r, on: !existing.has((r.en || r.fa).toLowerCase()) }));
  if (!A.results.length) toast('لغتی پیدا نشد', 4000);
  renderAdd();
}

async function aiOverPages(pages) {
  const all = []; let lastErr = null, failed = 0;
  for (let i = 0; i < pages.length; i++) {
    setBusy(true, `هوش مصنوعی در حال خواندن صفحه ${fa(i + 1)} از ${fa(pages.length)}…`);
    try { all.push(...normalizeItems(await askJSON(S.settings, extractPrompt(subjectOf()), [pages[i]], t => setBusy(true, t)))); }
    catch (err) { lastErr = err; failed++; if (err.status === 401 || err.status === 403) break; }
  }
  setBusy(false);
  if (!all.length && lastErr) { alertBox('خطا', esc(lastErr.message)); return null; }
  if (failed) toast(`${fa(failed)} صفحه خوانده نشد: ${esc(lastErr.message)}`, 7000);
  return all;
}

async function extractPages() {
  if (!needAI()) return;
  const all = await aiOverPages(S.add.pages);
  if (all) { S.add.pages = []; setResults(all); }
}

async function aiOverText(text) {
  const chunks = [];
  for (let i = 0; i < text.length; i += 5000) chunks.push(text.slice(i, i + 5000));
  const all = []; let lastErr = null, failed = 0;
  for (let i = 0; i < chunks.length; i++) {
    setBusy(true, `هوش مصنوعی در حال پیدا کردن اصطلاحات (${fa(i + 1)}/${fa(chunks.length)})…`);
    try { all.push(...normalizeItems(await askJSON(S.settings, textExtractPrompt(chunks[i], subjectOf()), [], t => setBusy(true, t)))); }
    catch (err) { lastErr = err; failed++; if (err.status === 401 || err.status === 403) break; }
  }
  setBusy(false);
  if (!all.length && lastErr) { alertBox('خطا', esc(lastErr.message)); return null; }
  if (failed) toast(`بخشی از متن پردازش نشد: ${esc(lastErr.message)}`, 7000);
  return all;
}

async function importFiles(files) {
  const rows = [], pages = [], texts = [];
  let backup = null;
  try {
    for (const f of files) {
      setBusy(true, `خواندن «${f.name}»…`);
      const r = await readFile(f, t => setBusy(true, t));
      if (r.kind === 'rows') rows.push(...r.rows);
      if (r.kind === 'images') { pages.push(...r.pages); if (r.note) toast(r.note, 4000); }
      if (r.kind === 'text') texts.push(r.text);
      if (r.kind === 'backup') backup = r.data;
    }
  } catch (err) { setBusy(false); return alertBox('فایل خوانده نشد', esc(err.message)); }
  setBusy(false);
  if (backup) return importBackupData(backup);
  const items = [...rows];
  if ((pages.length || texts.length) && !needAI()) return;
  if (pages.length) { const r = await aiOverPages(pages); if (r) items.push(...r); }
  if (texts.length) { const r = await aiOverText(texts.join('\n\n')); if (r) items.push(...r); }
  setResults(items);
}

function parseLines(text) { return text.split(/\n+/).map(s => s.trim()).filter(Boolean).slice(0, 500); }
async function enrichText() {
  if (!needAI()) return;
  const lines = parseLines(S.add.text || '');
  if (!lines.length) return toast('حداقل یک لغت بنویسید');
  const out = await enrichLines(lines);
  if (out) { S.add.text = ''; setResults(out); }
}
// Small batches, two at a time; a failed batch is retried once and never stops the others.
// Returns one item per input line (lines the AI could not handle are kept as typed).
async function enrichLines(lines) {
  const B = 8;
  const batches = [];
  for (let i = 0; i < lines.length; i += B) batches.push({ start: i, lines: lines.slice(i, i + B) });
  const out = new Array(lines.length).fill(null);
  let done = 0, lastErr = null, failed = 0, stop = false;
  const runOne = async b => {
    for (let attempt = 0; attempt < 2 && !stop; attempt++) {
      try {
        const items = normalizeItems(await askJSON(S.settings, enrichPrompt(b.lines, subjectOf()), [], t => setBusy(true, t)));
        items.slice(0, b.lines.length).forEach((it, k) => out[b.start + k] = it);
        return;
      } catch (err) { lastErr = err; if (err.status === 401 || err.status === 403) { stop = true; return; } }
    }
    failed += b.lines.length;
  };
  const queue = batches.slice();
  setBusy(true, `ساخت کارت‌ها با هوش مصنوعی ۰/${fa(lines.length)}…`);
  await Promise.all([0, 1].map(async () => {
    while (queue.length && !stop) {
      const b = queue.shift();
      await runOne(b);
      done += b.lines.length;
      setBusy(true, `ساخت کارت‌ها با هوش مصنوعی ${fa(Math.min(done, lines.length))}/${fa(lines.length)}…`);
    }
  }));
  setBusy(false);
  const got = out.filter(Boolean).length;
  if (!got && lastErr) { alertBox('خطا', esc(lastErr.message)); return null; }
  if (failed || stop) toast(`${fa(lines.length - got)} لغت با هوش مصنوعی کامل نشد${lastErr ? ': ' + esc(lastErr.message) : ''}. بعداً با «✨ تکمیل با AI» در ویرایش لغت کاملشان کنید.`, 8000);
  return out.map((it, i) => it || { en: /[\u0600-\u06FF]/.test(lines[i]) ? '' : lines[i].split(' - ')[0], fa: /[\u0600-\u06FF]/.test(lines[i]) ? lines[i] : '', desc: '' });
}
function plainText() {
  const lines = parseLines(S.add.text || '');
  if (!lines.length) return toast('حداقل یک لغت بنویسید');
  const isFa = s => /[\u0600-\u06FF]/.test(s || '');
  S.add.text = '';
  setResults(lines.map(l => {
    const parts = l.split(/\t|\s+[-–—:=|]\s+/).map(s => s.trim());
    const en = parts.find(p => !isFa(p)) || '';
    const f = parts.find(p => isFa(p)) || '';
    const desc = parts.filter(p => p !== en && p !== f).join(' – ');
    return { en, fa: f, desc };
  }));
}

async function saveResults() {
  const A = S.add;
  let chosen = A.results.filter(r => r.on && (r.en || r.fa));
  if (!chosen.length) return toast('هیچ لغتی انتخاب نشده');
  const incomplete = chosen.filter(r => !r.fa || !r.desc || !r.en);
  if (incomplete.length && S.settings.apiKey && S.settings.aiComplete && $('#aComplete')?.checked !== false) {
    const lines = incomplete.map(r => [r.en, r.fa, r.desc].filter(Boolean).join(' - '));
    const filled = await enrichLines(lines);
    if (filled) incomplete.forEach((r, i) => {
      const f = filled[i]; if (!f) return;
      for (const k of ['en', 'fa', 'pron', 'category', 'desc', 'mnemonic', 'wiki', 'imgQuery']) if (!r[k] && f[k]) r[k] = f[k];
    });
  }
  const now = Date.now();
  const auto = S.settings.autoImages;
  const cards = chosen.map((r, i) => ({
    id: uid(), deckId: A.deckId, en: r.en, fa: r.fa, pron: r.pron || '', category: r.category || '', desc: r.desc || '', mnemonic: r.mnemonic || '',
    wiki: r.wiki || '', imgQuery: r.imgQuery || '', box: 0, due: null, created: now + i, reviews: 0, lapses: 0,
    imgs: [], thumb: null, imgStatus: auto && r.en ? 'pending' : 'none',
  }));
  S.cards.push(...cards);
  await db.putMany('cards', cards);
  A.results = [];
  toast(`✅ ${fa(cards.length)} لغت به لایتنر اضافه شد`);
  if (auto) queueImages(cards.filter(c => c.en));
  scheduleAllReminders();
  go('home');
  return cards;
}

async function manualAI() {
  if (!needAI()) return;
  const M = S.add.manual || {};
  if (!M.en && !M.fa) return toast('اول لغت را بنویسید');
  setBusy(true, '');
  try {
    const [r] = normalizeItems(await askJSON(S.settings, enrichPrompt([[M.en, M.fa].filter(Boolean).join(' - ')], subjectOf())));
    if (r) for (const k of ['en', 'fa', 'pron', 'category', 'desc', 'mnemonic', 'wiki', 'imgQuery']) if (!M[k] && r[k]) M[k] = r[k];
    S.add.manual = M;
  } catch (err) { alertBox('خطا', esc(err.message)); }
  setBusy(false);
}
async function manualSave() {
  const M = S.add.manual || {};
  if (!M.en && !M.fa) return toast('لغت را بنویسید');
  const c = {
    id: uid(), deckId: S.add.deckId, en: (M.en || '').trim(), fa: (M.fa || '').trim(), pron: M.pron || '', category: M.category || '', desc: M.desc || '', mnemonic: M.mnemonic || '',
    wiki: M.wiki || '', imgQuery: M.imgQuery || '', box: 0, due: null, created: Date.now(), reviews: 0, lapses: 0, imgs: [], thumb: null,
    imgStatus: S.settings.autoImages && M.en ? 'pending' : 'none',
  };
  await saveCard(c);
  S.add.manual = {};
  renderAdd();
  if (c.imgStatus === 'pending') await autoImage(c);
  toast('✅ ذخیره شد');
  scheduleAllReminders();
  cardDialog(c.id, () => { if (S.screen === 'add') renderAdd(); });
}

/* ================= WORDS ================= */
const FILTERS = [['all', 'همه'], ['new', 'جدید'], ['learning', 'در حال یادگیری'], ['mastered', 'حفظ شده'], ['suspended', 'معلق']];
function filteredCards() {
  const W = S.words; const q = W.q.trim().toLowerCase();
  return S.cards.filter(c => (!W.deckId || c.deckId === W.deckId) &&
    (W.filter === 'all' || (W.filter === 'new' && !(c.box > 0)) || (W.filter === 'learning' && c.box > 0 && c.box < MASTERED) ||
      (W.filter === 'mastered' && c.box >= MASTERED) || (W.filter === 'suspended' && c.suspended)) &&
    (!q || `${c.en} ${c.fa} ${c.category || ''} ${c.desc || ''}`.toLowerCase().includes(q)))
    .sort((a, b) => b.created - a.created);
}
function renderWords() {
  const el = $('#screen-words');
  const W = S.words;
  $('#headerActions').innerHTML = `<button class="icon-btn" id="hExport" aria-label="خروجی">${ICON.export}</button>`;
  $('#hExport').onclick = () => exportDialog();
  el.innerHTML = `<div class="card" style="padding:12px">
      <input type="search" id="wQ" placeholder="🔍 جستجو در لغت، معنی، توضیح…" value="${esc(W.q)}">
      <div class="row" style="margin-top:8px"><select id="wDeck" class="grow"><option value="">همه دسته‌ها</option>${S.decks.map(d => `<option value="${d.id}" ${d.id === W.deckId ? 'selected' : ''}>${esc(d.emoji)} ${esc(d.name)}</option>`).join('')}</select>
      ${W.deckId ? '<button class="btn" data-act="editDeck">✏️</button>' : ''}</div>
      <div class="chips">${FILTERS.map(([k, l]) => `<button data-filter="${k}" class="${W.filter === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    </div>
    <div class="row gap6" style="margin-bottom:12px">
      <button class="btn grow sm" data-act="import">📥 وارد کردن فایل</button>
      <button class="btn grow sm" data-act="export">📤 خروجی گرفتن</button>
    </div>
    <div class="card" id="wList" style="padding:4px 14px"></div>`;
  $('#wQ').oninput = e => { W.q = e.target.value; renderWordList(); };
  $('#wDeck').onchange = e => { W.deckId = e.target.value; renderWords(); };
  el.onclick = e => {
    const f = e.target.closest('[data-filter]')?.dataset.filter;
    if (f) { W.filter = f; return renderWords(); }
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'editDeck') return deckDialog(deckById(W.deckId));
    if (a === 'export') return exportDialog();
    if (a === 'import') { S.add.mode = 'file'; if (W.deckId) S.add.deckId = W.deckId; go('add'); return setTimeout(() => pickFile('#pickImport', importFiles, IMPORT_ACCEPT), 100); }
    const id = e.target.closest('[data-card]')?.dataset.card;
    if (id) cardDialog(id, () => renderWordList());
  };
  renderWordList();
}
function renderWordList() {
  const box = $('#wList'); if (!box) return;
  const list = filteredCards();
  if (!list.length) { box.innerHTML = `<div class="empty"><div class="big">📭</div>لغتی نیست</div>`; return; }
  const shown = list.slice(0, 400);
  box.innerHTML = `<div class="small muted" style="padding:8px 0">${fa(list.length)} لغت</div>` + shown.map(c => `<div class="word-row" data-card="${c.id}">
      ${c.thumb ? `<img src="${c.thumb}" loading="lazy" alt="">` : `<div class="ph">${c.imgStatus === 'pending' ? '<span class="spinner sm"></span>' : '🖼'}</div>`}
      <div class="grow"><div class="en ltr">${esc(c.en)}</div><div class="fa">${esc(c.fa)}</div></div>
      <span class="box-badge ${c.box >= MASTERED ? 'gold' : ''}">${c.suspended ? 'معلق' : BOX_LABELS[Math.min(c.box || 0, MASTERED)]}</span>
    </div>`).join('') + (list.length > shown.length ? `<p class="small muted center">${fa(list.length - shown.length)} مورد دیگر؛ جستجو کنید</p>` : '');
}

/* ================= export / import ================= */
function exportDialog() {
  const W = S.words;
  const filtered = filteredCards();
  modal(`<h3>📤 خروجی گرفتن از لغت‌ها</h3>
    <div class="seg" id="exScope" style="margin-bottom:12px">
      <button data-v="all" class="${filtered.length === S.cards.length ? 'on' : ''}">همه (${fa(S.cards.length)})</button>
      ${filtered.length !== S.cards.length ? `<button data-v="filtered" class="on">فهرست فعلی (${fa(filtered.length)})</button>` : ''}
    </div>
    <div class="fmt-grid">${EXPORT_FORMATS.map(f => `<button data-fmt="${f.id}"><span>${f.icon}</span>${f.label}</button>`).join('')}</div>
    <p class="small muted">فایل در پوشه Documents/LeitnerMed گوشی ذخیره می‌شود و می‌توانید آن را در تلگرام، واتساپ یا گوگل‌درایو بفرستید. «پشتیبان کامل» همه چیز (حتی تصویرها و پیشرفت) را برای بازگردانی نگه می‌دارد.</p>
    <div id="exStatus"></div>`, {
    onOpen: (m, close) => {
      let scope = filtered.length === S.cards.length ? 'all' : 'filtered';
      $('#exScope', m).onclick = e => { const b = e.target.closest('[data-v]'); if (!b) return; scope = b.dataset.v; $$('#exScope button', m).forEach(x => x.classList.toggle('on', x === b)); };
      $('.fmt-grid', m).onclick = async e => {
        const b = e.target.closest('[data-fmt]'); if (!b) return;
        const cards = scope === 'all' ? [...S.cards].sort((a, b) => a.created - b.created) : filtered.slice().reverse();
        if (!cards.length) return toast('لغتی برای خروجی نیست');
        const st = $('#exStatus', m);
        st.innerHTML = busyHTML('در حال ساخت فایل…');
        try {
          let out;
          if (b.dataset.fmt === 'json') out = await backupBlob(cards);
          else out = await exportCards(b.dataset.fmt, cards, { getImage: mainImage, decks: S.decks, deckName: W.deckId && scope !== 'all' ? deckById(W.deckId)?.name : 'همه لغت‌ها', onStatus: t => st.innerHTML = busyHTML(t) });
          const where = await N.saveFile(out.name, out.blob);
          st.innerHTML = `<p class="ok">✅ «${esc(out.name)}» ساخته شد${where ? ` و در ${esc(where)} ذخیره شد` : ''}.</p>`;
        } catch (err) { st.innerHTML = `<p class="err">خطا: ${esc(err.message)}</p>`; }
      };
    },
  });
}

async function backupBlob(cards = S.cards) {
  const images = {};
  for (const c of cards) for (const k of c.imgs || []) images[k] = await db.get('images', k);
  const { apiKey, ...settings } = S.settings;
  const deckIds = new Set(cards.map(c => c.deckId));
  const data = { app: 'leitner-med', version: 2, exported: new Date().toISOString(), settings, decks: S.decks.filter(d => deckIds.has(d.id)), cards, history: S.history, images };
  return { name: `leitner-backup-${dayKey()}.json`, blob: new Blob([JSON.stringify(data)], { type: 'application/json' }) };
}

async function importBackupData(data) {
  try {
    if (data.app !== 'leitner-med') throw new Error('این فایل پشتیبان این برنامه نیست');
    if (!await confirmBox(`${fa(data.cards.length)} لغت از فایل پشتیبان بازگردانی شود؟ لغت‌های هم‌شناسه جایگزین می‌شوند.`, 'بازگردانی')) return;
    toast(busyHTML('در حال بازگردانی…'), 0);
    const cards = data.cards.map(c => Array.isArray(c.imgs) ? c : { ...c, imgs: c.hasImg ? [c.id] : [] });
    await db.putMany('decks', data.decks); await db.putMany('cards', cards);
    for (const [k, img] of Object.entries(data.images || {})) if (img) await db.put('images', img, k);
    await db.put('kv', { ...S.settings, ...data.settings, apiKey: S.settings.apiKey }, 'settings');
    await db.put('kv', { ...(data.history || {}), ...S.history }, 'history');
    await loadAll(); applyTheme(); scheduleAllReminders();
    const missing = S.cards.filter(c => !(c.imgs || []).length && c.imgStatus === 'pending');
    if (missing.length) queueImages(missing);
    toast('✅ بازگردانی شد'); go('home');
  } catch (err) { toast('خطا: ' + esc(err.message), 5000); }
}

/* ================= SETTINGS ================= */
function renderSettings() {
  const el = $('#screen-settings');
  const st = S.settings;
  const p = PROVIDERS[st.provider];
  const seg = (name, opts, val) => `<div class="seg" data-seg="${name}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(v) === String(val) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const times = (kind, list) => `<div class="times">${list.map((t, i) => `<div class="time-chip"><input type="time" data-time="${kind}:${i}" value="${t}"><button data-rmtime="${kind}:${i}" aria-label="حذف">×</button></div>`).join('')}<button class="btn ghost sm" data-addtime="${kind}">+ ساعت</button></div>`;
  const guide = {
    gemini: `<ol class="guide">
        <li>دکمه زیر را بزنید تا صفحه <b>Google AI Studio</b> باز شود و با حساب گوگل (جیمیل) وارد شوید.${''}</li>
        <li>روی <b>Create API key</b> بزنید (اگر پرسید، یک پروژه بسازید یا انتخاب کنید).</li>
        <li>کلید ساخته‌شده (با <b class="ltr">AQ.</b> یا <b class="ltr">AIza</b> شروع می‌شود) را با دکمه کپی کنارش <b>کپی</b> کنید.</li>
        <li>به همین صفحه برگردید، در کادر «کلید API» <b>بچسبانید</b> و «بررسی اتصال» را بزنید.</li>
      </ol><p class="small muted">کاملاً رایگان است (با سقف روزانه که برای چند صد لغت در روز کافی است). در ایران برای این مرحله و موقع افزودن لغت فیلترشکن لازم است؛ مرور روزانه آفلاین است.</p>`,
    openai: `<ol class="guide"><li>اشتراک ChatGPT Plus/Pro شامل API نیست و جدا پرداخت می‌شود.</li><li>در platform.openai.com با همان حساب وارد شوید و از Billing اعتبار (مثلاً ۵ دلار) بخرید.</li><li>از بخش API keys یک کلید بسازید (شروع با <span class="ltr">sk-</span>) و اینجا بچسبانید.</li></ol>`,
    custom: `<ol class="guide"><li>در openrouter.ai ثبت‌نام کنید (رایگان) و از Keys یک کلید بسازید.</li><li>کلید را اینجا بچسبانید و با «لیست مدل‌ها» یک مدل رایگان که عکس می‌خواند (با پسوند <span class="ltr">:free</span>) انتخاب کنید.</li></ol>`,
  }[st.provider];
  el.innerHTML = `
  <div class="card" id="sec-ai">
    <h3>🤖 هوش مصنوعی <span class="small muted">(فقط برای افزودن لغت)</span></h3>
    ${seg('provider', [['gemini', 'Gemini (رایگان)'], ['openai', 'ChatGPT'], ['custom', 'OpenRouter']], st.provider)}
    <div class="ai-status ${st.apiKey ? 'on' : ''}">${st.apiKey ? '● متصل (کلید ذخیره شده)' : '○ هنوز وصل نشده'}</div>
    ${guide}
    <button class="btn block" data-act="getKey" style="margin-bottom:12px">🔑 باز کردن صفحه دریافت کلید ${p.name}</button>
    ${st.provider === 'gemini' ? `<label class="field"><span>سرعت یا دقت</span>${seg('aiSpeed', [['fast', 'سریع (پیشنهادی)'], ['balanced', 'متعادل'], ['accurate', 'دقیق ولی کند']], st.model ? '' : (st.aiSpeed || 'fast'))}
      <span class="small muted">مدل فعلی: <span class="ltr">${esc(modelFor(st))}</span>${/pro/i.test(modelFor(st)) ? ' — <b class="c-again">مدل‌های Pro کند هستند و سهمیه رایگان کمی دارند؛ برای افزودن لغت «سریع» را انتخاب کنید.</b>' : ''}</span></label>` : ''}
    ${st.provider === 'custom' ? `<label class="field"><span>آدرس API</span><input type="text" id="sBase" dir="ltr" value="${esc(st.baseUrl || p.base)}"></label>` : ''}
    <label class="field"><span>کلید API</span><div class="row gap6"><input type="password" id="sKey" class="grow ltr" dir="ltr" value="${esc(st.apiKey)}" placeholder="${st.provider === 'gemini' ? 'AQ.… یا AIza…' : 'sk-…'}" autocomplete="off"><button class="btn" data-act="paste">📋</button><button class="btn" data-act="showKey">👁</button></div></label>
    <label class="field"><span>مدل دلخواه (اختیاری؛ خالی بگذارید تا از «سرعت» بالا استفاده شود)</span>
      <div class="row gap6"><input type="text" id="sModel" class="grow ltr" dir="ltr" value="${esc(st.model)}" placeholder="${esc(modelFor({ ...st, model: '' })) || 'انتخاب از لیست'}"><button class="btn" data-act="models">لیست مدل‌ها</button></div></label>
    <button class="btn primary block" data-act="testAI">بررسی اتصال</button>
  </div>

  <div class="card" id="sec-rem">
    <h3>⏰ یادآوری</h3>
    <div class="row between"><div><b>آلارم (زنگ هشدار)</b><div class="small muted">مثل ساعت زنگ‌دار، حتی روی صفحه قفل؛ با دکمه «۱۰ دقیقه بعد»</div></div><label class="switch"><input type="checkbox" id="sAlarm" ${st.alarm ? 'checked' : ''}><span></span></label></div>
    ${st.alarm ? times('alarm', st.alarmTimes) : ''}
    <div class="divider"></div>
    <div class="row between"><div><b>نوتیفیکیشن (اعلان)</b><div class="small muted">پیام بی‌صدا/کوتاه با تعداد لغت‌های امروز</div></div><label class="switch"><input type="checkbox" id="sNotif" ${st.notif ? 'checked' : ''}><span></span></label></div>
    ${st.notif ? times('notif', st.notifTimes) : ''}
    <p class="small muted">اگر کار آن روز را تمام کرده باشید یا لغتی برای مرور نباشد، آلارم و اعلان آن روز نمی‌آیند.</p>
    <div class="row gap6 wrap"><button class="btn grow sm" data-act="testAlarm">🔔 آزمایش آلارم</button><button class="btn grow sm" data-act="testNotif">💬 آزمایش اعلان</button></div>
    <div id="permBox"></div>
  </div>

  <div class="card">
    <h3>📚 مطالعه روزانه</h3>
    <label class="field"><span>تعداد لغت در روز (مرور + جدید)</span>
      ${seg('dailyLimit', [[25, '۲۵'], [50, '۵۰'], [75, '۷۵'], [100, '۱۰۰']], st.dailyLimit)}
      <div class="row" style="margin-top:8px"><span class="small muted">عدد دلخواه:</span><input type="number" id="sDaily" min="5" max="500" value="${st.dailyLimit}" style="width:100px"></div>
    </label>
    <label class="field"><span>حداکثر لغت «جدید» در روز</span><input type="number" id="sNew" min="0" max="500" value="${st.newLimit}">
      <span class="small muted">مرورها همیشه اولویت دارند؛ جای خالی با لغت جدید پر می‌شود.</span></label>
    <label class="field"><span>روی کارت اول چه نشان داده شود؟</span>${seg('direction', [['en', 'انگلیسی'], ['fa', 'فارسی'], ['mix', 'ترکیبی']], st.direction)}</label>
    <label class="field"><span>مرور برعکس در پایان (فارسی ← انگلیسی)</span>${seg('reverseMode', [['ask', 'پیشنهاد بده'], ['auto', 'همیشه'], ['off', 'خاموش']], st.reverseMode)}</label>
    <div class="row between"><span>نمایش نکته حفظ کردن</span><label class="switch"><input type="checkbox" id="sMn" ${st.showMnemonic ? 'checked' : ''}><span></span></label></div>
    <details class="help" style="margin-top:10px"><summary>دکمه‌های مرور چه می‌کنند؟</summary>
      <ul class="small">
        <li><b class="c-again">بلد نیستم:</b> به جعبه ۱ برمی‌گردد، چند کارت بعد دوباره می‌آید و فردا هم مرور می‌شود.</li>
        <li><b class="c-hard">تا حدی بلدم:</b> در همان جعبه می‌ماند. اگر در «مرور برعکس» پایان جلسه «بلدم» بزنید، به جعبه بعد می‌رود.</li>
        <li><b class="c-good">بلدم:</b> به جعبه بعد می‌رود (فاصله‌ها: ۱ روز، ۳ روز، ۱ هفته، ۲ هفته، ۱ ماه، ۲ ماه، ۴ ماه).</li>
        <li><b class="c-easy">کاملاً بلدم:</b> مستقیم به «حفظ شد» می‌رود و دیگر وقت مرور نمی‌گیرد.</li>
        <li><b>مرور برعکس:</b> معنی و توضیح نمایش داده می‌شود و لغت اصلی پشت کارت است. «بلدم» = تأیید و رفتن به جعبه بعد، «بلد نیستم» = همان‌جا می‌ماند و فردا دوباره می‌آید.</li>
      </ul></details>
  </div>

  <div class="card">
    <h3>🔊 تلفظ</h3>
    <div class="row between"><span>پخش خودکار تلفظ</span><label class="switch"><input type="checkbox" id="sSpeak" ${st.autoSpeak ? 'checked' : ''}><span></span></label></div>
    <label class="field" style="margin-top:10px"><span>سرعت تلفظ</span>${seg('speechRate', [[0.6, 'آهسته'], [0.85, 'معمولی'], [1, 'سریع']], st.speechRate)}</label>
    <div class="row gap6"><button class="btn grow sm" data-act="testSpeak">▶️ امتحان</button><button class="btn grow sm" data-act="voice">⬇️ نصب صدای آفلاین</button></div>
    <p class="small muted">تلفظ با موتور صدای خود گوشی ساخته می‌شود و بدون اینترنت کار می‌کند. اگر صدا نیامد، «نصب صدای آفلاین» را بزنید و زبان English را دانلود کنید. متن تلفظ (IPA و فارسی) هم روی کارت ذخیره است.</p>
  </div>

  <div class="card">
    <h3>💾 فایل‌ها و پشتیبان</h3>
    <div class="row gap6"><button class="btn grow" data-act="import">📥 وارد کردن</button><button class="btn grow" data-act="export">📤 خروجی</button></div>
    <p class="small muted">ورود: اکسل، CSV، TXT، Word، PDF، عکس و فایل پشتیبان. خروجی: اکسل، PDF، Word، JPG، TXT و پشتیبان کامل. همه اطلاعات، تصویرها و تلفظ‌ها فقط روی گوشی ذخیره است.</p>
    <button class="btn danger block sm" data-act="wipe">پاک کردن همه اطلاعات</button>
  </div>

  <div class="card">
    <h3>🎨 ظاهر</h3>
    ${seg('theme', [['auto', 'خودکار'], ['light', 'روشن'], ['dark', 'تیره']], st.theme)}
  </div>
  <p class="small muted center">لایتنر پزشکی · نسخه ۲.۱</p>`;

  refreshPerms();

  el.onclick = async e => {
    const segBtn = e.target.closest('[data-seg] button');
    if (segBtn) {
      const name = segBtn.parentElement.dataset.seg; let v = segBtn.dataset.v;
      if (name === 'dailyLimit') { v = +v; if (st.newLimit > v || st.newLimit === st.dailyLimit) st.newLimit = v; }
      if (name === 'speechRate') v = +v;
      if (name === 'provider' && v !== st.provider) { st.model = ''; }
      if (name === 'aiSpeed') st.model = '';
      st[name] = v; await saveSettings();
      if (name === 'theme') applyTheme();
      if (name === 'dailyLimit') scheduleAllReminders();
      if (name === 'speechRate') N.speak('Pharmacology', 'en-US', v);
      return renderSettings();
    }
    const rmt = e.target.closest('[data-rmtime]')?.dataset.rmtime;
    if (rmt) { const [k, i] = rmt.split(':'); st[k + 'Times'].splice(+i, 1); await saveSettings(); scheduleAllReminders(); return renderSettings(); }
    const addt = e.target.closest('[data-addtime]')?.dataset.addtime;
    if (addt) { st[addt + 'Times'].push(addt === 'alarm' ? '07:30' : '14:00'); await saveSettings(); scheduleAllReminders(); return renderSettings(); }
    const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
    e.preventDefault();
    const b = e.target.closest('button');
    if (act === 'getKey') return N.openUrl(p.keyUrl);
    if (act === 'paste') {
      try { const t = (await navigator.clipboard.readText()).trim(); if (t) { $('#sKey').value = t; st.apiKey = t; await saveSettings(); toast('کلید چسبانده شد؛ «بررسی اتصال» را بزنید'); } }
      catch { toast('روی کادر کلید نگه دارید و Paste را بزنید', 3500); $('#sKey').focus(); }
      return;
    }
    if (act === 'showKey') { const k = $('#sKey'); k.type = k.type === 'password' ? 'text' : 'password'; return; }
    if (act === 'models') {
      b.innerHTML = busyHTML('');
      try {
        const ms = await listModels(st);
        modal(`<h3>انتخاب مدل</h3><div style="max-height:55vh;overflow:auto">${ms.map(x => `<div class="word-row" data-m="${esc(x)}"><span class="ltr">${esc(x)}</span></div>`).join('') || 'مدلی پیدا نشد'}</div>`, {
          onOpen: (m, close) => { m.onclick = async ev => { const x = ev.target.closest('[data-m]'); if (x) { st.model = x.dataset.m; await saveSettings(); close(); renderSettings(); } }; },
        });
      } catch (err) { alertBox('خطا', esc(err.message)); }
      b.textContent = 'لیست مدل‌ها'; return;
    }
    if (act === 'testAI') {
      st.apiKey = $('#sKey').value.trim(); st.model = $('#sModel').value.trim(); if ($('#sBase')) st.baseUrl = $('#sBase').value.trim();
      await saveSettings();
      b.innerHTML = busyHTML('در حال بررسی…'); b.disabled = true;
      try {
        const j = await askJSON(st, 'Return {"ok":true,"fa":"<the Persian word for liver>"}');
        toast(`✅ اتصال برقرار است (${esc(j.fa || 'OK')})`, 4000);
        renderSettings();
      } catch (err) { alertBox('اتصال برقرار نشد', esc(err.message)); b.textContent = 'بررسی اتصال'; b.disabled = false; }
      return;
    }
    if (act === 'testAlarm') {
      if (!N.isNative()) return toast('آلارم فقط در نسخه نصب‌شده روی گوشی کار می‌کند');
      await N.notificationsAllowed(true); await N.testAlarm(); return toast('آلارم آزمایشی ۵ ثانیه دیگر زنگ می‌زند ⏰', 4000);
    }
    if (act === 'testNotif') {
      if (await N.notificationsAllowed(true)) { await N.testNotification(); toast('اعلان آزمایشی تا ۵ ثانیه دیگر می‌آید'); }
      else toast('اجازه اعلان داده نشده؛ از تنظیمات گوشی اجازه دهید.', 4000);
      return;
    }
    if (act === 'perm') return N.openSystemSettings(b.dataset.which);
    if (act === 'testSpeak') return N.speak('Ascaris lumbricoides', 'en-US', st.speechRate);
    if (act === 'voice') return N.installVoice();
    if (act === 'import') { S.add.mode = 'file'; go('add'); return setTimeout(() => pickFile('#pickImport', importFiles, IMPORT_ACCEPT), 100); }
    if (act === 'export') return exportDialog();
    if (act === 'wipe') {
      if (!await confirmBox('همه لغت‌ها، تصویرها و پیشرفت پاک شود؟ این کار برگشت‌پذیر نیست. (قبلش پشتیبان بگیرید)', 'پاک کن', true)) return;
      await Promise.all(['cards', 'decks', 'images'].map(s => db.clear(s)));
      await db.del('kv', 'day'); await db.del('kv', 'history');
      await loadAll(); scheduleAllReminders(); toast('پاک شد'); go('home');
    }
  };
  el.onchange = async e => {
    const t = e.target;
    if (t.id === 'sDaily') { st.dailyLimit = Math.max(5, Math.min(500, +t.value || 50)); st.newLimit = Math.min(st.newLimit, st.dailyLimit); await saveSettings(); scheduleAllReminders(); renderSettings(); }
    if (t.id === 'sNew') { st.newLimit = Math.max(0, Math.min(500, +t.value || 0)); await saveSettings(); }
    if (t.id === 'sMn') { st.showMnemonic = t.checked; await saveSettings(); }
    if (t.id === 'sSpeak') { st.autoSpeak = t.checked; await saveSettings(); }
    if (t.id === 'sAlarm' || t.id === 'sNotif') {
      st[t.id === 'sAlarm' ? 'alarm' : 'notif'] = t.checked; await saveSettings();
      if (t.checked && N.isNative() && !(await N.notificationsAllowed(true))) toast('برای یادآوری، اجازه اعلان لازم است', 4000);
      scheduleAllReminders(); renderSettings();
    }
    if (t.dataset.time) { const [k, i] = t.dataset.time.split(':'); st[k + 'Times'][+i] = t.value; st[k + 'Times'].sort(); await saveSettings(); scheduleAllReminders(); }
    if (t.id === 'sKey') { st.apiKey = t.value.trim(); await saveSettings(); }
    if (t.id === 'sModel') { st.model = t.value.trim(); await saveSettings(); }
    if (t.id === 'sBase') { st.baseUrl = t.value.trim(); await saveSettings(); }
  };
}

async function refreshPerms() {
  const box = $('#permBox'); if (!box || !N.isNative()) return;
  const s = await N.alarmStatus(); if (!s) return;
  const items = [];
  if (!s.notifications) items.push(['app', 'اعلان‌های برنامه خاموش است']);
  if (S.settings.alarm && !s.exact) items.push(['exact', 'اجازه «آلارم دقیق» داده نشده']);
  if (S.settings.alarm && !s.fullScreen) items.push(['fullscreen', 'اجازه نمایش تمام‌صفحه آلارم داده نشده']);
  items.push(['battery', 'برای اطمینان: برنامه را از «بهینه‌سازی باتری» خارج کنید']);
  box.innerHTML = `<div class="perm">${items.map(([w, t]) => `<button class="perm-row" data-act="perm" data-which="${w}">⚠️ ${t} ‹</button>`).join('')}
    ${s.next > 0 && S.settings.alarm ? `<div class="small muted" style="margin-top:6px">آلارم بعدی: ${new Date(s.next).toLocaleString('fa-IR', { weekday: 'long', hour: '2-digit', minute: '2-digit' })}</div>` : ''}</div>`;
}

/* ================= reminders ================= */
let remTimer;
function scheduleAllReminders() { clearTimeout(remTimer); remTimer = setTimeout(doSchedule, 400); }
async function doSchedule() {
  if (!N.isNative()) return;
  const st = S.settings;
  const plan = dailyPlan(S.cards, { dailyLimit: st.dailyLimit, newLimit: Math.min(st.newLimit, st.dailyLimit), todayCount: todayQueue().queue.length }, N.HORIZON_DAYS);
  // ringing alarm (native)
  await N.configureAlarm({
    enabled: !!st.alarm && S.cards.length > 0, times: st.alarmTimes,
    perDay: Object.fromEntries(plan.map(p => [p.key, p.count])),
    title: '⏰ وقت مرور لایتنر', body: 'لغت‌های امروز منتظر شماست',
  });
  // ordinary notifications
  if (!st.notif || !st.notifTimes.length || !S.cards.length) return N.scheduleReminders([]);
  if (!(await N.notificationsAllowed(false))) return;
  const now = Date.now();
  const out = [];
  plan.forEach((p, d) => {
    if (!p.count) return;
    st.notifTimes.forEach((t, i) => {
      const [h, m] = t.split(':').map(Number);
      const at = new Date(addDays(now, d)); at.setHours(h, m, 0, 0);
      if (at.getTime() <= now + 60000) return;
      out.push({ date: at, title: i === 0 ? 'وقت مرور لغت‌هاست 📚' : 'هنوز مرور امروز مانده ⏳', body: i === 0 ? `امروز ${fa(p.count)} لغت منتظر شماست.` : `${fa(p.count)} لغت امروز را فراموش نکنید.` });
    });
  });
  try { await N.scheduleReminders(out); } catch (e) { console.warn(e); }
}

/* ================= boot ================= */
async function boot() {
  await persist();
  await loadAll();
  applyTheme();
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);
  go('home');
  const pending = S.cards.filter(c => c.imgStatus === 'pending' && !(c.imgs || []).length);
  if (pending.length) queueImages(pending);
  N.onNotificationTap(() => { if (S.screen !== 'study') go('home'); });
  N.onBackButton(() => {
    if (closeTopModal()) return;
    if (S.screen === 'study') return quitSession();
    if (S.screen !== 'home') return go('home');
    window.Capacitor?.Plugins?.App?.minimizeApp?.();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { rollDay(); if (S.screen === 'home') renderHome(); if (S.screen === 'settings') refreshPerms(); }
    else scheduleAllReminders();
  });
  if ((S.settings.notif || S.settings.alarm) && N.isNative()) N.notificationsAllowed(true).then(scheduleAllReminders);
  document.addEventListener('keydown', e => {
    if (S.screen !== 'study' || !S.session || e.target.matches('input,textarea')) return;
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!S.session.flipped) { S.session.flipped = true; renderStudy(); } }
    const map = { 1: '[data-ans=again],[data-rev="0"]', 2: '[data-ans=partial]', 3: '[data-ans=good],[data-rev="1"]', 4: '[data-ans=master]' };
    if (S.session.flipped && map[e.key]) $(map[e.key])?.click();
  });
}
boot();
