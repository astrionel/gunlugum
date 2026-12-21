// Yazıları başka bir yapay zekâya taşımak için tek bir Markdown metninde birleştirir.
// Saf fonksiyonlar: disk ya da Electron'a dokunmaz, test edilebilir.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Export = factory();
})(typeof self !== 'undefined' ? self : this, function () {
const DEFAULT_PROMPT = [
  'Aşağıda kişisel günlüğümden yazılar var. Lütfen bunları dikkatle oku ve şunları analiz et:',
  '',
  '1. Tekrarlayan konular ve temalar: hangileri, ne sıklıkla, nasıl değişmiş',
  '2. Bahsettiğim kişiler: onlarla ilişkim ve onlardan bahsederken hissettiklerim',
  '3. Duygu ve ruh hâlimin zaman içindeki seyri',
  '4. Düşünce ve davranış kalıplarım: kendimden nasıl bahsediyorum, nelere değer veriyorum, nelerden kaçınıyorum',
  '5. Fark etmediğim ama yazılarda görünen şeyler',
  '',
  'Gözlemlerini yazılardan kısa alıntılarla destekle. Teşhis koyma; bir ayna gibi, nazik ama dürüst ol.',
].join('\n');

const pad = (n) => String(n).padStart(2, '0');

// Yazının yerel saatteki günü: "YYYY-MM-DD"
function localDay(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function countWords(text) {
  const m = String(text || '').match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu);
  return m ? m.length : 0;
}

/**
 * Kapsama göre yazıları süzer ve tarihe göre (eskiden yeniye) sıralar.
 * scope: { kind: 'entry', id } | { kind: 'day', date } | { kind: 'range', from?, to? } | { kind: 'all' }
 *        + isteğe bağlı categories: [id, ...] (entry dışındaki türlerde uygulanır)
 * Tarihler "YYYY-MM-DD" biçiminde ve uçlar dahil.
 */
function filterEntries(entries, scope = { kind: 'all' }) {
  const list = Array.isArray(entries) ? entries : [];
  let out;
  if (scope.kind === 'entry') {
    out = list.filter((e) => e.id === scope.id);
  } else {
    out = list.filter((e) => {
      const day = localDay(e.created);
      if (scope.kind === 'day' && day !== scope.date) return false;
      if (scope.kind === 'range') {
        if (scope.from && day < scope.from) return false;
        if (scope.to && day > scope.to) return false;
      }
      if (Array.isArray(scope.categories) && scope.categories.length && !scope.categories.includes(e.category)) return false;
      return true;
    });
    // İçeriği olmayan yazılar dışa aktarılmaz.
    out = out.filter((e) => String(e.body || '').trim() || String(e.title || '').trim());
  }
  return out.slice().sort((a, b) => a.created.localeCompare(b.created));
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function aliasFor(i) {
  // Kişi A … Kişi Z, sonra Kişi AA, Kişi AB …
  const letters = 'ABCDEFGHIJKLMNOPRSTUVYZ'; // Türk alfabesindeki harfler (Ç, Ğ… hariç, karışmasın)
  let s = '';
  let n = i;
  do {
    s = letters[n % letters.length] + s;
    n = Math.floor(n / letters.length) - 1;
  } while (n >= 0);
  return `Kişi ${s}`;
}

/**
 * Verilen adları "Kişi A", "Kişi B"… ile değiştirir. Ekler korunur: "Ayşe'yle" → "Kişi A'yla" değil "Kişi A'yle".
 * Yalnızca bütün kelime başında eşleşir: "Ali" adı "Alibey"i değiştirmez ama "Ali'ye"yi değiştirir.
 */
function makeAnonymizer(names) {
  const clean = [...new Set((names || []).map((n) => String(n).trim()).filter((n) => n.length >= 2))];
  // Uzun adlar önce: "Ayşe Nur" "Ayşe"den önce eşleşsin.
  clean.sort((a, b) => b.length - a.length);
  const mapping = clean.map((name, i) => ({ name, alias: aliasFor(i) }));
  if (!mapping.length) return { apply: (t) => t, mapping };
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(${mapping.map((m) => escapeRe(m.name)).join('|')})(?=$|[^\\p{L}\\p{N}]|['’])`, 'giu');
  const lookup = new Map(mapping.map((m) => [m.name.toLocaleLowerCase('tr'), m.alias]));
  const apply = (text) => String(text || '').replace(re, (match) => lookup.get(match.toLocaleLowerCase('tr')) || match);
  return { apply, mapping };
}

const fmtDay = (iso) => new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long' });
const fmtShort = (day) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
};
const fmtTime = (iso) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}.${pad(d.getMinutes())}`;
};

// Yazının içindeki başlıklar dışa aktarılan belgenin başlıklarıyla karışmasın: iki seviye aşağı indir.
function demoteHeadings(body) {
  return String(body || '').replace(/^(#{1,4})(?=\s)/gm, (h) => '##' + h);
}

function describeScope(scope, entries, catName) {
  const parts = [];
  if (scope.kind === 'entry') parts.push('Tek yazı');
  else if (scope.kind === 'day') parts.push(fmtShort(scope.date));
  else if (scope.kind === 'range' && (scope.from || scope.to)) {
    const from = scope.from || (entries[0] && localDay(entries[0].created));
    const to = scope.to || (entries.length && localDay(entries[entries.length - 1].created));
    if (from && to) parts.push(from === to ? fmtShort(from) : `${fmtShort(from)} – ${fmtShort(to)}`);
  } else parts.push('Tüm yazılar');
  if (scope.kind !== 'entry' && Array.isArray(scope.categories) && scope.categories.length) {
    parts.push('Kategoriler: ' + scope.categories.map(catName).join(', '));
  }
  return parts.join(' · ');
}

/**
 * entries: storage.listEntries() çıktısı
 * opts: {
 *   scope, categories: [{id, name}],
 *   prompt: true (varsayılan istem) | false | 'özel metin',
 *   anonymize: ['Ayşe', 'Mehmet'],   // gizlenecek adlar
 * }
 * Dönen: { text, count, words, mapping }
 */
function buildExport(entries, opts = {}) {
  const scope = opts.scope || { kind: 'all' };
  const cats = Array.isArray(opts.categories) ? opts.categories : [];
  const catName = (id) => (cats.find((c) => c.id === id) || {}).name || id || '';
  const list = filterEntries(entries, scope);
  const anon = makeAnonymizer(opts.anonymize);

  const words = list.reduce((n, e) => n + countWords(e.body), 0);
  const out = [];

  const prompt = opts.prompt === true || opts.prompt === undefined ? DEFAULT_PROMPT : (typeof opts.prompt === 'string' ? opts.prompt.trim() : '');
  if (prompt) out.push(prompt, '', '---', '');

  out.push('# Günlük yazıları', '');
  out.push(`${describeScope(scope, list, catName)} · ${list.length} yazı · ${words.toLocaleString('tr-TR')} kelime`);
  if (anon.mapping.length) out.push('', '*Kişi adları gizlenmiştir.*');
  out.push('');

  for (const e of list) {
    const title = String(e.title || '').trim();
    const head = `${fmtDay(e.created)}, ${fmtTime(e.created)}${title ? ' — ' + anon.apply(title) : ''}`;
    out.push('---', '', `## ${head}`, '', `*Kategori: ${catName(e.category)}*`, '');
    const body = demoteHeadings(anon.apply(String(e.body || '').replace(/\r\n?/g, '\n').trim()));
    if (body) out.push(body, '');
  }

  return { text: out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n', count: list.length, words, mapping: anon.mapping };
}

function suggestFileName(scope, now = new Date()) {
  const today = localDay(now.toISOString());
  if (scope.kind === 'day') return `Günlük ${scope.date}.md`;
  if (scope.kind === 'range' && (scope.from || scope.to)) return `Günlük ${scope.from || '…'} – ${scope.to || today}.md`;
  if (scope.kind === 'entry') return `Günlük yazısı ${today}.md`;
  return `Günlük (tümü) ${today}.md`;
}

return { buildExport, filterEntries, makeAnonymizer, countWords, localDay, suggestFileName, DEFAULT_PROMPT };
});
