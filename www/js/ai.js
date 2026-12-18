// AI providers. The app talks directly to the provider with the user's own key.
// AI is only used while ADDING words; reviewing is fully offline.
//  gemini : Google Gemini API – free key from aistudio.google.com (recommended)
//  openai : ChatGPT models through the OpenAI API (platform.openai.com, pay per use)
//  custom : any OpenAI-compatible service (e.g. OpenRouter – has free models)

// Speed presets for Gemini (used when no model is typed by hand)
export const GEMINI_SPEED = {
  fast: 'gemini-flash-lite-latest',   // fastest, highest free limits – recommended for adding words
  balanced: 'gemini-flash-latest',
  accurate: 'gemini-pro-latest',      // slow, low free limits
};
export function modelFor(cfg) {
  const p = PROVIDERS[cfg.provider] || PROVIDERS.gemini;
  if (cfg.model) return cfg.model.trim();
  if (cfg.provider === 'gemini') return GEMINI_SPEED[cfg.aiSpeed || 'fast'];
  return p.model;
}

export const PROVIDERS = {
  gemini: { name: 'Google Gemini', model: 'gemini-flash-lite-latest', base: 'https://generativelanguage.googleapis.com/v1beta',
    fallbacks: ['gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-3.7-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'],
    keyUrl: 'https://aistudio.google.com/apikey' },
  openai: { name: 'ChatGPT (OpenAI)', model: 'gpt-5-mini', base: 'https://api.openai.com/v1', fallbacks: [], keyUrl: 'https://platform.openai.com/api-keys' },
  custom: { name: 'OpenRouter / سایر', model: '', base: 'https://openrouter.ai/api/v1', fallbacks: [], keyUrl: 'https://openrouter.ai/keys' },
};

const SYSTEM = `You are an expert medical educator and bilingual (English–Persian) medical lexicographer helping an Iranian medical student memorize terminology with a Leitner flashcard app.
Rules:
- Accuracy first. Use the Persian equivalents used in Iranian medical textbooks. Keep Latin/English names transliterated when Persian books do so (e.g. "آسکاریس لومبریکوئیدس").
- Persian text must be natural, concise and correct.
- Never invent facts. If unsure about a detail, omit it.
- Output ONLY valid JSON, no markdown.`;

const ITEM_SPEC = `Each item is an object with:
"en": the English/Latin term in standard form (scientific names properly capitalized e.g. "Ascaris lumbricoides"; drugs by generic name e.g. "Amoxicillin"),
"fa": the Persian equivalent/transliteration, plus a very short meaning in parentheses if helpful (max ~8 words),
"pron": pronunciation: IPA of the English term, then " | " and the pronunciation written in Persian letters (e.g. "/ˈæs.kə.rɪs/ | اَسکَریس"),
"category": a short Persian sub-category (e.g. "نماتود", "ترماتود", "پروتوزوآ", "آنتی‌بیوتیک بتالاکتام", "بتابلاکر"),
"desc": 1–3 short Persian sentences with the high-yield facts (organisms: disease, host/vector, transmission, key diagnostic feature; drugs: class, mechanism, main use, key side effect; other terms: definition + clinical relevance),
"mnemonic": one short, clever Persian memory hook (word roots, sound-alike, vivid image or acronym),
"wiki": exact title of the English Wikipedia article that best illustrates it,
"img": short English image-search query (e.g. "Ascaris lumbricoides adult worm").`;

export function extractPrompt(subject) {
  return `This is a photo of a page from a medical textbook${subject ? ` about "${subject}"` : ''}.
Extract EVERY medical/scientific term worth memorizing on the page (organism names, drug names, diseases, anatomical or technical terms). The page may be in Persian, English or both; if a term appears only in Persian, still give its correct English/Latin name.
Ignore page numbers, non-term headings and general words. No duplicates.
Return {"items":[...]}.
${ITEM_SPEC}`;
}

export function textExtractPrompt(text, subject) {
  return `Below is text from a medical textbook or notes${subject ? ` about "${subject}"` : ''}.
Extract EVERY medical/scientific term worth memorizing (organism names, drug names, diseases, anatomical or technical terms). No duplicates. Ignore general words.
Return {"items":[...]}.
${ITEM_SPEC}

TEXT:
"""
${text}
"""`;
}

export function enrichPrompt(terms, subject) {
  return `Create flashcard data for these terms${subject ? ` (subject: "${subject}")` : ''}. A line may contain English, Persian or both, and sometimes a meaning/description already – keep given information and complete what is missing.
Terms:
${terms.map((t, i) => `${i + 1}. ${t}`).join('\n')}
Return {"items":[...]} with exactly one item per line, in the same order.
${ITEM_SPEC}`;
}

export function explainPrompt(card, question) {
  return `Flashcard term: ${card.en} (${card.fa || ''}).
${question ? `The student asks (answer in Persian): ${question}` : 'Give a richer but compact Persian explanation for a medical student: key facts, clinical relevance and an exam tip. Use short lines starting with "• ".'}
Return {"text":"..."}`;
}

function parseJSON(text) {
  if (!text) throw new Error('پاسخ خالی از هوش مصنوعی');
  const t = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(t); } catch {}
  const s = Math.min(...['{', '['].map(ch => { const i = t.indexOf(ch); return i < 0 ? Infinity : i; }));
  const e = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
  if (s !== Infinity && e > s) return JSON.parse(t.slice(s, e + 1));
  throw new Error('پاسخ هوش مصنوعی قابل خواندن نبود');
}

class HttpError extends Error { constructor(msg, status) { super(msg); this.status = status; } }

async function http(url, opts, timeoutMs = 240000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res;
  try { res = await fetch(url, { ...opts, signal: ctl.signal }); }
  catch (e) {
    if (e.name === 'AbortError') throw new HttpError('زمان پاسخ‌گویی تمام شد. اینترنت را بررسی کنید.', 0);
    throw new HttpError('اتصال به سرویس هوش مصنوعی برقرار نشد. اینترنت یا فیلترشکن را بررسی کنید.', 0);
  } finally { clearTimeout(timer); }
  const body = await res.text();
  if (!res.ok) {
    let msg = body;
    try { const j = JSON.parse(body); msg = (Array.isArray(j) ? j[0] : j).error?.message || j.message || body; } catch {}
    if (res.status === 400 && /location|region|country/i.test(msg)) msg = 'این سرویس در منطقه شما در دسترس نیست؛ فیلترشکن را روشن کنید. ' + msg;
    else if (res.status === 400 && /API key/i.test(msg)) msg = 'کلید API نامعتبر است. ' + msg;
    else if (res.status === 401 || res.status === 403) msg = 'کلید API نامعتبر است یا دسترسی ندارد (یا فیلترشکن لازم است). ' + msg;
    else if (res.status === 429) msg = 'سقف استفاده رایگان در این دقیقه/روز پر شده (۴۲۹). کمی بعد دوباره امتحان کنید. ' + msg;
    else if (res.status === 404) msg = 'مدل پیدا نشد. ' + msg;
    throw new HttpError(String(msg).slice(0, 400), res.status);
  }
  return body ? JSON.parse(body) : {};
}

const noThinking = new Set();
function thinkingFor(model) {
  if (noThinking.has(model)) return null;
  if (/2\.5-flash/.test(model)) return { thinkingBudget: 0 };   // 2.5 Flash: thinking off
  if (/2\.5-pro/.test(model)) return { thinkingBudget: 128 };   // minimum allowed
  if (/2\.0|1\.5/.test(model)) return null;
  return { thinkingLevel: 'low' };                               // Gemini 3.x & "-latest" aliases
}
async function callGemini(cfg, model, prompt, images) {
  const p = PROVIDERS.gemini;
  const url = `${p.base}/models/${encodeURIComponent(model.replace(/^models\//, ''))}:generateContent`;
  const parts = [{ text: prompt }, ...images.map(im => ({ inlineData: { mimeType: im.mime || 'image/jpeg', data: im.b64 || im } }))];
  const send = think => http(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey.trim() },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: 'user', parts }],
      generationConfig: { responseMimeType: 'application/json', ...(think ? { thinkingConfig: think } : {}) } }),
  }, 240000);
  let j;
  const think = thinkingFor(model);
  try { j = await send(think); }
  catch (e) {
    if (think && e.status === 400 && /think/i.test(e.message)) { noThinking.add(model); j = await send(null); }
    else throw e;
  }
  const text = (j.candidates?.[0]?.content?.parts || []).filter(x => !x.thought).map(x => x.text || '').join('');
  if (!text && j.promptFeedback?.blockReason) throw new HttpError('درخواست توسط Gemini رد شد: ' + j.promptFeedback.blockReason, 400);
  return parseJSON(text);
}

async function callOpenAI(cfg, model, prompt, images) {
  const p = PROVIDERS[cfg.provider] || PROVIDERS.openai;
  const base = (cfg.provider === 'custom' ? (cfg.baseUrl || p.base) : p.base).replace(/\/+$/, '');
  const content = [{ type: 'text', text: prompt },
    ...images.map(im => ({ type: 'image_url', image_url: { url: `data:${im.mime || 'image/jpeg'};base64,${im.b64 || im}`, detail: 'high' } }))];
  const body = { model, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content }], response_format: { type: 'json_object' } };
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey.trim()}` };
  if (cfg.provider === 'custom') { headers['HTTP-Referer'] = 'https://leitner-med.app'; headers['X-Title'] = 'Leitner Med'; }
  const j = await http(`${base}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body) }, 240000);
  return parseJSON(j.choices?.[0]?.message?.content);
}

/**
 * Send a prompt (+ optional images {b64, mime}) and get parsed JSON back.
 * Retries busy/limit errors and, for Gemini, falls back to other free models automatically.
 */
export async function askJSON(cfg, prompt, images = [], onStatus) {
  if (!cfg.apiKey) throw new Error('ابتدا در تنظیمات، هوش مصنوعی را وصل کنید (کلید API).');
  const p = PROVIDERS[cfg.provider] || PROVIDERS.gemini;
  const first = modelFor(cfg);
  const models = [first, ...p.fallbacks.filter(m => m !== first)];
  let lastErr;
  for (const model of models) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return cfg.provider === 'gemini' ? await callGemini(cfg, model, prompt, images) : await callOpenAI(cfg, model, prompt, images);
      } catch (e) {
        lastErr = e;
        if (e.status === 503 || e.status === 500 || (e.status === 429 && attempt === 0)) {
          onStatus?.('سرویس شلوغ است؛ چند ثانیه صبر…');
          await new Promise(r => setTimeout(r, 4000 * (attempt + 1)));
          continue;
        }
        break;
      }
    }
    if (!(lastErr?.status === 404 || lastErr?.status === 429 || lastErr?.status === 503)) break; // other errors: don't try other models
  }
  throw lastErr;
}

/** List models available for this key (names change over time). */
export async function listModels(cfg) {
  if (!cfg.apiKey) throw new Error('ابتدا کلید API را وارد کنید.');
  const p = PROVIDERS[cfg.provider] || PROVIDERS.gemini;
  if (cfg.provider === 'gemini') {
    const j = await http(`${p.base}/models?pageSize=200`, { headers: { 'x-goog-api-key': cfg.apiKey.trim() } }, 30000);
    return (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map(m => m.name.replace(/^models\//, ''))
      .filter(n => /gemini/i.test(n) && !/(tts|image|embedding|audio|live|robotics|computer|transcribe|translate)/i.test(n));
  }
  const base = (cfg.provider === 'custom' ? (cfg.baseUrl || p.base) : p.base).replace(/\/+$/, '');
  const j = await http(`${base}/models`, { headers: { Authorization: `Bearer ${cfg.apiKey.trim()}` } }, 30000);
  let list = j.data || [];
  if (cfg.provider === 'custom') {
    // prefer free models that accept images
    list = list.filter(m => /:free$|\/free$/.test(m.id) && (m.architecture?.input_modalities || ['image']).includes('image'));
  }
  let ids = list.map(m => m.id);
  if (cfg.provider === 'openai') ids = ids.filter(id => /^(gpt|o\d|chatgpt)/i.test(id) && !/(audio|realtime|tts|transcribe|image|search|embedding)/i.test(id));
  return ids.sort();
}

export function normalizeItems(json) {
  const arr = Array.isArray(json) ? json : (json.items || json.terms || json.cards || []);
  return arr.map(x => ({
    en: String(x.en || x.english || x.term || '').trim(),
    fa: String(x.fa || x.persian || x.farsi || '').trim(),
    pron: String(x.pron || x.pronunciation || '').trim(),
    category: String(x.category || '').trim(),
    desc: String(x.desc || x.description || '').trim(),
    mnemonic: String(x.mnemonic || '').trim(),
    wiki: String(x.wiki || '').trim(),
    imgQuery: String(x.img || x.image || '').trim(),
  })).filter(x => x.en || x.fa);
}
