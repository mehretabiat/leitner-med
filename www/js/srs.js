// Leitner scheduler with expanding intervals (spaced repetition).
//
// Box 0      = new word (never studied)
// Box 1..7   = Leitner boxes; next review after INTERVALS[box] days
// Box 8      = "حفظ شد" (mastered) – leaves the review cycle, no more time spent on it
//
// Gaps grow roughly x2 each step: the expanding schedule that the spacing-effect
// research (Ebbinghaus, Leitner, Pimsleur, SuperMemo, Anki) converges on.
export const INTERVALS = [0, 1, 3, 7, 14, 30, 60, 120]; // days, index = box
export const LAST_BOX = 7;
export const MASTERED = 8;
export const BOX_LABELS = ['جدید', '۱ روز', '۳ روز', '۱ هفته', '۲ هفته', '۱ ماه', '۲ ماه', '۴ ماه', 'حفظ شد'];
export const BOX_NAMES = ['جدید', 'جعبه ۱', 'جعبه ۲', 'جعبه ۳', 'جعبه ۴', 'جعبه ۵', 'جعبه ۶', 'جعبه ۷', 'حفظ شد'];

const DAY = 86400000;

export function startOfDay(t = Date.now()) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
export function dayKey(t = Date.now()) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function addDays(t, n) { const d = new Date(startOfDay(t)); d.setDate(d.getDate() + n); return d.getTime(); }

// Spread long intervals a little so words learned the same day don't all return the same day.
function fuzz(days) {
  if (days < 7) return days;
  const spread = Math.max(1, Math.round(days * 0.08));
  return days + Math.round((Math.random() * 2 - 1) * spread);
}

/** Put a card in `box` and schedule it. */
export function placeIn(card, box, now = Date.now()) {
  const c = { ...card, box };
  if (box >= MASTERED) { c.box = MASTERED; c.due = null; c.mastered = now; }
  else c.due = addDays(now, box <= 0 ? 0 : (box === 1 ? 1 : fuzz(INTERVALS[box])));
  return c;
}
export const nextBox = card => Math.min((card.box || 0) + 1, MASTERED);

/**
 * Forward review answers:
 *  again   = «بلد نیستم»     → box 1, comes back later in this session and tomorrow
 *  partial = «تا حدی بلدم»   → stays in its box, back tomorrow; confirmed in the reverse review
 *  good    = «بلدم»          → next box
 *  master  = «کاملاً بلدم»   → straight to «حفظ شد», no more reviews
 */
export function grade(card, answer, now = Date.now()) {
  const before = card.box || 0;
  let c;
  if (answer === 'again') { c = placeIn(card, 1, now); c.lapses = (card.lapses || 0) + (before > 0 ? 1 : 0); }
  else if (answer === 'partial') { c = { ...card, box: Math.max(1, before), due: addDays(now, 1) }; }
  else if (answer === 'master') c = placeIn(card, MASTERED, now);
  else c = placeIn(card, Math.max(1, nextBox(card)), now);
  c.lastReview = now;
  c.reviews = (card.reviews || 0) + 1;
  if (before === 0) c.introduced = dayKey(now);
  return c;
}

/** Days until next review for each answer (button labels). */
export function preview(card) {
  const box = card.box || 0;
  const nb = Math.max(1, Math.min(box + 1, MASTERED));
  return { again: 1, partial: 1, good: nb >= MASTERED ? Infinity : INTERVALS[nb], master: Infinity };
}

/**
 * Reverse review (Persian → English) at the end of a session.
 * result: what happened in the forward review ('again' | 'partial' | 'good').
 * prevBox: the box before the forward answer.
 *  known=true  : partial → moves to the next box (confirmed); others unchanged
 *  known=false : partial → stays (back tomorrow); good → returns to the box it was in, back tomorrow
 */
export function reverseGrade(card, result, prevBox, known, now = Date.now()) {
  if (known) {
    if (result === 'partial') return placeIn(card, Math.max(1, nextBox(card)), now);
    return card;
  }
  if (result === 'good') return { ...card, box: Math.max(1, prevBox || 1), due: addDays(now, 1) };
  return { ...card, due: addDays(now, 1) };
}

/** Today's queue: due reviews first (most fragile first), then new words up to the daily goal. */
export function buildQueue(cards, { dailyLimit, newLimit, doneToday = 0, newToday = 0, deckId = null, now = Date.now() }) {
  const endToday = addDays(now, 1) - 1;
  const pool = cards.filter(c => !c.suspended && (c.box || 0) < MASTERED && (!deckId || c.deckId === deckId));
  const due = pool.filter(c => (c.box || 0) > 0 && c.due <= endToday).sort((a, b) => (a.due - b.due) || (a.box - b.box));
  const fresh = pool.filter(c => !(c.box > 0)).sort((a, b) => a.created - b.created);
  const room = Math.max(0, dailyLimit - doneToday);
  const reviews = due.slice(0, room);
  const newRoom = Math.max(0, Math.min(room - reviews.length, newLimit - newToday));
  return { queue: [...reviews, ...fresh.slice(0, newRoom)], dueTotal: due.length, newTotal: fresh.length };
}

/** Estimated words waiting on each of the next n days (for reminders). */
export function dailyPlan(cards, { dailyLimit, newLimit, todayCount }, n = 21, now = Date.now()) {
  const active = cards.filter(c => !c.suspended && (c.box || 0) < MASTERED);
  let newLeft = active.filter(c => !(c.box > 0)).length;
  const out = [];
  for (let d = 0; d < n; d++) {
    const t = addDays(now, d);
    if (d === 0) { out.push({ key: dayKey(t), count: todayCount }); newLeft = Math.max(0, newLeft - newLimit); continue; }
    const end = addDays(now, d + 1) - 1;
    const due = active.filter(c => c.box > 0 && c.due <= end).length;
    const fresh = Math.min(newLimit, newLeft);
    newLeft -= fresh;
    out.push({ key: dayKey(t), count: Math.min(dailyLimit, due + fresh) });
  }
  return out;
}
export { DAY };
