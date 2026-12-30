// Applied before first paint (loaded synchronously from index.html). Mirrors
// src/lib/prefs.ts so a reload never flashes the wrong theme or plays motion a
// user turned off. A file rather than an inline script so the Content Security
// Policy can allow scripts from this site only.
(function () {
  var root = document.documentElement;
  try {
    // Demo mode (src/lib/mode.ts) keeps its preferences under "demo:" keys.
    var demo = /^\/demo\/?$/.test(location.pathname) || /[?&]demo=1/.test(location.search) ||
      (sessionStorage.getItem('ft.demo') === '1' && !/[?&]demo=0/.test(location.search));
    var ls = { getItem: function (k) { return localStorage.getItem((demo ? 'demo:' : '') + k); } };
    var t = ls.getItem('ft.visualTheme');
    if (t !== 'midnight' && t !== 'pearl' && t !== 'emerald') {
      var legacy = ls.getItem('ft.theme');
      t = legacy === 'light' ? 'pearl' : 'midnight';
    }
    var m = ls.getItem('ft.motion');
    if (m !== 'immersive' && m !== 'balanced' && m !== 'minimal') m = 'immersive';
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) m = 'minimal';
    var paused = ls.getItem('ft.ambientPaused') === '1';
    root.setAttribute('data-theme', t);
    root.setAttribute('data-motion', m);
    root.setAttribute('data-ambient', paused || m !== 'immersive' ? 'off' : 'on');
    var colors = { midnight: '#070910', pearl: '#F1F5F9', emerald: '#071510' };
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', colors[t]);
    // The cinematic entrance plays once per browsing session, never on
    // every reload or navigation, and never when motion is minimal.
    if (m !== 'minimal' && !sessionStorage.getItem('ft.introPlayed')) {
      root.setAttribute('data-intro', 'play');
      sessionStorage.setItem('ft.introPlayed', '1');
    }
  } catch (e) {
    root.setAttribute('data-theme', 'midnight');
    root.setAttribute('data-motion', 'balanced');
  }
})();
