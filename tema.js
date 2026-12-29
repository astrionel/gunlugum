// Son kullanılan tema, sayfa çizilmeden uygulanır (kaydı app.js tutar).
(function () {
  let t = null;
  try { t = localStorage.getItem('tema'); } catch { /* */ }
  if (t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches) return;
  document.documentElement.dataset.theme = 'light';
  document.querySelector('meta[name=theme-color]').content = '#f3eee6';
})();
