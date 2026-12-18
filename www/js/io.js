// Import & export of word lists: Excel, CSV, TXT, Word (docx/doc), PDF, images (JPG/PNG), JSON backup.
import { pageToBase64 } from './images.js';
import { BOX_NAMES } from './srs.js';

let V = null;
async function vendor() {
  if (!V) {
    V = await import('../vendor/vendor.mjs');
    V.pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
  }
  return V;
}

const isFa = s => /[\u0600-\u06FF]/.test(s || '');
const isLatin = s => /[A-Za-z]/.test(s || '');
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const ext = name => (name.split('.').pop() || '').toLowerCase();

export const IMPORT_ACCEPT = '.xlsx,.xls,.csv,.ods,.txt,.tsv,.docx,.doc,.pdf,.jpg,.jpeg,.png,.webp,.json';

/* ---------------- reading ---------------- */

/**
 * Read one file. Returns one of:
 *  {kind:'rows', rows:[{en,fa,desc,category,mnemonic,pron}]}
 *  {kind:'text', text}                      – prose: terms must be extracted by AI
 *  {kind:'images', pages:[{b64,thumb}]}     – photos / scanned PDF: AI reads them
 *  {kind:'backup', data}
 */
export async function readFile(file, onStatus = () => {}) {
  const e = ext(file.name);
  if (e === 'json') return { kind: 'backup', data: JSON.parse(await file.text()) };
  if (/^(jpe?g|png|webp|heic|bmp|gif)$/.test(e) || file.type.startsWith('image/')) return { kind: 'images', pages: [await pageToBase64(file)] };
  if (/^(xlsx|xls|csv|ods)$/.test(e)) {
    const { XLSX } = await vendor();
    const wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' });
    const rows = [];
    for (const name of wb.SheetNames) {
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', raw: false });
      rows.push(...rowsFromTable(aoa));
    }
    return { kind: 'rows', rows };
  }
  if (e === 'txt' || e === 'tsv') return fromText(await file.text());
  if (e === 'docx') {
    const { mammoth } = await vendor();
    const buf = await file.arrayBuffer();
    const { value: html } = await mammoth.convertToHtml({ arrayBuffer: buf });
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const tables = [...doc.querySelectorAll('table')];
    if (tables.length) {
      const rows = [];
      tables.forEach(t => rows.push(...rowsFromTable([...t.rows].map(r => [...r.cells].map(c => clean(c.textContent))))));
      if (rows.length) return { kind: 'rows', rows };
    }
    const text = [...doc.body.querySelectorAll('p,li,h1,h2,h3,h4')].map(p => clean(p.textContent)).filter(Boolean).join('\n');
    return fromText(text);
  }
  if (e === 'doc') {
    const text = legacyDocText(new Uint8Array(await file.arrayBuffer()));
    if (text.replace(/\s/g, '').length < 10) throw new Error('متن این فایل Word قدیمی خوانده نشد. لطفاً آن را در Word با فرمت docx ذخیره کنید.');
    return fromText(text);
  }
  if (e === 'pdf') return readPdf(file, onStatus);
  // unknown: try as text
  return fromText(await file.text());
}

function fromText(text) {
  const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lines.length) return { kind: 'rows', rows: [] };
  if (looksLikeList(lines)) return { kind: 'rows', rows: lines.map(rowFromLine).filter(Boolean) };
  return { kind: 'text', text: lines.join('\n') };
}

function looksLikeList(lines) {
  const short = lines.filter(l => {
    const head = l.split(/\t|\s[-–—:=|]\s/)[0];
    return head.split(/\s+/).length <= 6 && !/[.!؟?]\s+\S+\s+\S+\s+\S+/.test(head);
  }).length;
  return short / lines.length >= 0.7;
}

function rowFromLine(line) {
  line = line.replace(/^\s*(\d+[.)-]|[•\-*])\s*/, '');
  const parts = line.split(/\t|\s+[-–—:=|]\s+/).map(clean).filter(Boolean);
  if (!parts.length) return null;
  const row = { en: '', fa: '', desc: '' };
  const rest = [];
  for (const p of parts) {
    if (!row.en && isLatin(p) && !isFa(p)) row.en = p;
    else if (!row.fa && isFa(p)) row.fa = p;
    else rest.push(p);
  }
  if (!row.en && !row.fa) row.en = parts[0];
  row.desc = rest.join(' – ');
  return row;
}

const HEAD = {
  en: /^(english|word|term|en|لغت|کلمه|واژه|انگلیسی|اصطلاح|نام)/i,
  fa: /^(persian|farsi|fa|meaning|translation|معنی|معنا|فارسی|ترجمه|معادل)/i,
  desc: /^(desc|description|definition|note|توضیح|شرح|تعریف)/i,
  category: /^(category|group|type|زیرگروه|گروه|دسته)/i,
  mnemonic: /^(mnemonic|tip|hint|نکته|ترفند)/i,
  pron: /^(pron|pronunciation|ipa|تلفظ)/i,
};

function rowsFromTable(aoa) {
  aoa = aoa.map(r => r.map(clean)).filter(r => r.some(Boolean));
  if (!aoa.length) return [];
  let map = {};
  const head = aoa[0];
  head.forEach((h, i) => { for (const [k, re] of Object.entries(HEAD)) if (map[k] === undefined && re.test(h)) { map[k] = i; break; } });
  let body = aoa;
  if (map.en !== undefined || map.fa !== undefined) body = aoa.slice(1);
  else {
    // no header: guess columns by script
    map = {};
    const cols = Math.max(...aoa.map(r => r.length));
    const score = [...Array(cols)].map((_, i) => {
      const vals = aoa.map(r => r[i] || '').filter(Boolean);
      return { i, latin: vals.filter(v => isLatin(v) && !isFa(v)).length / (vals.length || 1), fa: vals.filter(isFa).length / (vals.length || 1), len: vals.reduce((a, v) => a + v.length, 0) / (vals.length || 1) };
    });
    const en = score.filter(s => s.latin > 0.5).sort((a, b) => a.len - b.len)[0];
    if (en) map.en = en.i;
    const faCols = score.filter(s => s.fa > 0.5 && s.i !== map.en).sort((a, b) => a.len - b.len);
    if (faCols[0]) map.fa = faCols[0].i;
    if (faCols[1]) map.desc = faCols[1].i;
    if (map.en === undefined && map.fa === undefined) map = { en: 0, fa: 1, desc: 2 };
  }
  return body.map(r => ({
    en: r[map.en] || '', fa: r[map.fa] || '', desc: r[map.desc] || '',
    category: r[map.category] || '', mnemonic: r[map.mnemonic] || '', pron: r[map.pron] || '',
  })).filter(r => r.en || r.fa);
}

// Old binary .doc: text is stored as 8-bit or UTF-16LE runs; pull out readable runs.
function legacyDocText(bytes) {
  const out = [];
  const u16 = new TextDecoder('utf-16le').decode(bytes.subarray(0, bytes.length - (bytes.length % 2)));
  const runs = u16.match(/[\u0020-\u007E\u0600-\u06FF\u200C\u00A0-\u00FF\r\n\t]{4,}/g) || [];
  runs.forEach(r => { if (/[A-Za-z\u0600-\u06FF]{3}/.test(r)) out.push(r); });
  if (out.join('').length < 40) {
    const latin = new TextDecoder('latin1').decode(bytes);
    (latin.match(/[\x20-\x7E\r\n\t]{6,}/g) || []).forEach(r => { if (/[A-Za-z]{3}/.test(r)) out.push(r); });
  }
  return out.join('\n').replace(/\r/g, '\n');
}

async function readPdf(file, onStatus) {
  const { pdfjs } = await vendor();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const n = pdf.numPages;
  let text = '';
  for (let p = 1; p <= n; p++) {
    onStatus(`خواندن صفحه ${p} از ${n}…`);
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    let lastY = null, line = '';
    for (const it of tc.items) {
      const y = Math.round(it.transform[5]);
      if (lastY !== null && Math.abs(y - lastY) > 2) { text += line.trim() + '\n'; line = ''; }
      line += it.str + (it.hasEOL ? '' : ' ');
      lastY = y;
    }
    text += line.trim() + '\n';
  }
  const chars = text.replace(/\s/g, '').length;
  // Persian PDFs often have broken text order; if text is thin or garbled, read pages as images.
  const garbled = isFa(text) && /[\uFE70-\uFEFF]/.test(text);
  if (chars > 40 * n && !garbled) return fromText(text);
  const pages = [];
  const max = Math.min(n, 30);
  for (let p = 1; p <= max; p++) {
    onStatus(`آماده‌سازی تصویر صفحه ${p} از ${max}…`);
    const page = await pdf.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const scale = Math.min(2.2, 1800 / Math.max(vp.width, vp.height));
    const v2 = page.getViewport({ scale });
    const cv = document.createElement('canvas'); cv.width = v2.width; cv.height = v2.height;
    const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvasContext: ctx, viewport: v2 }).promise;
    const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
    pages.push(await pageToBase64(blob));
  }
  return { kind: 'images', pages, note: n > max ? `فقط ${max} صفحه اول خوانده شد` : '' };
}

/* ---------------- writing ---------------- */

export const EXPORT_FORMATS = [
  { id: 'xlsx', label: 'اکسل', ext: 'xlsx', icon: '📊' },
  { id: 'pdf', label: 'PDF با تصویر', ext: 'pdf', icon: '📕' },
  { id: 'docx', label: 'Word با تصویر', ext: 'docx', icon: '📝' },
  { id: 'jpg', label: 'کارت‌های JPG', ext: 'zip', icon: '🖼' },
  { id: 'txt', label: 'متن TXT', ext: 'txt', icon: '📄' },
  { id: 'json', label: 'پشتیبان کامل', ext: 'json', icon: '💾' },
];

const COLS = [['en', 'English'], ['fa', 'فارسی'], ['pron', 'تلفظ'], ['category', 'زیرگروه'], ['desc', 'توضیح'], ['mnemonic', 'نکته حفظ کردن']];

export async function exportCards(fmt, cards, { getImage, deckName = 'همه لغت‌ها', decks = [], onStatus = () => {} }) {
  const stamp = new Date().toISOString().slice(0, 10);
  const base = `Leitner-${safe(deckName)}-${stamp}`;
  const deckOf = id => decks.find(d => d.id === id)?.name || '';
  if (fmt === 'txt') {
    const lines = [COLS.map(c => c[1]).join('\t'), ...cards.map(c => COLS.map(([k]) => (c[k] || '').replace(/[\t\n]+/g, ' ')).join('\t'))];
    return { name: base + '.txt', blob: new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/plain;charset=utf-8' }) };
  }
  if (fmt === 'xlsx') {
    const { XLSX } = await vendor();
    const aoa = [[...COLS.map(c => c[1]), 'دسته', 'جعبه', 'مرور بعدی'],
      ...cards.map(c => [...COLS.map(([k]) => c[k] || ''), deckOf(c.deckId), BOX_NAMES[c.box || 0], c.due && c.box < 8 ? new Date(c.due).toLocaleDateString('fa-IR') : ''])];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [28, 28, 26, 18, 60, 40, 14, 10, 12].map(w => ({ wch: w }));
    const wb = XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };
    XLSX.utils.book_append_sheet(wb, ws, 'Words');
    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    return { name: base + '.xlsx', blob: new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) };
  }
  if (fmt === 'pdf') return { name: base + '.pdf', blob: await toPdf(cards, deckName, getImage, onStatus) };
  if (fmt === 'docx') return { name: base + '.docx', blob: await toDocx(cards, deckName, getImage, onStatus) };
  if (fmt === 'jpg') {
    const { JSZip } = await vendor();
    await fontsReady();
    if (cards.length === 1) return { name: safe(cards[0].en || cards[0].fa) + '.jpg', blob: await cardJpg(cards[0], await getImage(cards[0])) };
    const zip = new JSZip();
    for (let i = 0; i < cards.length; i++) {
      onStatus(`ساخت کارت ${i + 1} از ${cards.length}…`);
      zip.file(`${String(i + 1).padStart(3, '0')}-${safe(cards[i].en || cards[i].fa)}.jpg`, await cardJpg(cards[i], await getImage(cards[i])));
    }
    return { name: base + '-cards.zip', blob: await zip.generateAsync({ type: 'blob' }) };
  }
  throw new Error('فرمت ناشناخته');
}

const safe = s => String(s || 'word').replace(/[^\p{L}\p{N}\- ]+/gu, '').trim().replace(/\s+/g, '-').slice(0, 40) || 'word';
async function fontsReady() {
  try { await Promise.all([document.fonts.load('700 40px Vazirmatn'), document.fonts.load('400 24px Vazirmatn')]); } catch {}
}
function loadImg(src) {
  return new Promise(res => { if (!src) return res(null); const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
}

function wrap(ctx, text, maxW) {
  const out = [];
  for (const para of String(text || '').split('\n')) {
    let line = '';
    for (const w of para.split(/\s+/)) {
      const t = line ? line + ' ' + w : w;
      if (ctx.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t;
    }
    if (line) out.push(line);
  }
  return out;
}

const C = { teal: '#0f766e', text: '#15201e', muted: '#5e6e6b', soft: '#eef6f4', amber: '#fff7e6' };

// Draws one card block (RTL), returns height used. dry=true only measures.
function drawBlock(ctx, card, img, x, y, w, dry) {
  const pad = 26, imgW = img ? 300 : 0, gap = img ? 26 : 0;
  const tw = w - pad * 2 - imgW - gap;
  const right = x + w - pad;
  let yy = y + pad;
  ctx.direction = 'ltr'; ctx.textAlign = 'right';
  ctx.font = '700 38px Vazirmatn';
  const en = wrap(ctx, card.en, tw);
  ctx.direction = 'rtl';
  ctx.font = '700 32px Vazirmatn';
  const fa = wrap(ctx, card.fa, tw);
  ctx.font = '400 25px Vazirmatn';
  const desc = wrap(ctx, card.desc, tw);
  const mn = card.mnemonic ? wrap(ctx, '💡 ' + card.mnemonic, tw - 20) : [];
  const pron = card.pron ? wrap(ctx, card.pron, tw) : [];
  const textH = en.length * 48 + fa.length * 44 + pron.length * 34 + (card.category ? 44 : 0) + desc.length * 38 + (mn.length ? mn.length * 36 + 24 : 0);
  const imgH = img ? Math.min(300 * img.height / img.width, 320) : 0;
  const h = Math.max(textH, imgH) + pad * 2;
  if (dry) return h;
  ctx.fillStyle = '#fff'; roundRect(ctx, x, y, w, h, 22); ctx.fill();
  ctx.strokeStyle = '#d6e4e1'; ctx.lineWidth = 2; ctx.stroke();
  if (img) {
    ctx.save(); roundRect(ctx, x + pad, y + pad, imgW, imgH, 14); ctx.clip();
    ctx.drawImage(img, x + pad, y + pad, imgW, imgH); ctx.restore();
  }
  ctx.textBaseline = 'top';
  ctx.direction = 'ltr'; ctx.textAlign = 'right'; ctx.fillStyle = C.text; ctx.font = '700 38px Vazirmatn';
  en.forEach(l => { ctx.fillText(l, right, yy); yy += 48; });
  ctx.direction = 'rtl'; ctx.fillStyle = C.teal; ctx.font = '700 32px Vazirmatn';
  fa.forEach(l => { ctx.fillText(l, right, yy); yy += 44; });
  ctx.fillStyle = C.muted; ctx.font = '400 24px Vazirmatn'; ctx.direction = 'ltr';
  pron.forEach(l => { ctx.fillText(l, right, yy); yy += 34; });
  ctx.direction = 'rtl';
  if (card.category) {
    ctx.font = '700 22px Vazirmatn';
    const cw = ctx.measureText(card.category).width + 28;
    ctx.fillStyle = C.soft; roundRect(ctx, right - cw, yy + 2, cw, 34, 17); ctx.fill();
    ctx.fillStyle = C.teal; ctx.fillText(card.category, right - 14, yy + 7); yy += 44;
  }
  ctx.fillStyle = C.text; ctx.font = '400 25px Vazirmatn';
  desc.forEach(l => { ctx.fillText(l, right, yy); yy += 38; });
  if (mn.length) {
    yy += 8;
    ctx.fillStyle = C.amber; roundRect(ctx, right - tw, yy, tw, mn.length * 36 + 14, 12); ctx.fill();
    ctx.fillStyle = '#7a4f00'; ctx.font = '400 24px Vazirmatn';
    mn.forEach(l => { ctx.fillText(l, right - 10, yy + 8); yy += 36; });
  }
  return h;
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

async function toPdf(cards, title, getImage, onStatus) {
  const { jsPDF } = await vendor();
  await fontsReady();
  const W = 1240, H = 1754, M = 70;
  const pdf = new jsPDF({ unit: 'px', format: [W, H], hotfixes: ['px_scaling'], compress: true });
  let cv, ctx, y, pageNo = 0;
  const newPage = () => {
    if (cv) { if (pageNo > 1) pdf.addPage([W, H]); pdf.addImage(cv.toDataURL('image/jpeg', 0.86), 'JPEG', 0, 0, W, H); }
  };
  const start = () => {
    pageNo++;
    cv = document.createElement('canvas'); cv.width = W; cv.height = H; ctx = cv.getContext('2d');
    ctx.fillStyle = '#f4f8f7'; ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'top'; ctx.direction = 'rtl'; ctx.textAlign = 'right';
    ctx.fillStyle = C.teal; ctx.font = '800 40px Vazirmatn'; ctx.fillText('لایتنر پزشکی — ' + title, W - M, 40);
    ctx.fillStyle = C.muted; ctx.font = '400 22px Vazirmatn'; ctx.textAlign = 'left'; ctx.direction = 'ltr';
    ctx.fillText(String(pageNo), M, 50);
    ctx.textAlign = 'right';
    y = 120;
  };
  start();
  for (let i = 0; i < cards.length; i++) {
    onStatus(`ساخت PDF: ${i + 1} از ${cards.length}…`);
    const img = await loadImg(await getImage(cards[i]));
    const h = drawBlock(ctx, cards[i], img, M, y, W - M * 2, true);
    if (y + h > H - M && y > 120) { newPage(); start(); }
    drawBlock(ctx, cards[i], img, M, y, W - M * 2, false);
    y += h + 24;
  }
  newPage();
  return pdf.output('blob');
}

async function cardJpg(card, src) {
  const W = 1080, H = 1350;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#14b8a6'); g.addColorStop(1, '#0f766e');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#fff'; roundRect(ctx, 50, 50, W - 100, H - 100, 40); ctx.fill();
  const img = await loadImg(src);
  let y = 90;
  if (img) {
    const iw = W - 180, ih = Math.min(560, iw * img.height / img.width);
    const ix = (W - iw) / 2;
    ctx.save(); roundRect(ctx, ix, y, iw, ih, 26); ctx.clip();
    ctx.fillStyle = '#f2f5f4'; ctx.fillRect(ix, y, iw, ih);
    const s = Math.min(iw / img.width, ih / img.height);
    ctx.drawImage(img, ix + (iw - img.width * s) / 2, y + (ih - img.height * s) / 2, img.width * s, img.height * s);
    ctx.restore();
    y += ih + 40;
  } else y += 120;
  ctx.textBaseline = 'top'; ctx.textAlign = 'center';
  const cx = W / 2, tw = W - 200;
  ctx.direction = 'ltr'; ctx.fillStyle = C.text; ctx.font = '800 60px Vazirmatn';
  wrap(ctx, card.en, tw).forEach(l => { ctx.fillText(l, cx, y); y += 72; });
  ctx.direction = 'rtl'; ctx.fillStyle = C.teal; ctx.font = '700 48px Vazirmatn';
  wrap(ctx, card.fa, tw).forEach(l => { ctx.fillText(l, cx, y); y += 62; });
  if (card.pron) { ctx.direction = 'ltr'; ctx.fillStyle = C.muted; ctx.font = '400 30px Vazirmatn'; ctx.fillText(card.pron, cx, y + 4); y += 52; ctx.direction = 'rtl'; }
  ctx.fillStyle = C.text; ctx.font = '400 32px Vazirmatn';
  wrap(ctx, card.desc, tw).slice(0, 6).forEach(l => { ctx.fillText(l, cx, y + 10); y += 48; });
  if (card.mnemonic && y < H - 200) {
    y += 24; ctx.font = '400 30px Vazirmatn';
    const ls = wrap(ctx, '💡 ' + card.mnemonic, tw - 40).slice(0, 3);
    ctx.fillStyle = C.amber; roundRect(ctx, 100, y, W - 200, ls.length * 44 + 24, 20); ctx.fill();
    ctx.fillStyle = '#7a4f00'; ls.forEach(l => { ctx.fillText(l, cx, y + 14); y += 44; });
  }
  return new Promise(r => cv.toBlob(r, 'image/jpeg', 0.9));
}

async function toDocx(cards, title, getImage, onStatus) {
  const { docx } = await vendor();
  const { Document, Packer, Paragraph, TextRun, ImageRun, AlignmentType, BorderStyle } = docx;
  const rtl = (text, opts = {}) => new Paragraph({ bidirectional: true, alignment: AlignmentType.RIGHT, spacing: { after: 80 },
    children: [new TextRun({ text, rightToLeft: true, font: { name: 'Vazirmatn', hint: 'cs' }, size: 24, ...opts })] });
  const children = [new Paragraph({ bidirectional: true, alignment: AlignmentType.CENTER, spacing: { after: 300 },
    children: [new TextRun({ text: 'لایتنر پزشکی — ' + title, rightToLeft: true, bold: true, size: 36, color: '0F766E', font: 'Vazirmatn' })] })];
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    onStatus(`ساخت Word: ${i + 1} از ${cards.length}…`);
    children.push(new Paragraph({ alignment: AlignmentType.LEFT, spacing: { before: 240, after: 60 },
      border: { top: { style: BorderStyle.SINGLE, size: 6, color: 'C9DCD8', space: 8 } },
      children: [new TextRun({ text: c.en || '', bold: true, size: 32, font: 'Calibri' })] }));
    if (c.fa) children.push(rtl(c.fa, { bold: true, color: '0F766E', size: 28 }));
    if (c.pron) children.push(rtl(c.pron, { color: '5E6E6B', size: 20 }));
    const src = await getImage(c);
    if (src) {
      const img = await loadImg(src);
      if (img) {
        const w = 300, h = Math.round(w * img.height / img.width);
        const data = Uint8Array.from(atob(src.split(',')[1]), ch => ch.charCodeAt(0));
        children.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ type: 'jpg', data, transformation: { width: w, height: Math.min(h, 300) } })] }));
      }
    }
    if (c.category) children.push(rtl('زیرگروه: ' + c.category, { size: 22, color: '0F766E' }));
    if (c.desc) children.push(rtl(c.desc));
    if (c.mnemonic) children.push(rtl('💡 ' + c.mnemonic, { color: '7A4F00', size: 22 }));
  }
  const doc = new Document({ styles: { default: { document: { run: { font: 'Vazirmatn' } } } }, sections: [{ children }] });
  return Packer.toBlob(doc);
}
