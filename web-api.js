// Telefon / tarayıcı sürümü: masaüstünde window.api preload'dan gelir, burada yazılar cihazın
// kendi veritabanında (IndexedDB) durur. Aynı arayüz iki yerde de çalışır.
(function () {
  if (window.api) return;
  // Son tema, veritabanı açılmadan uygulanır; koyu temada açılışta beyaz parlamasın.
  try { if (localStorage.getItem('tema') === 'dark') document.documentElement.dataset.theme = 'dark'; } catch { /* */ }
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const DEFAULT_CATS = [{ id: 'bilinc-akisi', name: 'Bilinç akışı', color: '#c0705a' }];

  const opening = new Promise((resolve, reject) => {
    const r = indexedDB.open('gunlugum', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('yazilar', { keyPath: 'id' }); r.result.createObjectStore('ayar'); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  // İşlem gerçekten tamamlanınca döner.
  async function tx(store, mode, fn) {
    const db = await opening;
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => resolve(req && req.result);
      t.onerror = t.onabort = () => reject(t.error);
    });
  }
  const get = (k) => tx('ayar', 'readonly', (s) => s.get(k));
  const set = (k, v) => tx('ayar', 'readwrite', (s) => s.put(clone(v), k));
  const entries = () => tx('yazilar', 'readonly', (s) => s.getAll());
  const id = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, '0')).join('');

  let prefs = null;
  const build = async (o) => Export.buildExport(await entries(), { ...o, categories: (await get('kategoriler')) || DEFAULT_CATS });

  window.api = {
    web: true,
    getPrefs: async () => (prefs = (await get('tercihler')) || {}),
    setPrefs: async (patch) => { prefs = { ...prefs, ...patch }; await set('tercihler', prefs); return prefs; },
    info: async () => ({ dataDir: '', version: '' }),
    openFolder: async () => null,

    listEntries: entries,
    newEntry: async (category) => ({ id: id(), created: new Date().toISOString(), title: '', category, body: '' }),
    saveEntry: async (e) => {
      await tx('yazilar', 'readwrite', (s) => s.put({ id: e.id, created: e.created, title: e.title, category: e.category, body: e.body }));
      return { id: e.id };
    },
    deleteEntry: async (key) => { await tx('yazilar', 'readwrite', (s) => s.delete(key)); return { ok: true }; },
    getCategories: async () => (await get('kategoriler')) || clone(DEFAULT_CATS),
    saveCategories: async (list) => { await set('kategoriler', list); return list; },

    exportDefaults: async () => ({ prompt: Export.DEFAULT_PROMPT }),
    exportBuild: build,
    exportCopy: async (o) => {
      let r;
      const text = (async () => { r = await build(o); return new Blob([r.text], { type: 'text/plain' }); })();
      // Safari, metin sonradan hazırlansa da dokunma anında başlatılmış kopyalamaya izin verir.
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })]);
      return { count: r.count, words: r.words };
    },
    exportSave: async (o) => {
      const r = await build(o);
      const file = new File([r.text], Export.suggestFileName(o.scope), { type: 'text/plain' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') return { saved: false }; throw e; }
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(file);
        a.download = file.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      }
      return { saved: true, count: r.count, words: r.words };
    },
    exportReveal: async () => null,

    syncLoad: async () => ({ config: (await get('esitleme')) || null, state: (await get('esitleme-durum')) || null }),
    syncSaveConfig: (c) => set('esitleme', c),
    syncSaveState: (s) => set('esitleme-durum', s),

    onFlushRequest: () => {},
    flushDone: () => {},
  };

  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if (document.documentElement.hasAttribute('data-site') && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('sw:', e));
  }
})();
