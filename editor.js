// Yazı alanı: contenteditable üzerinde başlık, alt başlık, liste, alıntı, kalın, italik.
(function () {
  const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'UL', 'OL', 'LI']);

  // ---------- DOM → model ----------
  function inlineRuns(node, b, i, out) {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        out.push({ t: child.nodeValue.replace(/​/g, ''), b, i });
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const tag = child.tagName;
        if (tag === 'BR') { out.push({ t: '\n', b: false, i: false }); continue; }
        const st = child.style || {};
        const nb = b || tag === 'B' || tag === 'STRONG' || st.fontWeight === 'bold' || Number(st.fontWeight) >= 600;
        const ni = i || tag === 'I' || tag === 'EM' || st.fontStyle === 'italic';
        if (BLOCK_TAGS.has(tag)) {
          // Satır içi beklenen yerde blok varsa satır sonu olarak ele al.
          if (out.length && !out[out.length - 1].t.endsWith('\n')) out.push({ t: '\n', b: false, i: false });
          inlineRuns(child, nb, ni, out);
        } else {
          inlineRuns(child, nb, ni, out);
        }
      }
    }
    return out;
  }

  function cleanRuns(runs) {
    // Sondaki tek <br> (tarayıcının boş satır yer tutucusu) satır sonu sayılmaz.
    const list = runs.slice();
    while (list.length && list[list.length - 1].t === '\n') list.pop();
    if (list.length) {
      const last = list[list.length - 1];
      last.t = last.t.replace(/\n$/, '');
    }
    return MD.normalizeRuns(list.map((r) => ({ ...r, t: r.t.replace(/ /g, ' ') })));
  }

  function domToBlocks(root) {
    const blocks = [];
    let loose = []; // üst düzeyde blok dışında kalan metin
    const flushLoose = () => {
      if (loose.length) blocks.push({ type: 'p', runs: cleanRuns(loose) });
      loose = [];
    };
    for (const node of root.childNodes) {
      if (node.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(node.tagName)) {
        flushLoose();
        const tag = node.tagName;
        if (tag === 'H1') blocks.push({ type: 'h1', runs: cleanRuns(inlineRuns(node, false, false, [])) });
        else if (/^H[2-6]$/.test(tag)) blocks.push({ type: 'h2', runs: cleanRuns(inlineRuns(node, false, false, [])) });
        else if (tag === 'UL' || tag === 'OL') {
          node.querySelectorAll('li').forEach((li) => {
            const clone = li.cloneNode(true);
            clone.querySelectorAll('ul,ol').forEach((n) => n.remove());
            blocks.push({ type: 'li', runs: cleanRuns(inlineRuns(clone, false, false, [])) });
          });
        } else if (tag === 'BLOCKQUOTE') {
          const kids = [...node.childNodes].filter((n) => !(n.nodeType === Node.TEXT_NODE && !n.nodeValue.trim()));
          const hasBlocks = kids.some((n) => n.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(n.tagName));
          if (!hasBlocks) blocks.push({ type: 'quote', runs: cleanRuns(inlineRuns(node, false, false, [])) });
          else {
            let buf = [];
            const pushBuf = () => { if (buf.length) blocks.push({ type: 'quote', runs: cleanRuns(buf) }); buf = []; };
            for (const k of kids) {
              if (k.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(k.tagName)) {
                pushBuf();
                blocks.push({ type: 'quote', runs: cleanRuns(inlineRuns(k, false, false, [])) });
              } else {
                const tmp = document.createElement('span');
                tmp.appendChild(k.cloneNode(true));
                buf.push(...inlineRuns(tmp, false, false, []));
              }
            }
            pushBuf();
          }
        } else {
          blocks.push({ type: 'p', runs: cleanRuns(inlineRuns(node, false, false, [])) });
        }
      } else if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR') {
        loose.push({ t: '\n', b: false, i: false });
        flushLoose();
      } else {
        const tmp = document.createElement('span');
        tmp.appendChild(node.cloneNode(true));
        loose.push(...inlineRuns(tmp, false, false, []));
      }
    }
    flushLoose();
    return blocks;
  }

  // ---------- Seçim yardımcıları ----------
  function textBeforeCaret(block) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return '';
    const r = sel.getRangeAt(0).cloneRange();
    r.selectNodeContents(block);
    r.setEnd(sel.anchorNode, sel.anchorOffset);
    return r.toString();
  }
  function caretAtBlockStart(block) {
    const sel = window.getSelection();
    if (!sel.rangeCount || !sel.isCollapsed) return false;
    return textBeforeCaret(block).replace(/​/g, '') === '';
  }

  // ---------- Editör ----------
  function create(el, { onChange, onSelection, autoText } = {}) {
    const exec = (cmd, val) => document.execCommand(cmd, false, val);
    try { exec('defaultParagraphSeparator', 'p'); exec('styleWithCSS', false); } catch { /* yok say */ }

    function updateEmpty() {
      const empty = el.textContent.replace(/[​\s]/g, '') === '' && !el.querySelector('ul,blockquote,h1,h2');
      el.classList.toggle('is-empty', empty);
    }

    // ---- Yapıyı düzgün tut: üst düzeyde yalnızca p/h1/h2/ul/blockquote; ul>li; blockquote>p ----
    const isInline = (n) => n.nodeType === Node.TEXT_NODE || (n.nodeType === Node.ELEMENT_NODE && !BLOCK_TAGS.has(n.tagName));
    function wrapLoose(container, tag) {
      let run = null;
      for (const n of [...container.childNodes]) {
        if (isInline(n)) {
          if (n.nodeType === Node.TEXT_NODE && !n.nodeValue.trim() && !run) { if (!n.nodeValue) n.remove(); continue; }
          if (!run) { run = document.createElement(tag); container.insertBefore(run, n); }
          run.appendChild(n);
        } else run = null;
      }
    }
    function normalize() {
      wrapLoose(el, 'p');
      for (const n of [...el.children]) {
        // p/h içinde blok varsa (ör. <p><ul>) blokları dışarı çıkar
        if (/^(P|DIV|H[1-6])$/.test(n.tagName) && [...n.children].some((c) => /^(UL|OL|BLOCKQUOTE|P|DIV|H[1-6])$/.test(c.tagName))) {
          for (const c of [...n.childNodes]) el.insertBefore(c, n);
          n.remove();
        }
      }
      wrapLoose(el, 'p');
      for (const n of [...el.children]) {
        if (n.tagName === 'DIV') { const p = document.createElement('p'); while (n.firstChild) p.appendChild(n.firstChild); n.replaceWith(p); }
        else if (n.tagName === 'OL') { const u = document.createElement('ul'); while (n.firstChild) u.appendChild(n.firstChild); n.replaceWith(u); }
        else if (n.tagName === 'BLOCKQUOTE') {
          wrapLoose(n, 'p');
          for (const c of [...n.children]) if (c.tagName !== 'P') { const p = document.createElement('p'); while (c.firstChild) p.appendChild(c.firstChild); c.replaceWith(p); }
          if (!n.children.length) n.remove();
        } else if (n.tagName === 'UL') {
          wrapLoose(n, 'li');
          if (!n.children.length) n.remove();
        }
      }
      for (const n of el.querySelectorAll('p,h1,h2,li')) if (!n.firstChild) n.appendChild(document.createElement('br'));
      mergeSiblings();
      if (!el.firstChild) el.innerHTML = '<p><br></p>';
    }
    function mergeSiblings() {
      for (const n of [...el.children]) {
        const prev = n.previousElementSibling;
        if (prev && n.parentNode && (n.tagName === 'UL' || n.tagName === 'BLOCKQUOTE') && prev.tagName === n.tagName) {
          while (n.firstChild) prev.appendChild(n.firstChild);
          n.remove();
        }
      }
    }

    // İmlecin bulunduğu "satır" öğesi: p/h1/h2 (üst düzey), li (ul içinde) ya da p (blockquote içinde).
    function lineOf(node) {
      while (node && node !== el) {
        const parent = node.parentNode;
        if (node.nodeType === Node.ELEMENT_NODE && (parent === el || /^(UL|OL|BLOCKQUOTE)$/.test(parent && parent.tagName))) {
          if (/^(UL|OL|BLOCKQUOTE)$/.test(node.tagName)) return null;
          return node;
        }
        node = parent;
      }
      return null;
    }
    function caretLine() {
      const sel = window.getSelection();
      if (!sel.rangeCount || !el.contains(sel.anchorNode)) return null;
      return lineOf(sel.anchorNode);
    }
    function kindOf(line) {
      if (!line) return 'p';
      const parent = line.parentNode.tagName;
      if (parent === 'BLOCKQUOTE') return 'quote';
      if (parent === 'UL' || parent === 'OL') return 'ul';
      if (line.tagName === 'H1') return 'h1';
      if (/^H[2-6]$/.test(line.tagName)) return 'h2';
      return 'p';
    }
    function blockType() { return kindOf(caretLine()); }

    function caretOffset(line) {
      const sel = window.getSelection();
      if (!sel.rangeCount || !line.contains(sel.anchorNode)) return 0;
      return textBeforeCaret(line).length;
    }
    function placeCaret(line, offset) {
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      let n, left = offset;
      const r = document.createRange();
      while ((n = walker.nextNode())) {
        if (left <= n.nodeValue.length) { r.setStart(n, left); r.collapse(true); break; }
        left -= n.nodeValue.length;
      }
      if (!n) { r.selectNodeContents(line); r.collapse(false); }
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    }

    function setBlock(type) {
      el.focus();
      normalize();
      const line = caretLine();
      if (!line || kindOf(line) === type) return;
      const offset = caretOffset(line);
      const parent = line.parentNode;

      // Yeni satır öğesini hazırla
      const tag = type === 'h1' || type === 'h2' ? type : type === 'ul' ? 'li' : 'p';
      const newLine = document.createElement(tag);
      while (line.firstChild) newLine.appendChild(line.firstChild);
      if (!newLine.firstChild) newLine.appendChild(document.createElement('br'));
      let block = newLine;
      if (type === 'ul') { block = document.createElement('ul'); block.appendChild(newLine); }
      if (type === 'quote') { block = document.createElement('blockquote'); block.appendChild(newLine); }

      if (parent === el) {
        el.replaceChild(block, line);
      } else {
        // Liste ya da alıntının ortasındaysa ikiye böl
        const after = document.createElement(parent.tagName.toLowerCase());
        while (line.nextSibling) after.appendChild(line.nextSibling);
        line.remove();
        parent.after(block);
        if (after.firstChild) block.after(after);
        if (!parent.children.length) parent.remove();
      }
      mergeSiblings();
      placeCaret(newLine, offset);
      changed();
    }

    function command(cmd) {
      el.focus();
      const cur = blockType();
      if (cmd === 'bold' || cmd === 'italic') exec(cmd);
      else if (cmd === 'h1' || cmd === 'h2') setBlock(cur === cmd ? 'p' : cmd);
      else if (cmd === 'ul') setBlock(cur === 'ul' ? 'p' : 'ul');
      else if (cmd === 'quote') setBlock(cur === 'quote' ? 'p' : 'quote');
      changed();
      reportSelection();
    }

    function state() {
      let bold = false, italic = false;
      try { bold = document.queryCommandState('bold'); italic = document.queryCommandState('italic'); } catch { /* */ }
      const t = blockType();
      return { bold: bold && t !== 'h1' && t !== 'h2', italic, block: t };
    }

    function changed() {
      updateEmpty();
      if (onChange) onChange();
    }
    function reportSelection() {
      if (onSelection && document.activeElement === el) onSelection(state());
    }

    // Satır başı kısayolları: "# ", "## ", "- ", "* ", "> "
    function markdownShortcut() {
      normalize();
      const line = caretLine();
      if (!line || kindOf(line) !== 'p') return false;
      const before = textBeforeCaret(line).replace(/ /g, ' ');
      const m = before.match(/^(#{1,2}|[-*]|>) $/);
      if (!m) return false;
      // İşaret karakterlerini sil (metnin geri kalanı kalsın)
      const sel = window.getSelection();
      const r = document.createRange();
      r.selectNodeContents(line);
      r.setEnd(sel.anchorNode, sel.anchorOffset);
      r.deleteContents();
      if (!line.textContent && !line.querySelector('br')) line.appendChild(document.createElement('br'));
      placeCaret(line, 0);
      const map = { '#': 'h1', '##': 'h2', '-': 'ul', '*': 'ul', '>': 'quote' };
      setBlock(map[m[1]]);
      return true;
    }

    // Bilgisayarda çift boşluk → nokta, cümle başı → büyük harf. Telefonda klavye zaten yapıyor.
    if (autoText) {
      let spaced = false; // son basılan tuş boşluktu
      let capped = null; // az önce büyütülen harfin yeri
      let keep = null; // büyütme silindi: orada yazılan harf olduğu gibi kalsın
      let busy = false;
      const insert = (e, text) => { e.preventDefault(); busy = true; try { exec('insertText', text); } finally { busy = false; } };
      const reset = () => { spaced = false; capped = keep = null; };
      el.addEventListener('beforeinput', (e) => {
        if (busy) return;
        const sel = window.getSelection();
        const line = sel.rangeCount ? lineOf(sel.getRangeAt(0).startContainer) : null;
        let before = '';
        if (line) {
          const r = document.createRange();
          r.selectNodeContents(line);
          r.setEnd(sel.getRangeAt(0).startContainer, sel.getRangeAt(0).startOffset);
          before = r.toString();
        }
        const at = before.length;
        const wasSpaced = spaced, wasCapped = capped, kept = keep;
        reset();
        if (e.inputType === 'deleteContentBackward') {
          if (sel.isCollapsed && wasCapped && wasCapped.line === line && wasCapped.at === at - 1) keep = wasCapped;
          return;
        }
        if (e.inputType !== 'insertText' || e.isComposing || !e.data) return;
        if (e.data === ' ') {
          if (wasSpaced && sel.isCollapsed && MD.endsWithWordSpace(before)) {
            sel.modify('extend', 'backward', 'character');
            insert(e, '. ');
          } else spaced = true;
          return;
        }
        if (!/^\p{Ll}$/u.test(e.data) || !MD.startsSentence(before)) return;
        if (kept && kept.line === line && kept.at === at) return;
        const up = e.data.toLocaleUpperCase('tr');
        if (up === e.data || up.length !== 1) return;
        insert(e, up);
        capped = { line: caretLine(), at };
      });
      el.addEventListener('mousedown', reset);
      el.addEventListener('blur', reset);
      el.addEventListener('keydown', (e) => { if (/^(Arrow|Home|End|Page)/.test(e.key)) reset(); });
    }

    el.addEventListener('input', (e) => {
      if (e.inputType === 'insertText' && e.data && /[  ]$/.test(e.data)) markdownShortcut();
      normalize();
      changed();
    });

    el.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && !e.altKey) {
        if (e.key === '1') { e.preventDefault(); command('h1'); return; }
        if (e.key === '2') { e.preventDefault(); command('h2'); return; }
        if (e.key === '0') { e.preventDefault(); setBlock('p'); return; }
        if (e.key.toLowerCase() === 'u') { e.preventDefault(); return; } // alt çizgi yok
      }
      const line = caretLine();
      if (!line) return;
      const t = kindOf(line);
      // Başlık/alıntı/listenin başında Backspace → normal paragrafa dön.
      if (e.key === 'Backspace' && caretAtBlockStart(line) && t !== 'p') {
        e.preventDefault();
        setBlock('p');
        return;
      }
      // Boş alıntı ya da liste satırında Enter → çık.
      if (e.key === 'Enter' && !e.shiftKey && (t === 'quote' || t === 'ul') && line.textContent.replace(/[​\s]/g, '') === '') {
        e.preventDefault();
        setBlock('p');
        return;
      }
      // Başlığın sonunda Enter → yeni satır normal paragraf olsun.
      if (e.key === 'Enter' && !e.shiftKey && (t === 'h1' || t === 'h2')) {
        const sel = window.getSelection();
        const r = document.createRange();
        r.selectNodeContents(line);
        r.setStart(sel.anchorNode, sel.anchorOffset);
        if (sel.isCollapsed && r.toString() === '') {
          e.preventDefault();
          const p = document.createElement('p');
          p.appendChild(document.createElement('br'));
          line.after(p);
          placeCaret(p, 0);
          changed();
        }
      }
    });

    // Yapıştırırken yalnızca düz metin.
    el.addEventListener('paste', (e) => {
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData).getData('text/plain');
      if (!text) return;
      const parts = text.replace(/\r\n?/g, '\n').split(/\n{2,}/);
      parts.forEach((p, idx) => {
        if (idx > 0) exec('insertParagraph');
        exec('insertText', p);
      });
    });

    // Bırakılan dosya/HTML eklenmesin.
    el.addEventListener('drop', (e) => {
      const text = e.dataTransfer && e.dataTransfer.getData('text/plain');
      e.preventDefault();
      if (text) exec('insertText', text);
    });

    document.addEventListener('selectionchange', reportSelection);

    return {
      el,
      command,
      state,
      focus(atEnd) {
        el.focus();
        if (atEnd) {
          const r = document.createRange();
          r.selectNodeContents(el);
          r.collapse(false);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(r);
        }
      },
      setMarkdown(md) {
        el.innerHTML = MD.toHtml(MD.fromMarkdown(md));
        updateEmpty();
      },
      getBlocks() { return domToBlocks(el); },
      getMarkdown() { return MD.toMarkdown(domToBlocks(el)); },
      getPlainText() { return MD.toPlain(domToBlocks(el)); },
    };
  }

  window.Editor = { create, domToBlocks };
})();
