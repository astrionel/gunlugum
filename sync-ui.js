// Eşitlemenin ne zaman çalışacağı ve durumu. Asıl iş ../sync.js'te.
window.SyncUi = {
  init({ api, hooks, onStatus }) {
    const EVERY = 30000;      // açıkken düzenli bakış
    const AFTER_SAVE = 4000;  // yazmaya ara verince gönder
    const st = { config: null, state: null, engine: null, status: 'off', last: null, error: null };
    let timer = null, dueAt = 0, retries = 0, chain = Promise.resolve();

    const set = (status, error) => { st.status = status; st.error = error || null; onStatus(st); };
    const saveState = (s) => { st.state = s; chain = chain.catch(() => {}).then(() => api.syncSaveState(s)); return chain; };

    function start() {
      st.engine = new Sync.Engine({ store: Sync.gitHubStore(st.config), key: st.config.key, state: st.state, hooks: { ...hooks, saveState } });
    }
    function schedule(ms) {
      if (!st.engine) return;
      const at = Date.now() + ms;
      if (timer && dueAt <= at) return;
      clearTimeout(timer);
      dueAt = at;
      timer = setTimeout(() => { timer = null; now(); }, ms);
    }
    async function now() {
      const engine = st.engine;
      if (!engine) return;
      clearTimeout(timer); timer = null;
      set('syncing');
      let next = EVERY;
      try {
        const r = await engine.run();
        if (engine !== st.engine) return;
        if (r.again && retries < 5) { retries++; next = 2000; } else retries = 0;
        st.last = Date.now();
        set('ok');
      } catch (e) {
        if (engine !== st.engine) return;
        if (!e.code) console.error(e);
        set('error', e.code || 'server');
        if (e.code === 'busy') next = 5 * 60000;
      }
      if (document.visibilityState === 'visible' || !api.web) schedule(next);
    }

    async function connect(config, fresh) {
      const store = Sync.gitHubStore(config);
      if (fresh) await Sync.createSpace(store, config.key);
      else await Sync.checkSpace(store, config.key);
      await api.syncSaveConfig(config);
      st.config = config;
      st.state = null;
      await saveState({});
      start();
      retries = 0;
      return now();
    }
    async function disconnect() {
      const running = st.engine && st.engine.running;
      clearTimeout(timer); timer = null;
      st.engine = null;
      if (running) await running.catch(() => {});
      await api.syncSaveConfig(null);
      await saveState(null);
      st.config = null; st.state = null; st.last = null;
      set('off');
    }

    window.addEventListener('online', () => schedule(0));
    window.addEventListener('focus', () => schedule(0));
    document.addEventListener('visibilitychange', () => now());

    return {
      st, now, connect, disconnect,
      touch: () => schedule(AFTER_SAVE),
      noteDelete: (id) => (st.engine ? st.engine.noteDelete(id) : null),
      code: () => (st.config ? Sync.makeCode(st.config) : ''),
      async load() {
        const { config, state } = await api.syncLoad();
        if (!config) return;
        st.config = config; st.state = state;
        start();
        now();
      },
    };
  },
};
