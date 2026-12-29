// Yazı modeli ⇄ Markdown ⇄ HTML çevirici.
// Model: [{ type: 'p'|'h1'|'h2'|'quote'|'li', runs: [{ t: 'metin', b: bool, i: bool }] }]
// Bir blok içindeki satır sonu, metinde '\n' olarak durur.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MD = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const NBSP = ' ';

  // ---------- Yardımcılar ----------
  function normalizeRuns(runs) {
    const out = [];
    for (const r of runs) {
      if (!r || !r.t) continue;
      const run = { t: r.t, b: !!r.b, i: !!r.i };
      const last = out[out.length - 1];
      if (last && last.b === run.b && last.i === run.i) last.t += run.t;
      else out.push(run);
    }
    return out;
  }

  function runsText(runs) {
    return runs.map((r) => r.t).join('');
  }

  function escapeText(s) {
    return s.replace(/\\/g, '\\\\').replace(/\*/g, '\\*');
  }

  // Satır başında Markdown işareti gibi görünen karakterleri kaçır.
  function escapeLineStart(line) {
    return line
      .replace(/^(\s*)([#>+-])/, '$1\\$2')
      .replace(/^(\s*\d+)\.(\s)/, '$1\\.$2');
  }

  // ---------- Model → Markdown ----------
  function inlineToMd(runs) {
    // Biçimleri satır sonlarında kapatıp yeniden aç, boşlukları işaretlerin dışına al.
    const pieces = [];
    for (const r of normalizeRuns(runs)) {
      const parts = r.t.split('\n');
      parts.forEach((p, idx) => {
        if (idx > 0) pieces.push({ nl: true });
        if (!p) return;
        const fmt = (r.b || r.i) && p.trim() !== '';
        if (!fmt) { pieces.push({ t: p, b: false, i: false }); return; }
        const m = p.match(/^(\s*)([\s\S]*?)(\s*)$/);
        if (m[1]) pieces.push({ t: m[1], b: false, i: false });
        pieces.push({ t: m[2], b: r.b, i: r.i });
        if (m[3]) pieces.push({ t: m[3], b: false, i: false });
      });
    }

    const lines = [''];
    let b = false, i = false;
    const marker = (nb, ni) => {
      const cb = nb !== b, ci = ni !== i;
      b = nb; i = ni;
      if (cb && ci) return '***';
      if (cb) return '**';
      if (ci) return '*';
      return '';
    };
    // Aynı biçimdeki komşu parçaları birleştir.
    const merged = [];
    for (const p of pieces) {
      const last = merged[merged.length - 1];
      if (!p.nl && last && !last.nl && last.b === p.b && last.i === p.i) last.t += p.t;
      else merged.push({ ...p });
    }
    for (const p of merged) {
      if (p.nl) {
        lines[lines.length - 1] += marker(false, false);
        lines.push('');
        continue;
      }
      lines[lines.length - 1] += marker(p.b, p.i) + escapeText(p.t);
    }
    lines[lines.length - 1] += marker(false, false);
    return lines.map(escapeLineStart);
  }

  function toMarkdown(blocks) {
    const list = blocks.slice();
    // Sondaki boş paragrafları at.
    while (list.length && list[list.length - 1].type === 'p' && runsText(list[list.length - 1].runs).trim() === '') list.pop();

    const out = [];
    let prev = null;
    for (const blk of list) {
      const text = runsText(blk.runs);
      let chunk;
      if (blk.type === 'p' && text.trim() === '') chunk = NBSP;
      else {
        const lines = inlineToMd(blk.runs);
        if (blk.type === 'h1') chunk = '# ' + lines.join(' ');
        else if (blk.type === 'h2') chunk = '## ' + lines.join(' ');
        else if (blk.type === 'quote') chunk = lines.map((l) => (l ? '> ' + l : '>')).join('\n');
        else if (blk.type === 'li') chunk = '- ' + lines.join(' ');
        else chunk = lines.join('\n');
      }
      if (prev) out.push(prev === 'li' && blk.type === 'li' ? '\n' : '\n\n');
      out.push(chunk);
      prev = blk.type;
    }
    return out.length ? out.join('') + '\n' : '';
  }

  // ---------- Markdown → Model ----------
  function parseInline(s) {
    const runs = [];
    let b = false, i = false, buf = '';
    const flush = () => { if (buf) { runs.push({ t: buf, b, i }); buf = ''; } };
    for (let k = 0; k < s.length; k++) {
      const c = s[k];
      if (c === '\\' && k + 1 < s.length && /[\\*#>+\-.!_`[\]()]/.test(s[k + 1])) {
        buf += s[++k];
        continue;
      }
      if (c === '\n') { flush(); b = false; i = false; buf = '\n'; flush(); continue; }
      if (c === '*') {
        let n = 1;
        while (s[k + n] === '*' && n < 3) n++;
        flush();
        if (n === 3) { b = !b; i = !i; }
        else if (n === 2) b = !b;
        else i = !i;
        k += n - 1;
        continue;
      }
      buf += c;
    }
    flush();
    return normalizeRuns(runs.map((r) => (r.t === '\n' ? { t: '\n', b: false, i: false } : r)));
  }

  function fromMarkdown(md) {
    const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
    const blocks = [];
    let cur = null; // { type, lines: [] } — birden çok satırlı p ve quote için
    const end = () => {
      if (cur) blocks.push({ type: cur.type, runs: parseInline(cur.lines.join('\n')) });
      cur = null;
    };
    for (const raw of lines) {
      const line = raw.replace(/\s+$/, (m) => (m.includes(NBSP) && raw.trim() === '' ? m : ''));
      if (line.trim() === '' && !line.includes(NBSP)) { end(); continue; }
      if (line === NBSP || (line.trim() === '' && line.includes(NBSP))) { end(); blocks.push({ type: 'p', runs: [] }); continue; }
      let m;
      if ((m = line.match(/^#\s+(.*)$/))) { end(); blocks.push({ type: 'h1', runs: parseInline(m[1]) }); continue; }
      if ((m = line.match(/^#{2,6}\s+(.*)$/))) { end(); blocks.push({ type: 'h2', runs: parseInline(m[1]) }); continue; }
      if ((m = line.match(/^>\s?(.*)$/))) {
        if (!cur || cur.type !== 'quote') { end(); cur = { type: 'quote', lines: [] }; }
        cur.lines.push(m[1]);
        continue;
      }
      if ((m = line.match(/^\s*[-*+]\s+(.*)$/))) { end(); blocks.push({ type: 'li', runs: parseInline(m[1]) }); continue; }
      if (!cur || cur.type !== 'p') { end(); cur = { type: 'p', lines: [] }; }
      cur.lines.push(line);
    }
    end();
    return blocks;
  }

  // ---------- Model → HTML (editöre yüklemek için) ----------
  function esc(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function inlineToHtml(runs) {
    let html = runs.map((r) => {
      let t = esc(r.t).replace(/\n/g, '<br>');
      if (r.i) t = '<em>' + t + '</em>';
      if (r.b) t = '<strong>' + t + '</strong>';
      return t;
    }).join('');
    if (html === '' || /<br>$/.test(html)) html += '<br>';
    return html;
  }
  function toHtml(blocks) {
    let html = '';
    for (let k = 0; k < blocks.length; k++) {
      const blk = blocks[k];
      if (blk.type === 'li') {
        html += '<ul>';
        while (k < blocks.length && blocks[k].type === 'li') html += '<li>' + inlineToHtml(blocks[k++].runs) + '</li>';
        k--;
        html += '</ul>';
      } else if (blk.type === 'quote') {
        html += '<blockquote>';
        while (k < blocks.length && blocks[k].type === 'quote') html += '<p>' + inlineToHtml(blocks[k++].runs) + '</p>';
        k--;
        html += '</blockquote>';
      } else if (blk.type === 'h1' || blk.type === 'h2') {
        html += `<${blk.type}>${inlineToHtml(blk.runs)}</${blk.type}>`;
      } else {
        html += '<p>' + inlineToHtml(blk.runs) + '</p>';
      }
    }
    return html || '<p><br></p>';
  }

  // ---------- Düz metin ve kelime sayısı ----------
  function toPlain(blocks) {
    return blocks.map((b) => runsText(b.runs)).join('\n');
  }
  function mdToPlain(md) {
    return toPlain(fromMarkdown(md));
  }
  function countWords(text) {
    const m = String(text || '').match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu);
    return m ? m.length : 0;
  }

  // ---------- Yazarken düzeltme (bilgisayar) ----------
  const ABBR = new Set(['örn', 'bkz', 'vs', 'vb', 'dr', 'prof', 'doç', 'av', 'sn', 'bijv']);
  const plainSpaces = (s) => String(s || '').replace(/\u200b/g, '').replace(/\u00a0/g, ' ');
  // Satırın imleçten önceki kısmına bakar: buraya yazılacak harf cümle başı mı?
  function startsSentence(before) {
    const s = plainSpaces(before).replace(/["'“‘(\[«]+$/, '');
    if (/^\s*[-–—]?\s*$/.test(s)) return true;
    const m = s.match(/(\S+)\s+$/);
    if (!m) return false;
    const w = m[1].replace(/["'”’)\]»]+$/, '');
    if (/[!?]$/.test(w)) return true;
    if (!/[^.]\.$/.test(w)) return false; // "..." cümleyi bitirmeyebilir
    if (/^\(?\d{1,2}\.$/.test(w) || /\p{L}\.\p{L}+\.$/u.test(w)) return false; // 3. sınıf, M.Ö.
    return !ABBR.has(w.slice(0, -1).replace(/^["'“‘(\[«]+/, '').toLocaleLowerCase('tr'));
  }
  // İkinci boşluk nokta olsun mu: "kelime " → evet.
  function endsWithWordSpace(before) {
    return /[\p{L}\p{N}"'”’)\]»%] $/u.test(plainSpaces(before));
  }

  return { startsSentence, endsWithWordSpace, toMarkdown, fromMarkdown, toHtml, toPlain, mdToPlain, countWords, normalizeRuns };
});
