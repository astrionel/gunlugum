// Cihazlar arası eşitleme (bilgisayar + telefon aynı kodu kullanır).
// Yazılar cihazda AES-256-GCM ile şifrelenir, gizli bir GitHub deposunda durur. Anahtar depoya hiç gitmez;
// cihazdan cihaza kare kodla (eşleme kodu) taşınır.
//
// Güvenlik kuralları:
//  - Silme yalnızca kullanıcı "sil" dediyse yayılır (silme işareti). Kaybolan yazı silinmiş sayılmaz, geri indirilir.
//  - Aynı yazı iki yerde değiştiyse bu cihazdaki yerinde kalır, öbürü ayrı bir yazı olarak eklenir.
//  - Çözülemeyen bir kayıt varsa üstüne yazılmaz; eşitleme durur.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Sync = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const PREFIX = 'G1.';
  const CODE_PREFIX = 'GUNLUGUM1.';
  const CATS = 'kategoriler';
  const CHECK = 'anahtar';
  const DEFAULT_CAT = 'bilinc-akisi';
  const ID_RE = /^[A-Za-z0-9_-]{4,40}$/;
  const pathOf = (id) => `y/${id}.txt`;

  // ---------- Kodlama ----------
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  function toB64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(s);
  }
  const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const toUrl = (s) => s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const fromUrl = (s) => s.replace(/-/g, '+').replace(/_/g, '/');

  class SyncError extends Error {
    constructor(code, message) { super(message || code); this.code = code; }
  }

  // ---------- Şifreleme ----------
  const newKey = () => toB64(crypto.getRandomValues(new Uint8Array(32)));
  const importKey = (b64) => crypto.subtle.importKey('raw', fromB64(b64), 'AES-GCM', false, ['encrypt', 'decrypt']);
  // Dosya yolu da doğrulanır: bir kayıt başka bir kaydın yerine konamaz.
  async function seal(key, path, obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(path) }, key, enc.encode(JSON.stringify(obj))));
    const all = new Uint8Array(12 + ct.length);
    all.set(iv); all.set(ct, 12);
    return PREFIX + toB64(all);
  }
  async function unseal(key, path, text) {
    try {
      const t = String(text).trim();
      if (!t.startsWith(PREFIX)) throw new Error('biçim');
      const all = fromB64(t.slice(PREFIX.length));
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12), additionalData: enc.encode(path) }, key, all.subarray(12));
      return JSON.parse(dec.decode(pt));
    } catch { throw new SyncError('key', 'Kayıt çözülemedi'); }
  }

  // ---------- Eşleme kodu ----------
  const makeCode = (cfg) => CODE_PREFIX + toUrl(toB64(enc.encode(JSON.stringify([cfg.repo, cfg.token, cfg.key]))));
  function parseCode(text) {
    try {
      const t = String(text).replace(/\s+/g, '');
      if (!t.startsWith(CODE_PREFIX)) return null;
      const [repo, token, key] = JSON.parse(dec.decode(fromB64(fromUrl(t.slice(CODE_PREFIX.length)))));
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token || fromB64(key).length !== 32) return null;
      return { repo, token, key };
    } catch { return null; }
  }

  // ---------- Karşılaştırma ----------
  const line = (s, n) => String(s || '').replace(/[\r\n]+/g, ' ').slice(0, n).trim();
  function normalize(e) {
    const t = Date.parse(e.created);
    return {
      id: e.id,
      created: new Date(isNaN(t) ? 0 : t).toISOString(),
      title: line(e.title, 200),
      category: line(e.category, 40),
      body: String(e.body || '').replace(/\r\n?/g, '\n'),
    };
  }
  function hash(str) { // cyrb53
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36) + '.' + str.length.toString(36);
  }
  const hashEntry = (e) => { const n = normalize(e); return hash(JSON.stringify([n.created, n.title, n.category, n.body])); };
  const cleanCats = (l) => l.map((c) => ({ id: c.id, name: c.name, color: c.color }));
  const hashCats = (l) => hash(JSON.stringify(l.map((c) => [c.id, c.name, c.color])));

  // ---------- GitHub deposu ----------
  function gitHubStore({ repo, token, fetch: f }) {
    const doFetch = f || ((...a) => fetch(...a));
    async function call(path, opts = {}) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 30000);
      let r, text;
      try {
        r = await doFetch(`https://api.github.com/repos/${repo}${path}`, {
          method: opts.method || 'GET',
          cache: 'no-store',
          signal: ctl.signal,
          headers: { Authorization: `Bearer ${token}`, Accept: opts.accept || 'application/vnd.github+json' },
          body: opts.body ? JSON.stringify(opts.body) : undefined,
        });
        text = await r.text();
      } catch { throw new SyncError('offline', 'İnternet yok'); } finally { clearTimeout(timer); }
      if (r.ok || (opts.allow || []).includes(r.status)) return { status: r.status, text };
      if (r.status === 401) throw new SyncError('auth', 'Erişim anahtarı geçersiz');
      if (r.status === 429 || (r.status === 403 && /rate limit/i.test(text))) throw new SyncError('busy', 'Sınır aşıldı');
      if (r.status === 403) throw new SyncError('auth', 'İzin yok');
      if (r.status === 404) throw new SyncError('repo', 'Depo bulunamadı');
      throw new SyncError('server', `Sunucu hatası ${r.status}`);
    }
    return {
      // yol → sürüm (sha)
      async list() {
        const r = await call('/git/trees/main?recursive=1', { allow: [409] });
        const map = new Map();
        if (r.status === 409) return map; // boş depo
        const j = JSON.parse(r.text);
        if (j.truncated) throw new SyncError('server', 'Liste eksik geldi');
        for (const t of j.tree) if (t.type === 'blob') map.set(t.path, t.sha);
        return map;
      },
      async get(sha) { return (await call(`/git/blobs/${sha}`, { accept: 'application/vnd.github.raw+json' })).text; },
      // Dosya bu arada değiştiyse null döner (sonraki turda yeniden bakılır).
      async put(path, text, sha) {
        const r = await call(`/contents/${path}`, {
          method: 'PUT', allow: [409, 422],
          body: { message: 'eşitleme', content: btoa(text), ...(sha ? { sha } : {}) },
        });
        return r.status === 409 || r.status === 422 ? null : JSON.parse(r.text).content.sha;
      },
    };
  }

  // Yeni kurulum: depoda henüz anahtar yoksa oluşturur.
  async function createSpace(store, keyB64) {
    const files = await store.list();
    if (files.has(CHECK) || [...files.keys()].some((p) => p.startsWith('y/'))) throw new SyncError('exists', 'Depoda zaten yazılar var');
    const sha = await store.put(CHECK, await seal(await importKey(keyB64), CHECK, { ok: 1 }));
    if (!sha) throw new SyncError('server', 'Yazılamadı');
  }
  async function checkSpace(store, keyB64) {
    const files = await store.list();
    if (!files.has(CHECK)) throw new SyncError('key', 'Anahtar kaydı yok');
    await unseal(await importKey(keyB64), CHECK, await store.get(files.get(CHECK)));
  }

  /**
   * hooks:
   *   flush()                     bekleyen kayıtları yazar
   *   entries()                   [{id, created, title, category, body}] (yalnızca kaydedilmişler)
   *   apply(entry, beklenenHash)  gelen yazıyı uygular; yazı bu arada değiştiyse false döner (beklenenHash null: yazı yoktu)
   *   remove(id, beklenenHash)    gelen silmeyi uygular; aynı kural
   *   addCopy(entry)              yeni kimlikle ekler
   *   categories() / setCategories(liste, beklenenHash)   / categoriesBusy()
   *   saveState(state)
   * state: { base: {yol: {sha, hash, old: []}}, tombs: {id: 1} }
   */
  class Engine {
    constructor({ store, key, state, hooks }) {
      this.store = store;
      this.keyB64 = key;
      this.state = { base: {}, tombs: {}, ...(state || {}) };
      this.hooks = hooks;
      this.running = null;
    }

    noteDelete(id) {
      this.state.tombs[id] = 1;
      return this.hooks.saveState(this.state);
    }

    // Aynı anda tek tur çalışır.
    run() {
      if (!this.running) this.running = this._run().finally(() => { this.running = null; });
      return this.running;
    }

    setBase(path, sha, h) {
      const b = this.state.base[path];
      const old = b ? [b.sha, ...b.old.filter((x) => x !== b.sha)].filter((x) => x !== sha).slice(0, 12) : [];
      this.state.base[path] = { sha, hash: h, old };
    }

    // Depodaki sürüm; sunucu gecikmeli (eski) liste verirse bildiğimiz sürüm geçerlidir.
    remoteOf(files, path) {
      const sha = files.get(path);
      const b = this.state.base[path];
      if (b && (!sha || b.old.includes(sha))) return { sha: b.sha, changed: false };
      return { sha, changed: !!sha && (!b || b.sha !== sha) };
    }

    async read(path, sha) { return unseal(this.key, path, await this.store.get(sha)); }
    async push(path, obj, h, sha) {
      const next = await this.store.put(path, await seal(this.key, path, obj), sha);
      if (!next) { this.again = true; return false; }
      this.setBase(path, next, h);
      return true;
    }

    async _run() {
      this.key = this.key || await importKey(this.keyB64);
      this.again = false;
      const stats = { pulled: 0, pushed: 0, copies: 0, removed: 0 };
      await this.hooks.flush();
      const files = await this.store.list();
      if (!files.has(CHECK) && !this.state.base[CHECK]) throw new SyncError('key', 'Anahtar kaydı yok');
      if (!this.state.base[CHECK]) {
        await this.read(CHECK, files.get(CHECK)); // yanlış anahtarla hiçbir şey yazma
        this.setBase(CHECK, files.get(CHECK), '1');
      }
      try {
        await this.syncCategories(files);
        const local = new Map(this.hooks.entries().map((e) => [e.id, normalize(e)]));
        const ids = new Set([...local.keys(), ...Object.keys(this.state.tombs)]);
        for (const p of [...files.keys(), ...Object.keys(this.state.base)]) {
          const m = p.match(/^y\/(.+)\.txt$/);
          if (m && ID_RE.test(m[1])) ids.add(m[1]);
        }
        for (const id of ids) await this.syncEntry(id, local.get(id), files, stats);
      } finally {
        await this.hooks.saveState(this.state);
      }
      stats.again = this.again;
      return stats;
    }

    async syncEntry(id, L, files, stats) {
      const path = pathOf(id);
      const b = this.state.base[path];
      const { sha, changed } = this.remoteOf(files, path);
      const lh = L ? hashEntry(L) : null;
      const payload = (e) => ({ created: e.created, title: e.title, category: e.category, body: e.body });
      const toEntry = (r) => normalize({ id, ...r });

      if (L) delete this.state.tombs[id];
      if (this.state.tombs[id]) {
        if (!sha) { delete this.state.tombs[id]; return; }
        if (changed) {
          const r = await this.read(path, sha);
          if (r.deleted) this.setBase(path, sha, '-');
          else if (!(await this.hooks.apply(toEntry(r), null))) { this.again = true; return; } // öbür cihazda değişmiş: silme geçersiz
          else { this.setBase(path, sha, hashEntry(toEntry(r))); stats.pulled++; }
          delete this.state.tombs[id];
        } else if (b.hash === '-' || await this.push(path, { deleted: true }, '-', sha)) {
          delete this.state.tombs[id];
          stats.pushed++;
        }
        return;
      }

      if (!L) {
        if (!sha || (!changed && b.hash === '-')) return;
        const r = await this.read(path, sha);
        if (r.deleted) { this.setBase(path, sha, '-'); return; }
        const e = toEntry(r);
        if (await this.hooks.apply(e, null)) { this.setBase(path, sha, hashEntry(e)); stats.pulled++; } else this.again = true;
        return;
      }

      const localChanged = !b || b.hash !== lh;
      if (!changed) {
        if (localChanged && await this.push(path, payload(L), lh, sha)) stats.pushed++;
        return;
      }

      const r = await this.read(path, sha);
      if (r.deleted) {
        if (localChanged) { if (await this.push(path, payload(L), lh, sha)) stats.pushed++; return; }
        if (await this.hooks.remove(id, lh)) { this.setBase(path, sha, '-'); stats.removed++; } else this.again = true;
        return;
      }
      const e = toEntry(r);
      const rh = hashEntry(e);
      if (rh === lh) { this.setBase(path, sha, rh); return; }
      if (!localChanged) {
        if (await this.hooks.apply(e, lh)) { this.setBase(path, sha, rh); stats.pulled++; } else this.again = true;
        return;
      }
      // İki yerde de değişmiş: gelen hâl ayrı yazı olur, buradaki yerinde kalır ve gönderilir.
      await this.hooks.addCopy({ created: e.created, category: e.category, body: e.body, title: `${e.title || 'Yazı'} (öbür cihazdaki hâli)` });
      this.setBase(path, sha, rh);
      await this.hooks.saveState(this.state);
      stats.copies++;
      this.again = true; // kopya da gönderilsin
      if (await this.push(path, payload(L), lh, sha)) stats.pushed++;
    }

    async syncCategories(files) {
      if (this.hooks.categoriesBusy()) return;
      const b = this.state.base[CATS];
      const { sha, changed } = this.remoteOf(files, CATS);
      const L = cleanCats(this.hooks.categories());
      const lh = hashCats(L);
      if (!changed) {
        if (!b || b.hash !== lh) await this.push(CATS, { list: L }, lh, sha);
        return;
      }
      const R = cleanCats((await this.read(CATS, sha)).list);
      const rh = hashCats(R);
      let merged = R;
      if (rh !== lh && (!b || b.hash !== lh)) {
        // İkisi de değişmiş (ya da ilk bağlanma): birleştir, hiçbir kategori kaybolmasın.
        const used = new Set(this.hooks.entries().map((e) => e.category));
        const keep = b ? L : L.filter((c) => c.id !== DEFAULT_CAT || used.has(c.id));
        const mine = new Map(keep.map((c) => [c.id, c]));
        merged = R.map((c) => (b && mine.get(c.id)) || c);
        for (const c of keep) if (!R.some((x) => x.id === c.id)) merged.push(c);
      }
      const mh = hashCats(merged);
      if (mh !== lh && !(await this.hooks.setCategories(merged, lh))) { this.again = true; return; }
      this.setBase(CATS, sha, rh);
      if (mh !== rh) await this.push(CATS, { list: merged }, mh, sha);
    }
  }

  return { Engine, SyncError, gitHubStore, createSpace, checkSpace, newKey, makeCode, parseCode, hashEntry, hashCats, normalize, seal, unseal, importKey };
});
