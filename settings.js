// Ayarlar penceresi: cihazlar arası eşitleme (kurma, yeni cihaz ekleme, durum).
window.Settings = {
  init({ api, $, esc, toast, askConfirm, closePopover, sync }) {
    const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new?name=gunlugum&description=G%C3%BCnl%C3%BC%C4%9F%C3%BCm+e%C5%9Fitleme&expires_in=none&contents=write';
    const ERR = {
      offline: 'İnternet yok. Bağlantı gelince kendiliğinden eşitlenir.',
      auth: 'GitHub anahtarı geçersiz ya da izni eksik. Bağlantıyı kesip yeniden kur.',
      repo: 'Depo bulunamadı. Anahtarı oluştururken doğru depoyu seçtiğinden emin ol.',
      key: 'Kod bu depodaki yazılarla uyuşmuyor.',
      exists: 'Bu depoda zaten yazılar var. Bağlı olan cihazdaki kodu kullan.',
      busy: 'GitHub biraz beklememizi istiyor. Birazdan yeniden denenir.',
      server: 'Eşitlenemedi. Birazdan yeniden denenir.',
    };
    let view = 'main'; // main | code | scan
    let error = null, working = false, repo = '', stream = null, loop = 0;

    const isOpen = () => !$('#settings-backdrop').hidden;
    const script = (src) => new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = () => reject(new Error(src));
      document.head.appendChild(s);
    });
    const loadScanner = async () => { if (!window.jsQR) await script('vendor/jsQR.js'); };

    function statusText() {
      const s = sync.st;
      if (s.status === 'error') return ERR[s.error] || ERR.server;
      if (s.status === 'syncing' && !s.last) return 'Eşitleniyor…';
      return s.last ? `Eşitlendi · ${new Date(s.last).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}` : 'Bekliyor';
    }
    const errHtml = () => (error ? `<p class="set-warn" role="alert">${esc(error)}</p>` : '');

    function qrSvg(text) {
      const q = qrcode(0, 'L');
      q.addData(text);
      q.make();
      return q.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
    }

    function render() {
      const body = $('#settings-body');
      const connected = !!sync.st.config;
      if (view === 'code' && connected) {
        body.innerHTML = `<p class="muted small-text">Öbür cihazda Günlüğüm'ü aç: Ayarlar → <b>Kodu okut</b>.</p>
          <div class="qr">${qrSvg(sync.code())}</div>
          <p class="set-warn">Bu kod yazılarını açar. Ekran görüntüsünü kimseyle paylaşma.</p>
          <div class="an-actions"><button type="button" class="ghost bordered" data-do="back">Geri</button>
          <button type="button" class="ghost bordered" data-do="copy">Kodu metin olarak kopyala</button></div>`;
      } else if (view === 'scan') {
        body.innerHTML = `<p class="muted small-text">Bağlı cihazda Ayarlar → <b>Yeni cihaz ekle</b>'ye bas, çıkan kareyi buraya göster.</p>
          <video id="scan-video" class="scan" playsinline muted autoplay></video>${errHtml()}
          <div class="an-actions"><button type="button" class="ghost bordered" data-do="back">Vazgeç</button>
          <label class="ghost bordered file-btn">Fotoğraftan oku<input id="scan-file" type="file" accept="image/*"></label></div>`;
      } else if (connected) {
        body.innerHTML = `<p class="muted small-text">Yazıların bu cihazda şifrelenir ve bağlı cihazların arasında kendiliğinden eşitlenir.</p>
          <div class="set-item"><div class="set-main"><div class="set-name">Eşitleme açık</div><div id="set-status" class="muted small-text">${esc(statusText())}</div></div>
          <button type="button" class="ghost bordered" data-do="now">Şimdi eşitle</button></div>
          <div class="set-item"><div class="set-main"><div class="set-name">Yeni cihaz ekle</div><div class="muted small-text">Telefonun okutacağı kareyi gösterir</div></div>
          <button type="button" class="ghost bordered" data-do="code">Göster</button></div>
          <div class="set-item"><div class="set-main"><div class="set-name">Bu cihazın bağlantısını kes</div><div class="muted small-text">Yazılar bu cihazda kalır</div></div>
          <button type="button" class="ghost bordered set-danger" data-do="off">Kes</button></div>`;
      } else {
        const dis = working ? ' disabled' : '';
        const setup = api.web ? '' : `<div class="set-section"><div class="set-title">İlk kurulum</div>
          <ol class="steps"><li><a href="${esc(TOKEN_URL)}" target="_blank" rel="noopener">GitHub'da anahtar oluşturma sayfasını aç</a></li>
          <li><b>Only select repositories</b>'yi işaretle, <b>${esc(repo.split('/')[1] || '')}</b> deposunu seç</li>
          <li>İzinlerde <b>Contents: Read and write</b> yazdığına bak, <b>Generate token</b>'a bas</li><li>Çıkan anahtarı kopyalayıp buraya yapıştır</li></ol>
          <form id="setup-form" class="code-form"><input id="setup-token" class="an-input" type="password" autocomplete="off" spellcheck="false" placeholder="github_pat_…" aria-label="GitHub anahtarı"${dis}>
          <button class="primary" type="submit"${dis}>${working ? 'Bağlanıyor…' : 'Kur'}</button></form></div>`;
        body.innerHTML = `<p class="muted small-text">Eşitleme açılınca yazıların telefonunla bilgisayarın arasında kendiliğinden gidip gelir. İnternete yalnızca şifrelenmiş hâlleri çıkar.</p>
          ${errHtml()}${setup}
          <div class="set-section"><div class="set-title">${api.web ? 'Bilgisayara bağlan' : 'Başka bir cihaz zaten bağlıysa'}</div>
          <div class="an-actions"><button type="button" class="${api.web ? 'primary' : 'ghost bordered'}" data-do="scan"${dis}>Kodu okut</button></div>
          <form id="code-form" class="code-form"><input id="code-input" class="an-input" type="password" autocomplete="off" spellcheck="false" placeholder="ya da kodu yapıştır" aria-label="Eşleme kodu"${dis}>
          <button class="ghost bordered" type="submit"${dis}>Bağlan</button></form></div>`;
      }
      Icons.apply(body);
    }

    async function connect(config, fresh) {
      if (working) return;
      stopScan();
      working = true; error = null; view = 'main';
      render();
      try {
        await sync.connect(config, fresh);
        toast('Eşitleme açıldı');
        if (fresh) view = 'code';
      } catch (e) {
        if (!e.code) console.error(e);
        error = ERR[e.code] || ERR.server;
      }
      working = false;
      render();
    }
    function useCode(text) {
      const cfg = Sync.parseCode(text);
      if (!cfg) { error = 'Bu bir Günlüğüm kodu değil ya da eksik.'; render(); return; }
      connect(cfg, false);
    }

    // ---------- Kare kod okuma ----------
    function stopScan() {
      loop++;
      if (stream) stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    function readFrame(source, w, h) {
      const k = Math.min(1, 1000 / Math.max(w, h));
      const c = document.createElement('canvas');
      c.width = Math.round(w * k); c.height = Math.round(h * k);
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(source, 0, 0, c.width, c.height);
      const r = jsQR(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: 'dontInvert' });
      return r && r.data;
    }
    async function startScan() {
      view = 'scan'; error = null;
      render();
      const mine = ++loop;
      try {
        await loadScanner();
        const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 1280 } } });
        if (mine !== loop) { s.getTracks().forEach((t) => t.stop()); return; }
        stream = s;
        const v = $('#scan-video');
        v.srcObject = s;
        await v.play();
        const tick = () => {
          if (mine !== loop) return;
          const text = v.videoWidth ? readFrame(v, v.videoWidth, v.videoHeight) : null;
          if (text && Sync.parseCode(text)) { useCode(text); return; }
          setTimeout(tick, 150);
        };
        tick();
      } catch (e) {
        if (mine !== loop) return;
        console.warn(e);
        error = 'Kamera açılamadı. İzin ver ya da karenin fotoğrafını seç.';
        render();
      }
    }
    async function scanFile(file) {
      if (!file) return;
      try {
        await loadScanner();
        const img = await createImageBitmap(file);
        const text = readFrame(img, img.width, img.height);
        if (text) { stopScan(); view = 'main'; useCode(text); return; }
      } catch (e) { console.warn(e); }
      toast('Fotoğrafta kod bulunamadı');
    }

    async function open() {
      closePopover();
      view = 'main'; error = null;
      $('#settings-backdrop').hidden = false;
      render();
      $('#settings-close').focus();
      if (!api.web && !repo) { repo = (await api.info()).syncRepo || ''; if (isOpen() && view === 'main') render(); }
    }
    function close() { stopScan(); view = 'main'; $('#settings-body').innerHTML = ''; $('#settings-backdrop').hidden = true; }

    $('#settings-btn').addEventListener('click', () => (isOpen() ? close() : open()));
    $('#settings-close').addEventListener('click', close);
    $('#settings-backdrop').addEventListener('mousedown', (ev) => { if (ev.target.id === 'settings-backdrop') close(); });
    $('#settings-body').addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-do]');
      if (!b || b.disabled) return;
      const what = b.dataset.do;
      if (what === 'back') { stopScan(); view = 'main'; error = null; render(); }
      else if (what === 'now') sync.now();
      else if (what === 'code') { view = 'code'; render(); }
      else if (what === 'scan') startScan();
      else if (what === 'copy') {
        try { await navigator.clipboard.writeText(sync.code()); toast('Kod kopyalandı'); } catch { toast('Kopyalanamadı'); }
      } else if (what === 'off') {
        if (!(await askConfirm('Bu cihazın eşitlemesi kapatılsın mı? Yazılar bu cihazda kalır ama öbür cihazlara gitmez.', 'Kes'))) return;
        await sync.disconnect();
        render();
      }
    });
    $('#settings-body').addEventListener('submit', (ev) => {
      ev.preventDefault();
      if (ev.target.id === 'code-form') useCode($('#code-input').value);
      if (ev.target.id === 'setup-form') {
        const token = $('#setup-token').value.trim();
        if (token && repo) connect({ repo, token, key: Sync.newKey() }, true);
      }
    });
    $('#settings-body').addEventListener('change', (ev) => { if (ev.target.id === 'scan-file') scanFile(ev.target.files[0]); });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && isOpen() && $('#confirm-backdrop').hidden) { ev.preventDefault(); close(); }
    });

    return {
      open, close, isOpen,
      statusText,
      onStatus() { const el = $('#set-status'); if (el) el.textContent = statusText(); },
    };
  },
};
