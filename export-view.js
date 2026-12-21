// Dışa aktarma görünümü: kapsam seçimi, panoya kopyalama ve dosyaya kaydetme.
// app.js, kendi durumunu ve yardımcılarını ctx ile verir.
window.ExportView = {
  init(ctx) {
    const { api, state, $, esc, dayKey, catById, displayTitle, flushAll, toast, savePrefs } = ctx;
    const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

    const an = {
      kind: 'entry',     // entry | day | range | all
      entryId: null,
      day: null,
      from: null,
      to: null,
      cats: [],          // boşsa tüm kategoriler
    };
    let defaultPrompt = '';
    let previewTimer = null;
    let previewSeq = 0;

    const isOpen = () => state.view === 'export';
    const shiftDay = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return dayKey(d.toISOString()); };
    const fmtDay = (key) => { const [y, m, d] = key.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

    // ---------- Açma / kapama ----------
    function open(scope) {
      const active = state.entries.get(state.active);
      an.entryId = active && (active.persisted || active.body || active.title) ? active.id : null;
      if (!an.day) an.day = active ? dayKey(active.created) : shiftDay(0);
      if (!an.from) { an.from = shiftDay(-29); an.to = shiftDay(0); }
      if (scope) Object.assign(an, scope);
      if (an.kind === 'entry' && !an.entryId) an.kind = 'range';
      state.view = 'export';
      ctx.renderAll();
      $('#export-area').scrollTop = 0;
    }
    function close() {
      if (!isOpen()) return;
      state.view = 'editor';
      ctx.renderAll();
      $('#editor').focus();
    }

    // ---------- Çizim ----------
    function render() {
      $('#export-btn').classList.toggle('on', isOpen());
      if (!isOpen()) return;

      const entryOk = !!(an.entryId && state.entries.get(an.entryId));
      document.querySelectorAll('#an-kind button').forEach((b) => {
        const on = b.dataset.kind === an.kind;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', String(on));
        b.disabled = b.dataset.kind === 'entry' && !entryOk;
      });

      $('#an-entry-row').hidden = an.kind !== 'entry';
      if (an.kind === 'entry' && entryOk) {
        const e = state.entries.get(an.entryId);
        const c = catById(e.category);
        $('#an-entry-row').innerHTML = `<span class="dot" style="background:${esc(c.color)}"></span>` +
          `<span>${esc(displayTitle(e))}</span><span class="muted">· ${esc(fmtDay(dayKey(e.created)))}</span>`;
      }
      $('#an-day-row').hidden = an.kind !== 'day';
      $('#an-day').value = an.day || '';
      $('#an-range-row').hidden = an.kind !== 'range';
      $('#an-from').value = an.from || '';
      $('#an-to').value = an.to || '';
      document.querySelectorAll('#an-presets .chip').forEach((b) => b.classList.toggle('on', presetRange(b.dataset.preset).join() === [an.from, an.to].join()));

      $('#an-cat-row').hidden = an.kind === 'entry';
      an.cats = an.cats.filter((id) => state.categories.some((c) => c.id === id));
      $('#an-cats').innerHTML =
        `<button type="button" class="chip${an.cats.length ? '' : ' on'}" data-cat="">Tümü</button>` +
        state.categories.map((c) => `<button type="button" class="chip${an.cats.includes(c.id) ? ' on' : ''}" data-cat="${esc(c.id)}">` +
          `<span class="dot" style="background:${esc(c.color)}"></span>${esc(c.name)}</button>`).join('');

      const promptOn = state.prefs.exportPromptOn !== false;
      $('#an-prompt-on').checked = promptOn;
      $('#an-prompt-box').hidden = !promptOn;
      const prompt = $('#an-prompt');
      if (document.activeElement !== prompt) prompt.value = state.prefs.exportPrompt || defaultPrompt;
      $('#an-prompt-reset').hidden = !state.prefs.exportPrompt;
      const anonOn = !!state.prefs.anonOn;
      $('#an-anon-on').checked = anonOn;
      $('#an-anon-box').hidden = !anonOn;
      const anon = $('#an-anon');
      if (document.activeElement !== anon) anon.value = state.prefs.anonNames || '';

      schedulePreview();
    }

    function presetRange(p) {
      if (p === 'year') return [`${new Date().getFullYear()}-01-01`, shiftDay(0)];
      return [shiftDay(-(Number(p) - 1)), shiftDay(0)];
    }

    // ---------- Dışa aktarma seçenekleri ----------
    function scope() {
      if (an.kind === 'entry') return { kind: 'entry', id: an.entryId };
      const s = { kind: an.kind, categories: an.cats.slice() };
      if (an.kind === 'day') s.date = an.day;
      if (an.kind === 'range') {
        let from = an.from || null, to = an.to || null;
        if (from && to && from > to) [from, to] = [to, from];
        s.from = from; s.to = to;
      }
      return s;
    }
    function exportOpts() {
      const promptOn = state.prefs.exportPromptOn !== false;
      const names = state.prefs.anonOn ? String(state.prefs.anonNames || '').split(/[,;\n]/).map((n) => n.trim()).filter(Boolean) : [];
      return {
        scope: scope(),
        prompt: promptOn ? (state.prefs.exportPrompt || defaultPrompt || true) : false,
        anonymize: names,
      };
    }

    function schedulePreview() {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(updatePreview, 180);
    }
    async function updatePreview() {
      if (!isOpen()) return;
      const seq = ++previewSeq;
      await flushAll();
      let r;
      try { r = await api.exportBuild(exportOpts()); } catch (err) { console.error(err); return; }
      if (seq !== previewSeq) return;
      const sum = $('#an-summary');
      if (!r.count) {
        sum.innerHTML = '<span class="warn">Bu kapsamda yazı yok.</span>';
      } else {
        sum.textContent = `${r.count.toLocaleString('tr-TR')} yazı · ${r.words.toLocaleString('tr-TR')} kelime`;
      }
      $('#an-copy').disabled = $('#an-save').disabled = !r.count;
      const MAX = 6000;
      $('#an-preview').textContent = r.text.length > MAX ? r.text.slice(0, MAX) + '\n\n… (önizleme kısaltıldı)' : r.text;
      $('#an-preview').dataset.count = r.count;
    }

    // ---------- Olaylar ----------
    $('#export-btn').addEventListener('click', () => (isOpen() ? close() : open()));
    $('#an-close').addEventListener('click', close);

    $('#an-kind').addEventListener('click', (ev) => {
      const b = ev.target.closest('button');
      if (!b || b.disabled) return;
      an.kind = b.dataset.kind;
      render();
    });
    $('#an-day').addEventListener('change', () => { an.day = $('#an-day').value || an.day; render(); });
    $('#an-from').addEventListener('change', () => { an.from = $('#an-from').value || null; render(); });
    $('#an-to').addEventListener('change', () => { an.to = $('#an-to').value || null; render(); });
    $('#an-presets').addEventListener('click', (ev) => {
      const b = ev.target.closest('.chip');
      if (!b) return;
      [an.from, an.to] = presetRange(b.dataset.preset);
      render();
    });
    $('#an-cats').addEventListener('click', (ev) => {
      const b = ev.target.closest('.chip');
      if (!b) return;
      const id = b.dataset.cat;
      if (!id) an.cats = [];
      else if (an.cats.includes(id)) an.cats = an.cats.filter((x) => x !== id);
      else an.cats.push(id);
      if (an.cats.length === state.categories.length) an.cats = [];
      render();
    });

    $('#an-prompt-on').addEventListener('change', (ev) => { savePrefs({ exportPromptOn: ev.target.checked }); render(); });
    $('#an-prompt').addEventListener('input', (ev) => {
      const v = ev.target.value;
      savePrefs({ exportPrompt: v.trim() && v.trim() !== defaultPrompt.trim() ? v : null });
      $('#an-prompt-reset').hidden = !state.prefs.exportPrompt;
      schedulePreview();
    });
    $('#an-prompt-reset').addEventListener('click', () => {
      savePrefs({ exportPrompt: null });
      $('#an-prompt').value = defaultPrompt;
      render();
    });
    $('#an-anon-on').addEventListener('change', (ev) => {
      savePrefs({ anonOn: ev.target.checked });
      render();
      if (ev.target.checked) $('#an-anon').focus();
    });
    $('#an-anon').addEventListener('input', (ev) => { savePrefs({ anonNames: ev.target.value }); schedulePreview(); });

    $('#an-copy').addEventListener('click', async () => {
      await flushAll();
      try {
        const r = await api.exportCopy(exportOpts());
        toast(`${r.count} yazı panoya kopyalandı`);
      } catch (err) { console.error(err); toast('Kopyalanamadı'); }
    });
    $('#an-save').addEventListener('click', async () => {
      await flushAll();
      try {
        const r = await api.exportSave(exportOpts());
        if (r.saved) {
          toast(`${r.count} yazı kaydedildi`);
          api.exportReveal(r.file);
        }
      } catch (err) { console.error(err); toast('Kaydedilemedi'); }
    });

    // Kenar çubuğunda sağ tık: bu yazıyı / bu günü dışa aktar
    $('#entry-list').addEventListener('contextmenu', (ev) => {
      const row = ev.target.closest('.entry-row');
      const day = ev.target.closest('.day-row');
      if (!row && !day) return;
      ev.preventDefault();
      const opts = row
        ? [{ label: 'Bu yazıyı dışa aktar', icon: 'share', act: () => { ctx.openEntry(row.dataset.id); open({ kind: 'entry', entryId: row.dataset.id }); } }]
        : [{ label: 'Bu günü dışa aktar', icon: 'share', act: () => open({ kind: 'day', day: day.dataset.day }) }];
      ctx.openPopover(row || day, opts, (o) => o.act());
    });

    document.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || !isOpen()) return;
      if (!$('#popover').hidden || !$('#confirm-backdrop').hidden || !$('#modal-backdrop').hidden || !$('#settings-backdrop').hidden) return;
      ev.preventDefault();
      close();
    });

    api.exportDefaults().then((d) => { defaultPrompt = (d && d.prompt) || ''; render(); }).catch(() => {});

    return { open, close, render, isOpen, _an: an };
  },
};
