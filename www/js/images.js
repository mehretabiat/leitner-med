// Finds a representative picture for a term on Wikipedia / Wikimedia Commons
// (free, no key, good coverage of parasites, drugs (structures), anatomy, pathology),
// then stores a small copy inside the app so it works offline.

const WIKI = 'https://en.wikipedia.org';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';

// On the phone, requests go through Android's native HTTP (no browser CORS limits, proper User-Agent,
// which Wikimedia requires). In a normal browser, plain fetch is used.
const UA = 'LeitnerMed/2.1 (Android flashcard app for medical students; educational use)';
function nativeHttp() {
  const C = window.Capacitor;
  if (!C?.isNativePlatform?.()) return null;
  return C.Plugins?.CapacitorHttp || null;
}
export let lastImageError = '';
async function getJSON(url) {
  const H = nativeHttp();
  if (H) {
    const r = await H.get({ url, headers: { Accept: 'application/json', 'User-Agent': UA, 'Api-User-Agent': UA }, responseType: 'json', connectTimeout: 15000, readTimeout: 20000 });
    if (r.status >= 400) throw new Error('HTTP ' + r.status);
    return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  }
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function getBlob(url) {
  const H = nativeHttp();
  if (H) {
    const r = await H.get({ url, headers: { 'User-Agent': UA, Referer: 'https://en.wikipedia.org/' }, responseType: 'blob', connectTimeout: 15000, readTimeout: 30000 });
    if (r.status >= 400) throw new Error('HTTP ' + r.status);
    const ct = (r.headers?.['Content-Type'] || r.headers?.['content-type'] || 'image/jpeg').split(';')[0];
    return (await fetch(`data:${ct};base64,${r.data}`)).blob();
  }
  const r = await fetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.blob();
}
async function openverse(q, add, n = 8) {
  try {
    const j = await getJSON(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=${n}&mature=false`);
    (j.results || []).forEach(x => add(x.thumbnail || x.url));
  } catch (e) { lastImageError = 'Openverse: ' + e.message; }
}

const BAD = /(flag|icon|logo|symbol|map|signature|commons-logo|wiki|disambig|question_book|edit-clear|\.svg$)/i;

/** Returns a list of candidate image URLs, best first. */
export async function findImageCandidates({ en, wiki, imgQuery }) {
  const out = [];
  const add = u => { if (u && !out.includes(u) && !BAD.test(u.split('/').pop())) out.push(u); };

  // 1) Exact Wikipedia article suggested by the AI (or the term itself)
  for (const title of [wiki, en].filter(Boolean)) {
    try {
      const j = await getJSON(`${WIKI}/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}?redirect=true`);
      add(j.thumbnail?.source);
    } catch (e) { lastImageError = 'Wikipedia: ' + e.message; }
    if (out.length) break;
  }
  // 2) Wikipedia search
  try {
    const q = encodeURIComponent(wiki || en);
    const j = await getJSON(`${WIKI}/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch=${q}&gsrlimit=4&prop=pageimages&piprop=thumbnail&pithumbsize=640`);
    Object.values(j.query?.pages || {}).sort((a, b) => a.index - b.index).forEach(p => add(p.thumbnail?.source));
  } catch (e) { lastImageError = 'Wikipedia: ' + e.message; }
  // 3) Wikimedia Commons files
  try {
    const q = encodeURIComponent(`${imgQuery || en} filetype:bitmap`);
    const j = await getJSON(`${COMMONS}?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrsearch=${q}&gsrlimit=8&prop=imageinfo&iiprop=url|mime&iiurlwidth=640`);
    Object.values(j.query?.pages || {}).sort((a, b) => a.index - b.index)
      .forEach(p => { const ii = p.imageinfo?.[0]; if (ii && /jpeg|png|webp/.test(ii.mime)) add(ii.thumburl || ii.url); });
  } catch (e) { lastImageError = 'Commons: ' + e.message; }
  if (out.length < 2) await openverse(imgQuery || en, add, 6);
  return out;
}

/** Free-text picture search for the image picker (Wikipedia + Commons). */
export async function searchImages(query, limit = 24) {
  const out = [];
  const add = u => { if (u && !out.includes(u) && !BAD.test(u.split('/').pop())) out.push(u); };
  const q = encodeURIComponent(query);
  await Promise.all([
    getJSON(`${WIKI}/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch=${q}&gsrlimit=10&prop=pageimages&piprop=thumbnail&pithumbsize=480`)
      .then(j => Object.values(j.query?.pages || {}).sort((a, b) => a.index - b.index).forEach(p => add(p.thumbnail?.source))).catch(() => {}),
    getJSON(`${COMMONS}?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(query + ' filetype:bitmap')}&gsrlimit=20&prop=imageinfo&iiprop=url|mime&iiurlwidth=480`)
      .then(j => Object.values(j.query?.pages || {}).sort((a, b) => a.index - b.index)
        .forEach(p => { const ii = p.imageinfo?.[0]; if (ii && /jpeg|png|webp/.test(ii.mime)) add(ii.thumburl || ii.url); })).catch(() => {}),
    openverse(query, add, 12),
  ]);
  return out.slice(0, limit);
}

/** Download a remote image and shrink it into a JPEG data URL (stored offline). */
export async function toDataURL(src, max = 640, quality = 0.82) {
  const blob = await getBlob(src);
  return shrinkBlob(blob, max, quality);
}

export async function shrinkBlob(blob, max = 640, quality = 0.82) {
  const bmp = await loadImage(blob);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  return cv.toDataURL('image/jpeg', quality);
}

function loadImage(blob) {
  if (window.createImageBitmap) {
    return createImageBitmap(blob, { imageOrientation: 'from-image' }).catch(() => viaImg(blob));
  }
  return viaImg(blob);
}
function viaImg(blob) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob);
    const im = new Image();
    im.onload = () => { res(im); setTimeout(() => URL.revokeObjectURL(url), 1000); };
    im.onerror = () => rej(new Error('تصویر خوانده نشد'));
    im.src = url;
  });
}

/** Book page photo -> base64 JPEG (no prefix), sized for AI reading. */
export async function pageToBase64(file) {
  const dataUrl = await shrinkBlob(file, 2000, 0.85);
  return { thumb: await shrinkBlob(file, 300, 0.7), b64: dataUrl.split(',')[1] };
}
