// Günlüğüm — arayüz mantığı.
(async function () {
  const api = window.api;
  const $ = (s) => document.querySelector(s);

  const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
  const MONTHS_SHORT = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
  const DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
  const PALETTE = ['#c0705a', '#d4a24c', '#7a9a6b', '#3f8f88', '#5f8fa8', '#8c76a8', '#c27c9b', '#a3785a', '#6f6a63', '#b5534a'];
  const SAVE_DELAY = 900;

  const state = {
    entries: new Map(), // id → { id, created, title, category, body, persisted, plain }
    categories: [],
    prefs: {},
    tabs: [],
    active: null,
    filter: 'all',
    query: '',
    openDays: new Set(),
    view: 'editor', // editor | export
  };

  // ---------- Yardımcılar ----------
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const monthKey = (iso) => dayKey(iso).slice(0, 7);
  const fmtLong = (iso) => { const d = new Date(iso); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${DAYS[d.getDay()]}`; };
  const fmtShort = (iso) => { const d = new Date(iso); return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`; };
  const todayKey = () => dayKey(new Date().toISOString());
  const yesterdayKey = () => { const d = new Date(); d.setDate(d.getDate() - 1); return dayKey(d.toISOString()); };
  const lower = (s) => String(s || '').toLocaleLowerCase('tr');
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const rid = () => Math.random().toString(36).slice(2, 10);
  // Dar ekran: liste ve yazı ayrı sayfalar, sekme yok.
  const phone = window.matchMedia('(max-width: 700px)');

  const fallbackCat = { id: '', name: 'Kategorisiz', color: '#8a7f74' };
  const catById = (id) => state.categories.find((c) => c.id === id) || state.categories[0] || fallbackCat;
  const displayTitle = (e) => (e.title || '').trim() || catById(e.category).name;
  const plainOf = (e) => (e.plain != null ? e.plain : (e.plain = MD.mdToPlain(e.body)));
  const isBlank = (e) => !(e.title || '').trim() && !plainOf(e).trim();

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 2200);
  }

  let prefsTimer = null;
  function savePrefs(patch) {
    Object.assign(state.prefs, patch);
    clearTimeout(prefsTimer);
    prefsTimer = setTimeout(() => api.setPrefs(state.prefs), 300);
  }
  function rememberTabs() {
    const persistedTabs = state.tabs.filter((id) => state.entries.get(id)?.persisted);
    savePrefs({ tabs: persistedTabs, active: state.active });
  }

  // ---------- Editör ----------
  const editor = Editor.create($('#editor'), {
    autoText: !api.web,
    onChange: () => {
      const e = state.entries.get(state.active);
      if (!e) return;
      e.plain = null;
      e.bodyStale = true;
      markDirty(e.id);
      scheduleWordCount();
    },
    onSelection: (s) => {
      document.querySelectorAll('#toolbar button').forEach((b) => {
        const c = b.dataset.cmd;
        b.classList.toggle('on', (c === 'bold' && s.bold) || (c === 'italic' && s.italic) || c === s.block);
      });
    },
  });
  document.querySelectorAll('#toolbar button').forEach((b) => {
    b.addEventListener('mousedown', (ev) => ev.preventDefault()); // editördeki seçim kaybolmasın
    b.addEventListener('click', () => editor.command(b.dataset.cmd));
  });

  function captureActive() {
    const e = state.entries.get(state.active);
    if (e && e.bodyStale) {
      e.body = editor.getMarkdown();
      e.plain = null;
      e.bodyStale = false;
    }
  }

  // ---------- Kayıt ----------
  const timers = new Map();
  const dirty = new Set();
  let chain = Promise.resolve();

  function setStatus(kind) {
    const el = $('#save-status');
    if (kind === 'saving') el.innerHTML = '<span class="ok">Kaydediliyor…</span>';
    else if (kind === 'saved') el.innerHTML = '<span class="ok">Kaydedildi</span>';
    else if (kind === 'error') el.innerHTML = '<span class="err">Kaydedilemedi, tekrar deneniyor…</span>';
    else el.textContent = '';
  }

  function markDirty(id) {
    dirty.add(id);
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => saveNow(id), SAVE_DELAY));
  }

  function saveNow(id) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    if (id === state.active) captureActive();
    chain = chain.then(() => doSave(id));
    return chain;
  }

  async function doSave(id) {
    const e = state.entries.get(id);
    if (!e || !dirty.has(id)) return;
    dirty.delete(id);
    if (!e.persisted && isBlank(e)) { if (id === state.active) setStatus(''); return; }
    if (id === state.active) setStatus('saving');
    try {
      await api.saveEntry({ id: e.id, created: e.created, title: e.title || '', category: e.category, body: e.body || '' });
      const wasNew = !e.persisted;
      e.persisted = true;
      if (wasNew) rememberTabs();
      if (id === state.active && !dirty.has(id)) setStatus('saved');
      sync.touch();
    } catch (err) {
      console.error(err);
      dirty.add(id);
      setStatus('error');
      setTimeout(() => { if (dirty.has(id)) saveNow(id); }, 4000);
    }
  }

  async function flushAll() {
    captureActive();
    for (const id of [...dirty]) saveNow(id);
    await chain;
  }

  // ---------- Yazılar ----------
  function addEntry(raw, persisted) {
    const e = { id: raw.id, created: raw.created, title: raw.title || '', category: raw.category, body: raw.body || '', persisted, plain: null };
    state.entries.set(e.id, e);
    return e;
  }

  async function newEntry() {
    const cat = state.filter !== 'all' ? state.filter
      : (state.categories.some((c) => c.id === state.prefs.lastCategory) ? state.prefs.lastCategory : state.categories[0]?.id);
    const raw = await api.newEntry(cat);
    const e = addEntry(raw, false);
    state.openDays.add(dayKey(e.created));
    openEntry(e.id);
    editor.focus(true);
  }

  function openEntry(id) {
    if (phone.matches) for (const other of state.tabs.slice()) if (other !== id && other !== state.active) closeTab(other);
    if (!state.tabs.includes(id)) {
      const at = state.tabs.indexOf(state.active);
      state.tabs.splice(at >= 0 ? at + 1 : state.tabs.length, 0, id);
    }
    activate(id);
  }

  function activate(id) {
    if (state.active && state.active !== id) {
      captureActive();
      if (dirty.has(state.active)) saveNow(state.active);
    }
    state.active = id;
    state.view = 'editor';
    const e = state.entries.get(id);
    if (e) {
      editor.setMarkdown(e.body);
      e.bodyStale = false;
      state.openDays.add(dayKey(e.created));
      $('#editor-area').scrollTop = 0;
      setStatus(e.persisted ? 'saved' : '');
    }
    renderAll();
    rememberTabs();
  }

  function closeTab(id) {
    const idx = state.tabs.indexOf(id);
    if (idx < 0) return;
    if (id === state.active) captureActive();
    if (dirty.has(id)) saveNow(id);
    const e = state.entries.get(id);
    if (e && !e.persisted && isBlank(e)) state.entries.delete(id); // hiç yazılmamış taslak iz bırakmaz
    state.tabs.splice(idx, 1);
    if (id === state.active) {
      const next = state.tabs[idx] || state.tabs[idx - 1] || null;
      state.active = null;
      if (next) activate(next);
      else { renderAll(); rememberTabs(); }
    } else {
      renderAll();
      rememberTabs();
    }
  }

  function askConfirm(text, okLabel = 'Sil') {
    return new Promise((resolve) => {
      $('#confirm-text').textContent = text;
      $('#confirm-ok').textContent = okLabel;
      $('#confirm-backdrop').hidden = false;
      $('#confirm-ok').focus();
      const done = (v) => {
        $('#confirm-backdrop').hidden = true;
        $('#confirm-ok').onclick = $('#confirm-cancel').onclick = null;
        document.removeEventListener('keydown', onKey, true);
        resolve(v);
      };
      const onKey = (ev) => {
        if (ev.key === 'Escape') { ev.stopPropagation(); done(false); }
      };
      document.addEventListener('keydown', onKey, true);
      $('#confirm-ok').onclick = () => done(true);
      $('#confirm-cancel').onclick = () => done(false);
    });
  }

  // Yazıyı ekrandan kaldırır (diskten silinmiş olmalı).
  function dropEntry(id) {
    const e = state.entries.get(id);
    dirty.delete(id);
    e.persisted = false; e.bodyStale = false;
    e.title = ''; e.body = ''; e.plain = '';
    if (id === state.active) editor.setMarkdown('');
    closeTab(id);
    state.entries.delete(id);
    renderAll();
  }

  async function deleteEntry(id) {
    const e = state.entries.get(id);
    if (!e) return;
    if (e.persisted || !isBlank(e)) {
      const linked = !!sync.st.config;
      const how = !api.web ? `Yazı Geri Dönüşüm Kutusu'na taşınır, oradan geri alabilirsin.${linked ? ' Bağlı cihazlardan da silinir.' : ''}`
        : linked ? 'Bağlı cihazlardan da silinir. Bilgisayarındaki kopyası Geri Dönüşüm Kutusu\'na taşınır.' : 'Bu geri alınamaz.';
      const ok = await askConfirm(`“${displayTitle(e)}” silinsin mi? ${how}`);
      if (!ok) return;
    }
    clearTimeout(timers.get(id));
    dirty.delete(id);
    await chain;
    if (e.persisted) {
      try { await api.deleteEntry(id); } catch (err) { console.error(err); toast('Silinemedi'); return; }
      await sync.noteDelete(id);
      sync.touch();
    }
    dropEntry(id);
    toast('Yazı silindi');
  }

  // ---------- Kenar çubuğu ----------
  function visibleEntries() {
    const q = lower(state.query.trim());
    return [...state.entries.values()].filter((e) => {
      if (state.filter !== 'all' && e.category !== state.filter) return false;
      if (!q) return true;
      if (e.id === state.active) captureActive();
      return lower(displayTitle(e)).includes(q) || lower(plainOf(e)).includes(q);
    });
  }

  function snippet(e, q) {
    const text = plainOf(e).replace(/\s+/g, ' ');
    const i = lower(text).indexOf(q);
    if (i < 0) return '';
    const start = Math.max(0, i - 24);
    const before = (start > 0 ? '…' : '') + text.slice(start, i);
    return esc(before) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + esc(text.slice(i + q.length, i + q.length + 60));
  }

  function renderSidebar() {
    const list = $('#entry-list');
    const q = lower(state.query.trim());
    const items = visibleEntries().sort((a, b) => b.created.localeCompare(a.created));
    if (!items.length) {
      list.innerHTML = `<div class="list-empty">${q ? 'Sonuç bulunamadı.' : state.filter !== 'all' ? 'Bu kategoride henüz yazı yok.' : 'Henüz yazı yok.<br>İlk yazını yazmaya başla.'}</div>`;
      return;
    }
    const months = new Map();
    for (const e of items) {
      const mk = monthKey(e.created);
      if (!months.has(mk)) months.set(mk, new Map());
      const days = months.get(mk);
      const dk = dayKey(e.created);
      if (!days.has(dk)) days.set(dk, []);
      days.get(dk).push(e);
    }
    const tk = todayKey(), yk = yesterdayKey();
    let html = '';
    for (const [mk, days] of months) {
      const [y, m] = mk.split('-').map(Number);
      html += `<div class="month-label">${MONTHS[m - 1]} ${y}</div>`;
      for (const [dk, entries] of days) {
        const d = new Date(entries[0].created);
        const label = dk === tk ? 'Bugün' : dk === yk ? 'Dün' : `${d.getDate()} ${MONTHS[d.getMonth()]}`;
        const open = !!q || state.openDays.has(dk);
        html += `<button class="day-row${open ? ' open' : ''}" data-day="${dk}" type="button">` +
          `<span class="icon small chev" data-icon="chevron"></span><span>${esc(label)}</span>` +
          `<span class="count">${entries.length}</span></button>`;
        if (!open) continue;
        html += '<div class="day-entries">';
        for (const e of entries.slice().sort((a, b) => a.created.localeCompare(b.created))) {
          const cat = catById(e.category);
          const snip = q ? snippet(e, q) : '';
          html += `<button class="entry-row${e.id === state.active ? ' active' : ''}${snip ? ' search-hit' : ''}" data-id="${e.id}" type="button" title="${esc(displayTitle(e))}">` +
            `<span class="dot" style="background:${esc(cat.color)}"></span>` +
            `<span class="name">${esc(displayTitle(e))}</span>` +
            (snip ? `<span class="snippet">${snip}</span>` : '') + '</button>';
        }
        html += '</div>';
      }
    }
    list.innerHTML = html;
    Icons.apply(list);
  }

  $('#entry-list').addEventListener('click', (ev) => {
    const day = ev.target.closest('.day-row');
    if (day) {
      const dk = day.dataset.day;
      if (state.openDays.has(dk)) state.openDays.delete(dk); else state.openDays.add(dk);
      renderSidebar();
      return;
    }
    const row = ev.target.closest('.entry-row');
    if (row) openEntry(row.dataset.id);
  });

  // ---------- Sekmeler ----------
  function renderTabs() {
    const box = $('#tabs');
    box.innerHTML = state.tabs.map((id) => {
      const e = state.entries.get(id);
      if (!e) return '';
      return `<div class="tab${id === state.active ? ' active' : ''}" role="tab" aria-selected="${id === state.active}" data-id="${id}" title="${esc(displayTitle(e))} — ${esc(fmtLong(e.created))}">` +
        `<span class="tab-date">${fmtShort(e.created)}</span><span class="tab-label">${esc(displayTitle(e))}</span>` +
        `<button class="tab-close" type="button" title="Kapat (Ctrl+W)"><span class="icon" data-icon="x"></span></button></div>`;
    }).join('');
    Icons.apply(box);
    const act = box.querySelector('.tab.active');
    if (act) act.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  $('#tabs').addEventListener('click', (ev) => {
    const tab = ev.target.closest('.tab');
    if (!tab) return;
    if (ev.target.closest('.tab-close')) closeTab(tab.dataset.id);
    else if (tab.dataset.id !== state.active) activate(tab.dataset.id);
    else if (state.view !== 'editor') exportView.close();
  });
  $('#tabs').addEventListener('auxclick', (ev) => {
    const tab = ev.target.closest('.tab');
    if (tab && ev.button === 1) closeTab(tab.dataset.id);
  });
  $('#tabs').addEventListener('wheel', (ev) => {
    if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) { $('#tabs').scrollLeft += ev.deltaY; ev.preventDefault(); }
  }, { passive: false });

  // ---------- Yazı başlığı ve bilgiler ----------
  function renderMeta() {
    const e = state.entries.get(state.active);
    const inExport = state.view === 'export';
    $('#export-area').hidden = !inExport;
    $('#editor-area').hidden = !e || inExport;
    $('#empty-state').hidden = !!e || inExport;
    $('#statusbar').style.visibility = e && !inExport ? 'visible' : 'hidden';
    if (!e || inExport) return;
    const cat = catById(e.category);
    const title = $('#entry-title');
    if (document.activeElement !== title || title.value !== e.title) title.value = e.title;
    title.placeholder = cat.name;
    $('#category-btn .dot').style.background = cat.color;
    $('#category-btn .label').textContent = cat.name;
    $('#entry-date').textContent = fmtLong(e.created);
    updateWordCount();
  }

  $('#entry-title').addEventListener('input', () => {
    const e = state.entries.get(state.active);
    if (!e) return;
    e.title = $('#entry-title').value.replace(/[\r\n]/g, ' ');
    markDirty(e.id);
    renderTabs();
    renderSidebar();
  });
  $('#entry-title').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === 'ArrowDown') {
      ev.preventDefault();
      $('#editor').focus();
    }
  });
  $('#delete-entry').addEventListener('click', () => state.active && deleteEntry(state.active));

  // ---------- Kelime sayısı ----------
  let wcTimer = null;
  function scheduleWordCount() {
    clearTimeout(wcTimer);
    wcTimer = setTimeout(updateWordCount, 250);
  }
  function updateWordCount() {
    const show = state.prefs.showWords !== false;
    const wc = $('#word-count');
    wc.hidden = !show;
    const btn = $('#toggle-words');
    btn.querySelector('.icon').dataset.icon = show ? 'eye' : 'eye-off';
    btn.title = show ? 'Kelime sayısını gizle' : 'Kelime sayısını göster';
    Icons.apply(btn);
    if (!show || !state.active) return;
    const n = MD.countWords(editor.getPlainText());
    wc.textContent = `${n.toLocaleString('tr-TR')} kelime`;
  }
  $('#toggle-words').addEventListener('click', () => {
    savePrefs({ showWords: state.prefs.showWords === false });
    updateWordCount();
  });

  // ---------- Açılır listeler (kategori seçimi, süzme) ----------
  let popoverClose = null;
  function openPopover(anchor, options, onPick) {
    closePopover();
    const pop = $('#popover');
    pop.innerHTML = options.map((o, i) => {
      if (o.divider) return '<div class="divider"></div>';
      return `<button class="opt${o.subtle ? ' subtle' : ''}" data-i="${i}" type="button">` +
        (o.icon ? `<span class="icon small" data-icon="${o.icon}"></span>` : o.dotClass ? `<span class="dot ${o.dotClass}"></span>` : `<span class="dot" style="background:${esc(o.color)}"></span>`) +
        `<span>${esc(o.label)}</span>` + (o.checked ? '<span class="check icon small" data-icon="check"></span>' : '') + '</button>';
    }).join('');
    Icons.apply(pop);
    pop.hidden = false;
    const r = anchor.getBoundingClientRect();
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    pop.style.left = Math.min(r.left, window.innerWidth - pw - 8) + 'px';
    pop.style.top = (r.bottom + ph + 6 > window.innerHeight ? Math.max(8, r.top - ph - 6) : r.bottom + 6) + 'px';
    pop.onclick = (ev) => {
      const b = ev.target.closest('.opt');
      if (!b) return;
      closePopover();
      onPick(options[Number(b.dataset.i)]);
    };
    const outside = (ev) => { if (!pop.contains(ev.target) && !anchor.contains(ev.target)) closePopover(); };
    const key = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); closePopover(); } };
    setTimeout(() => document.addEventListener('pointerdown', outside), 0);
    document.addEventListener('keydown', key, true);
    popoverClose = () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', key, true);
    };
    pop.querySelector('.opt')?.focus();
  }
  function closePopover() {
    $('#popover').hidden = true;
    if (popoverClose) popoverClose();
    popoverClose = null;
  }

  $('#category-btn').addEventListener('click', () => {
    const e = state.entries.get(state.active);
    if (!e) return;
    const opts = state.categories.map((c) => ({ id: c.id, label: c.name, color: c.color, checked: c.id === e.category }));
    opts.push({ divider: true }, { edit: true, label: 'Kategorileri düzenle…', icon: 'settings', subtle: true });
    openPopover($('#category-btn'), opts, (o) => {
      if (o.edit) return openCategories();
      if (o.id === e.category) return;
      e.category = o.id;
      savePrefs({ lastCategory: o.id });
      markDirty(e.id);
      saveNow(e.id);
      renderAll();
    });
  });

  $('#filter-btn').addEventListener('click', () => {
    const opts = [{ id: 'all', label: 'Tüm kategoriler', dotClass: 'all', checked: state.filter === 'all' }];
    for (const c of state.categories) opts.push({ id: c.id, label: c.name, color: c.color, checked: state.filter === c.id });
    opts.push({ divider: true }, { edit: true, label: 'Kategorileri düzenle…', icon: 'settings', subtle: true });
    openPopover($('#filter-btn'), opts, (o) => {
      if (o.edit) return openCategories();
      state.filter = o.id;
      renderFilter();
      renderSidebar();
    });
  });

  function renderFilter() {
    if (state.filter !== 'all' && !state.categories.some((c) => c.id === state.filter)) state.filter = 'all';
    const dot = $('#filter-dot');
    if (state.filter === 'all') {
      dot.className = 'dot all';
      dot.style.background = '';
      $('#filter-label').textContent = 'Tüm kategoriler';
    } else {
      const c = catById(state.filter);
      dot.className = 'dot';
      dot.style.background = c.color;
      $('#filter-label').textContent = c.name;
    }
  }

  // ---------- Kategoriler penceresi ----------
  let editingColor = null;
  function openCategories() {
    closePopover();
    editingColor = null;
    renderCategoryList();
    $('#modal-backdrop').hidden = false;
  }
  async function closeCategories() {
    for (const c of state.categories) if (!c.name.trim()) c.name = 'İsimsiz kategori';
    $('#modal-backdrop').hidden = true;
    await persistCategories();
    renderAll();
  }
  async function persistCategories() {
    // Kategori adı değişince başlıksız yazıların dosya adları da güncellenir (ana süreçte).
    await chain;
    chain = chain.then(() => api.saveCategories(state.categories.map((c) => ({ ...c, name: c.name.trim() || 'İsimsiz kategori' })))).catch((err) => {
      console.error(err);
      toast('Kategoriler kaydedilemedi');
    });
    await chain;
    sync.touch();
  }

  function renderCategoryList() {
    const counts = {};
    for (const e of state.entries.values()) if (e.persisted) counts[e.category] = (counts[e.category] || 0) + 1;
    const box = $('#cat-list');
    box.innerHTML = state.categories.map((c) => {
      const open = editingColor === c.id;
      const colors = open ? `<div class="cat-colors">` +
        PALETTE.map((p) => `<button class="swatch${p.toLowerCase() === c.color.toLowerCase() ? ' on' : ''}" data-color="${p}" style="background:${p}" type="button" title="${p}"></button>`).join('') +
        `<label class="custom-color" title="Başka bir renk seç"><input type="color" value="${esc(c.color)}"></label></div>` : '';
      return `<div class="cat-item" data-id="${c.id}"><div class="cat-main">` +
        `<button class="cat-swatch-btn" style="background:${esc(c.color)}" type="button" title="Rengi değiştir"></button>` +
        `<input class="cat-name" value="${esc(c.name)}" maxlength="40" spellcheck="false" aria-label="Kategori adı">` +
        `<span class="cat-count">${counts[c.id] || 0} yazı</span>` +
        (state.categories.length > 1 ? `<button class="ghost icon-btn danger cat-del" type="button" title="Kategoriyi sil"><span class="icon small" data-icon="trash"></span></button>` : '') +
        `</div>${colors}</div>`;
    }).join('');
    Icons.apply(box);
  }

  $('#cat-list').addEventListener('click', async (ev) => {
    const item = ev.target.closest('.cat-item');
    if (!item) return;
    const c = state.categories.find((x) => x.id === item.dataset.id);
    if (ev.target.closest('.cat-swatch-btn')) {
      editingColor = editingColor === c.id ? null : c.id;
      renderCategoryList();
      return;
    }
    const sw = ev.target.closest('.swatch');
    if (sw) {
      c.color = sw.dataset.color;
      renderCategoryList();
      renderAll();
      return;
    }
    if (ev.target.closest('.cat-del')) {
      const others = state.categories.filter((x) => x.id !== c.id);
      const affected = [...state.entries.values()].filter((e) => e.category === c.id);
      const msg = affected.length
        ? `“${c.name}” kategorisi silinsin mi? İçindeki ${affected.length} yazı silinmez, “${others[0].name}” kategorisine taşınır.`
        : `“${c.name}” kategorisi silinsin mi?`;
      if (!(await askConfirm(msg))) return;
      state.categories = others;
      for (const e of affected) {
        e.category = others[0].id;
        if (e.persisted) { markDirty(e.id); saveNow(e.id); }
      }
      if (state.prefs.lastCategory === c.id) savePrefs({ lastCategory: others[0].id });
      await persistCategories();
      renderCategoryList();
      renderFilter();
      renderAll();
    }
  });
  $('#cat-list').addEventListener('input', (ev) => {
    const item = ev.target.closest('.cat-item');
    if (!item) return;
    const c = state.categories.find((x) => x.id === item.dataset.id);
    if (ev.target.classList.contains('cat-name')) {
      c.name = ev.target.value;
      renderTabs(); renderSidebar(); renderMeta(); renderFilter();
    } else if (ev.target.type === 'color') {
      c.color = ev.target.value;
      item.querySelector('.cat-swatch-btn').style.background = c.color;
      item.querySelectorAll('.swatch').forEach((s) => s.classList.remove('on'));
      renderSidebar(); renderMeta(); renderFilter();
    }
  });
  $('#cat-list').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.classList.contains('cat-name')) ev.target.blur();
  });
  $('#cat-add').addEventListener('click', () => {
    const used = new Set(state.categories.map((c) => c.color.toLowerCase()));
    const color = PALETTE.find((p) => !used.has(p.toLowerCase())) || PALETTE[state.categories.length % PALETTE.length];
    const c = { id: rid(), name: 'Yeni kategori', color };
    state.categories.push(c);
    editingColor = c.id;
    renderCategoryList();
    const input = $(`#cat-list .cat-item[data-id="${c.id}"] .cat-name`);
    input.focus();
    input.select();
  });
  $('#cat-close').addEventListener('click', closeCategories);
  $('#modal-backdrop').addEventListener('mousedown', (ev) => { if (ev.target.id === 'modal-backdrop') closeCategories(); });

  // ---------- Tema ----------
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() {
    const mode = state.prefs.theme || 'system';
    const dark = mode === 'dark' || (mode === 'system' && media.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    if (api.web) try { localStorage.setItem('tema', dark ? 'dark' : 'light'); } catch { /* */ }
    if (window.api.setTitleBarColors) {
      const cs = getComputedStyle(document.documentElement);
      window.api.setTitleBarColors(cs.getPropertyValue('--bg').trim(), cs.getPropertyValue('--text-soft').trim());
    }
    const bar = getComputedStyle(document.documentElement).getPropertyValue('--sidebar').trim();
    // Etiket yenisiyle değiştirilir: iPhone yalnızca içeriği değişen etiketi gözden kaçırabiliyor.
    document.querySelectorAll('meta[name=theme-color]').forEach((m) => { const n = m.cloneNode(); n.content = bar; m.replaceWith(n); });
    const btn = $('#theme-btn');
    btn.querySelector('.icon').dataset.icon = mode === 'system' ? 'auto' : mode === 'dark' ? 'moon' : 'sun';
    btn.title = `Tema: ${mode === 'system' ? 'Sistem' : mode === 'dark' ? 'Koyu' : 'Açık'} (değiştirmek için tıkla)`;
    Icons.apply(btn);
  }
  media.addEventListener('change', applyTheme);
  $('#theme-btn').addEventListener('click', () => {
    const order = ['system', 'light', 'dark'];
    const next = order[(order.indexOf(state.prefs.theme || 'system') + 1) % order.length];
    savePrefs({ theme: next });
    applyTheme();
    toast(`Tema: ${next === 'system' ? 'Sistem ayarı' : next === 'dark' ? 'Koyu' : 'Açık'}`);
  });

  // ---------- Kenar çubuğu gizle/göster ----------
  function applySidebar() {
    document.body.classList.toggle('sidebar-hidden', !!state.prefs.sidebarHidden);
  }
  function toggleSidebar() {
    savePrefs({ sidebarHidden: !state.prefs.sidebarHidden });
    applySidebar();
  }
  $('#toggle-sidebar').addEventListener('click', toggleSidebar);

  // ---------- Arama ----------
  let searchTimer = null;
  $('#search').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.query = $('#search').value; renderSidebar(); }, 120);
  });
  $('#search').addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { $('#search').value = ''; state.query = ''; renderSidebar(); $('#editor').focus(); }
    if (ev.key === 'Enter') { const first = $('#entry-list .entry-row'); if (first) openEntry(first.dataset.id); }
  });

  // ---------- Diğer butonlar ve kısayollar ----------
  $('#new-entry').addEventListener('click', newEntry);
  $('#empty-new').addEventListener('click', newEntry);
  $('#open-folder').addEventListener('click', async () => {
    await flushAll();
    api.openFolder();
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !$('#modal-backdrop').hidden && $('#confirm-backdrop').hidden && $('#popover').hidden) {
      ev.preventDefault();
      closeCategories();
      return;
    }
    const mod = ev.ctrlKey || ev.metaKey;
    if (!mod) return;
    const k = ev.key.toLowerCase();
    if (k === 'n' && !ev.shiftKey) { ev.preventDefault(); newEntry(); }
    else if (k === 'w') { ev.preventDefault(); if (state.active) closeTab(state.active); }
    else if (k === 'f') { ev.preventDefault(); if (state.prefs.sidebarHidden) toggleSidebar(); $('#search').focus(); $('#search').select(); }
    else if (ev.key === '\\') { ev.preventDefault(); toggleSidebar(); }
    else if (ev.key === 'Tab' && state.tabs.length > 1) {
      ev.preventDefault();
      const i = state.tabs.indexOf(state.active);
      const n = state.tabs.length;
      activate(state.tabs[(i + (ev.shiftKey ? -1 : 1) + n) % n]);
    } else if (k === 's') { ev.preventDefault(); flushAll().then(() => toast('Kaydedildi')); }
  });

  function renderAll() {
    document.body.classList.toggle('show-main', !!state.active || state.view === 'export');
    renderTabs();
    renderSidebar();
    renderMeta();
    exportView.render();
  }

  // ---------- Dışa aktarma görünümü (export-view.js) ----------
  const exportView = ExportView.init({
    api, state, $, esc, dayKey, catById, displayTitle, flushAll, toast, savePrefs,
    renderAll: () => renderAll(), openEntry, openPopover,
  });

  // ---------- Eşitleme (sync-ui.js, ../sync.js) ----------
  // Yazı kullanıcı görmeden değişmesin: gelen hâl yalnızca buradaki hâl beklenen hâlse uygulanır.
  const unchanged = (id, hash) => {
    const e = state.entries.get(id);
    if (hash === null) return !e;
    return !!e && e.persisted && !dirty.has(id) && !(id === state.active && e.bodyStale) && Sync.hashEntry(e) === hash;
  };
  const queue = (fn) => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };
  const plainEntry = (e) => ({ id: e.id, created: e.created, title: e.title, category: e.category, body: e.body });
  const sync = SyncUi.init({
    api,
    hooks: {
      flush: flushAll,
      entries: () => [...state.entries.values()].filter((e) => e.persisted).map(plainEntry),
      async apply(r, hash) {
        if (!unchanged(r.id, hash)) return false;
        const e = state.entries.get(r.id) || addEntry(r, true);
        Object.assign(e, { title: r.title, category: r.category, body: r.body, plain: null });
        if (r.id === state.active) editor.setMarkdown(r.body);
        renderAll();
        try { await queue(() => api.saveEntry(plainEntry(r))); } catch (err) { markDirty(r.id); throw err; }
        return true;
      },
      async remove(id, hash) {
        if (!unchanged(id, hash)) return false;
        await queue(() => api.deleteEntry(id));
        if (!unchanged(id, hash)) { markDirty(id); return false; } // silinirken yazılmaya başlandıysa yazı kalır
        dropEntry(id);
        return true;
      },
      async addCopy(r) {
        const raw = { ...(await api.newEntry(r.category)), ...r };
        await queue(() => api.saveEntry(plainEntry(raw)));
        addEntry(raw, true);
        renderAll();
        toast('Bir yazı iki cihazda da değişmiş; ikisi de saklandı');
      },
      categories: () => state.categories,
      categoriesBusy: () => !$('#modal-backdrop').hidden,
      async setCategories(list, hash) {
        if (!$('#modal-backdrop').hidden || Sync.hashCats(state.categories) !== hash) return false;
        state.categories = list;
        renderFilter();
        renderAll();
        await queue(() => api.saveCategories(list));
        return true;
      },
    },
    onStatus(st) {
      const el = $('#sync-line');
      el.hidden = st.status === 'off';
      el.classList.toggle('err', st.status === 'error' && st.error !== 'offline');
      if (st.status !== 'syncing' || !el.textContent) {
        el.textContent = st.status === 'error' ? (st.error === 'offline' ? 'Çevrimdışı' : 'Eşitlenemedi') : settings.statusText();
      }
      settings.onStatus();
    },
  });

  // ---------- Ayarlar penceresi (settings.js) ----------
  const settings = Settings.init({ api, $, esc, toast, askConfirm, closePopover, sync });
  $('#sync-line').addEventListener('click', () => settings.open());

  // ---------- Telefon ----------
  document.querySelectorAll('[data-press]').forEach((b) => b.addEventListener('click', () => $('#' + b.dataset.press).click()));
  $('#phone-back').addEventListener('click', () => {
    if (state.view === 'export') { exportView.close(); return; }
    document.activeElement?.blur();
    if (state.active) closeTab(state.active);
  });
  // Ekranın sol kenarından sağa kaydırınca listeye döner.
  {
    const main = $('#main');
    let start = null; // { id, x, y, t }
    let dx = 0;
    let settling = false;
    const settle = (back) => {
      settling = true;
      start = null;
      main.style.transition = 'transform .2s ease-out';
      main.style.transform = `translateX(${back ? '100%' : '0'})`;
      setTimeout(() => {
        if (back) $('#phone-back').click();
        main.style.transition = main.style.transform = '';
        document.body.classList.remove('swiping');
        settling = false;
      }, 210);
    };
    const swiping = () => document.body.classList.contains('swiping');
    main.addEventListener('touchstart', (ev) => {
      if (settling || swiping()) return;
      const t = ev.touches[0];
      start = phone.matches && ev.touches.length === 1 && t.clientX <= 30 ? { id: t.identifier, x: t.clientX, y: t.clientY, t: ev.timeStamp } : null;
      dx = 0;
    }, { passive: true });
    main.addEventListener('touchmove', (ev) => {
      if (!start) return;
      const t = [...ev.touches].find((x) => x.identifier === start.id);
      if (!t) return;
      dx = Math.max(0, t.clientX - start.x);
      if (!swiping()) {
        const dy = Math.abs(t.clientY - start.y);
        if (dy > 10 && dy > dx) { start = null; return; } // yukarı aşağı kaydırma
        if (dx < 10 || dx <= dy) return;
        document.body.classList.add('swiping');
      }
      if (ev.cancelable) ev.preventDefault();
      main.style.transform = `translateX(${dx}px)`;
    }, { passive: false });
    main.addEventListener('touchend', (ev) => {
      if (!start || [...ev.touches].some((x) => x.identifier === start.id)) return;
      if (!swiping()) { start = null; return; }
      const fast = dx > 40 && dx / Math.max(1, ev.timeStamp - start.t) > 0.5;
      settle(fast || dx > window.innerWidth * 0.35);
    });
    main.addEventListener('touchcancel', () => { if (start && swiping()) settle(false); else start = null; });
  }
  phone.addEventListener('change', renderAll);
  if (api.web) {
    // Uygulama arka plana atılınca bekleyenleri hemen yaz (iPhone sonradan durdurabilir).
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushAll(); });
    window.addEventListener('pagehide', () => flushAll());
    // Klavye açılınca uygulama kalan yere sığsın, imleç görünür kalsın.
    const vv = window.visualViewport;
    const fit = () => {
      const open = phone.matches && window.innerHeight - vv.height > 120;
      const app = $('#app');
      document.body.classList.toggle('keyboard', open);
      app.style.height = open ? `${vv.height}px` : '';
      app.style.transform = open && vv.offsetTop ? `translateY(${vv.offsetTop}px)` : '';
      const sel = window.getSelection();
      if (!open || document.activeElement !== $('#editor') || !sel.rangeCount) return;
      const r = sel.getRangeAt(0).getBoundingClientRect();
      const area = $('#editor-area');
      const over = r.bottom - (area.getBoundingClientRect().bottom - 24);
      if (r.height && over > 0) area.scrollTop += over;
    };
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
  }

  // ---------- Kapanırken kaydet ----------
  api.onFlushRequest(async () => {
    try { await flushAll(); } catch (e) { console.error(e); }
    clearTimeout(prefsTimer);
    try { await api.setPrefs(state.prefs); } catch { /* */ }
    api.flushDone();
  });
  window.addEventListener('beforeunload', () => { captureActive(); });

  // ---------- Başlangıç ----------
  state.prefs = (await api.getPrefs()) || {};
  state.categories = (await api.getCategories()) || [];
  for (const raw of (await api.listEntries()) || []) addEntry(raw, true);
  applyTheme();
  applySidebar();
  renderFilter();
  state.openDays.add(todayKey());

  state.tabs = (state.prefs.tabs || []).filter((id) => state.entries.has(id));
  if (phone.matches) {
    state.tabs = []; // telefonda listeyle açılır
    renderAll();
  } else if (state.tabs.length) {
    activate(state.tabs.includes(state.prefs.active) ? state.prefs.active : state.tabs[state.tabs.length - 1]);
    editor.focus(true);
  } else {
    await newEntry();
  }
  sync.load();
  window.__app = { state, flushAll, editor, exportView, settings, sync }; // test için
})();
