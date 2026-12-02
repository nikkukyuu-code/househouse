/* nk-pc: PC（マウス＋キーボード・タッチなし）の判定と、キーボード操作ガイド（17言語）。
 * スマホ・タブレット・タッチ対応ノートPCでは何もしない（html.nk-pc が付かない）。
 * 記録(localStorage)には触れない。テスト用: ?pc=1 / ?pc=0 で強制。 */
(function () {
  'use strict';
  if (window.NKPC) return;
  var d = document.documentElement, pc = false;
  try {
    var q = /[?&]pc=([01])\b/.exec(location.search);
    var ua = navigator.userAgent || '', mm = function (s) { return !!(window.matchMedia && window.matchMedia(s).matches); };
    var touchUA = /iPhone|iPod|iPad|Android|Mobile|Windows Phone|Silk|Kindle|Tablet|PlayBook/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    pc = q ? q[1] === '1' : (!touchUA && mm('(hover: hover) and (pointer: fine)') && !mm('(any-pointer: coarse)') && !((navigator.maxTouchPoints | 0) > 0) && !('ontouchstart' in window));
  } catch (e) { pc = false; }
  if (pc) d.classList.add('nk-pc');

  var S = {
    ja: { title: 'キーボード操作', move: '移動', item: 'アイテムを使う', item1: '1番目のアイテムを使う', spot: 'ねらう場所', bait: 'エサ', quit: 'やめる', act: 'しらべる・つかう', tool: 'もちかえ', menu: 'メニュー', empty: '空', space: 'スペース', tutMove: 'キーボードの ↑↓←→ / WASD で自機を移動', tutItem: '1・2・3キーでアイテムを使う（スペースは1番目）。敵を倒すとドロップします' },
    en: { title: 'Keyboard controls', move: 'Move', item: 'Use item', item1: 'Use 1st item', spot: 'Spot', bait: 'Bait', quit: 'Quit', act: 'Inspect / Use', tool: 'Switch tool', menu: 'Menu', empty: 'Empty', space: 'Space', tutMove: 'Move your ship with ↑↓←→ / WASD', tutItem: 'Press 1, 2, 3 to use items (Space = 1st). Defeat enemies to get them' },
    'zh-Hans': { title: '键盘操作', move: '移动', item: '使用道具', item1: '使用第1个道具', spot: '钓点', bait: '鱼饵', quit: '退出', act: '调查／使用', tool: '切换工具', menu: '菜单', empty: '空', space: '空格', tutMove: '用 ↑↓←→ / WASD 移动自机', tutItem: '按 1・2・3 键使用道具（空格＝第1个）。击败敌人会掉落道具' },
    'zh-Hant': { title: '鍵盤操作', move: '移動', item: '使用道具', item1: '使用第1個道具', spot: '釣點', bait: '魚餌', quit: '退出', act: '調查／使用', tool: '切換工具', menu: '選單', empty: '空', space: '空白鍵', tutMove: '用 ↑↓←→ / WASD 移動自機', tutItem: '按 1・2・3 鍵使用道具（空白鍵＝第1個）。擊敗敵人會掉落道具' },
    ko: { title: '키보드 조작', move: '이동', item: '아이템 사용', item1: '첫 번째 아이템 사용', spot: '노리는 장소', bait: '미끼', quit: '그만두기', act: '조사 / 사용', tool: '도구 바꾸기', menu: '메뉴', empty: '비어 있음', space: '스페이스', tutMove: '↑↓←→ / WASD로 자기 기체를 이동', tutItem: '1·2·3 키로 아이템 사용(스페이스는 첫 번째). 적을 쓰러뜨리면 떨어집니다' },
    es: { title: 'Controles de teclado', move: 'Mover', item: 'Usar objeto', item1: 'Usar el 1.er objeto', spot: 'Lugar', bait: 'Cebo', quit: 'Salir', act: 'Examinar / Usar', tool: 'Cambiar herramienta', menu: 'Menú', empty: 'Vacío', space: 'Espacio', tutMove: 'Mueve tu nave con ↑↓←→ / WASD', tutItem: 'Pulsa 1, 2, 3 para usar objetos (Espacio = 1.º). Los enemigos derrotados los sueltan' },
    pt: { title: 'Controles do teclado', move: 'Mover', item: 'Usar item', item1: 'Usar o 1º item', spot: 'Local', bait: 'Isca', quit: 'Sair', act: 'Examinar / Usar', tool: 'Trocar ferramenta', menu: 'Menu', empty: 'Vazio', space: 'Espaço', tutMove: 'Mova sua nave com ↑↓←→ / WASD', tutItem: 'Aperte 1, 2, 3 para usar itens (Espaço = 1º). Inimigos derrotados os deixam cair' },
    fr: { title: 'Commandes clavier', move: 'Se déplacer', item: 'Utiliser un objet', item1: 'Utiliser le 1er objet', spot: 'Endroit', bait: 'Appât', quit: 'Quitter', act: 'Examiner / Utiliser', tool: "Changer d'outil", menu: 'Menu', empty: 'Vide', space: 'Espace', tutMove: 'Déplacez votre vaisseau avec ↑↓←→ / WASD', tutItem: 'Touches 1, 2, 3 pour utiliser les objets (Espace = 1er). Les ennemis vaincus en lâchent' },
    de: { title: 'Tastatursteuerung', move: 'Bewegen', item: 'Item benutzen', item1: '1. Item benutzen', spot: 'Platz', bait: 'Köder', quit: 'Beenden', act: 'Untersuchen / Benutzen', tool: 'Werkzeug wechseln', menu: 'Menü', empty: 'Leer', space: 'Leertaste', tutMove: 'Bewege dein Schiff mit ↑↓←→ / WASD', tutItem: 'Mit 1, 2, 3 Items benutzen (Leertaste = 1.). Besiegte Gegner lassen sie fallen' },
    it: { title: 'Comandi da tastiera', move: 'Muoviti', item: 'Usa oggetto', item1: 'Usa il 1° oggetto', spot: 'Punto', bait: 'Esca', quit: 'Esci', act: 'Esamina / Usa', tool: 'Cambia attrezzo', menu: 'Menu', empty: 'Vuoto', space: 'Spazio', tutMove: 'Muovi la tua nave con ↑↓←→ / WASD', tutItem: 'Premi 1, 2, 3 per usare gli oggetti (Spazio = 1°). I nemici sconfitti li lasciano cadere' },
    ru: { title: 'Управление с клавиатуры', move: 'Движение', item: 'Использовать предмет', item1: 'Использовать 1-й предмет', spot: 'Место', bait: 'Наживка', quit: 'Выйти', act: 'Осмотреть / Использовать', tool: 'Сменить инструмент', menu: 'Меню', empty: 'Пусто', space: 'Пробел', tutMove: 'Двигайте корабль клавишами ↑↓←→ / WASD', tutItem: 'Клавиши 1, 2, 3 — использовать предметы (Пробел = 1-й). Их оставляют побеждённые враги' },
    id: { title: 'Kontrol keyboard', move: 'Bergerak', item: 'Pakai item', item1: 'Pakai item ke-1', spot: 'Tempat', bait: 'Umpan', quit: 'Keluar', act: 'Periksa / Pakai', tool: 'Ganti alat', menu: 'Menu', empty: 'Kosong', space: 'Spasi', tutMove: 'Gerakkan pesawatmu dengan ↑↓←→ / WASD', tutItem: 'Tekan 1, 2, 3 untuk memakai item (Spasi = ke-1). Musuh yang kalah menjatuhkannya' },
    th: { title: 'การควบคุมด้วยคีย์บอร์ด', move: 'เคลื่อนที่', item: 'ใช้ไอเทม', item1: 'ใช้ไอเทมช่องที่ 1', spot: 'จุดที่เล็ง', bait: 'เหยื่อ', quit: 'เลิก', act: 'ตรวจดู / ใช้', tool: 'เปลี่ยนเครื่องมือ', menu: 'เมนู', empty: 'ว่าง', space: 'Space', tutMove: 'บังคับยานด้วย ↑↓←→ / WASD', tutItem: 'กด 1, 2, 3 เพื่อใช้ไอเทม (Space = ช่องที่ 1) ศัตรูที่ถูกกำจัดจะทิ้งไอเทมไว้' },
    vi: { title: 'Điều khiển bằng bàn phím', move: 'Di chuyển', item: 'Dùng vật phẩm', item1: 'Dùng vật phẩm thứ 1', spot: 'Chỗ nhắm', bait: 'Mồi', quit: 'Thoát', act: 'Xem / Dùng', tool: 'Đổi dụng cụ', menu: 'Menu', empty: 'Trống', space: 'Space', tutMove: 'Di chuyển phi thuyền bằng ↑↓←→ / WASD', tutItem: 'Nhấn 1, 2, 3 để dùng vật phẩm (Space = thứ 1). Kẻ địch bị hạ sẽ rơi vật phẩm' },
    tr: { title: 'Klavye kontrolleri', move: 'Hareket', item: 'Eşya kullan', item1: '1. eşyayı kullan', spot: 'Yer', bait: 'Yem', quit: 'Çık', act: 'İncele / Kullan', tool: 'Alet değiştir', menu: 'Menü', empty: 'Boş', space: 'Boşluk', tutMove: 'Geminizi ↑↓←→ / WASD ile hareket ettirin', tutItem: 'Eşya kullanmak için 1, 2, 3 (Boşluk = 1.). Yenilen düşmanlar eşya düşürür' },
    ar: { title: 'التحكم بلوحة المفاتيح', move: 'تحرّك', item: 'استخدم عنصرًا', item1: 'استخدم العنصر الأول', spot: 'المكان', bait: 'الطُّعم', quit: 'إنهاء', act: 'افحص / استخدم', tool: 'بدّل الأداة', menu: 'القائمة', empty: 'فارغ', space: 'المسافة', tutMove: 'حرّك سفينتك بـ ↑↓←→ / WASD', tutItem: 'اضغط 1 أو 2 أو 3 لاستخدام العناصر (المسافة = الأول). يُسقطها الأعداء المهزومون' },
    hi: { title: 'कीबोर्ड नियंत्रण', move: 'चलें', item: 'आइटम इस्तेमाल करें', item1: 'पहला आइटम इस्तेमाल करें', spot: 'जगह', bait: 'चारा', quit: 'छोड़ें', act: 'देखें / इस्तेमाल करें', tool: 'औज़ार बदलें', menu: 'मेनू', empty: 'खाली', space: 'स्पेस', tutMove: '↑↓←→ / WASD से अपना यान चलाएँ', tutItem: 'आइटम इस्तेमाल करने के लिए 1, 2, 3 दबाएँ (स्पेस = पहला)। हारे हुए दुश्मन इन्हें गिराते हैं' }
  };
  function lang() {
    var l = (window.NKI18N && window.NKI18N.lang) || d.getAttribute('data-nk-lang') || d.getAttribute('lang') || 'ja';
    if (S[l]) return l;
    l = String(l).toLowerCase();
    if (l.indexOf('zh') === 0) return /hant|tw|hk|mo/.test(l) ? 'zh-Hant' : 'zh-Hans';
    l = l.split('-')[0];
    return S[l] ? l : 'en';
  }
  /** Merge the guide strings into NKI18N (ja text → current language) so games can pass the Japanese text through their usual T(). */
  function reg() {
    var N = window.NKI18N, l = lang();
    if (!pc || !N || !N.dicts || l === 'ja') return;
    var D = N.dicts[l] || (N.dicts[l] = {}), E = N.dicts.en || (N.dicts.en = {}), L = S[l] || S.en;
    for (var k in S.ja) { var j = S.ja[k]; if (D[j] == null) D[j] = L[k]; if (E[j] == null) E[j] = S.en[k]; }
  }
  function ja(k) { reg(); return S.ja[k]; }
  function t(k) { var L = S[lang()] || S.en; return L[k] != null ? L[k] : (S.en[k] != null ? S.en[k] : k); }
  var KEYSET = { arrows: ['↑', '↓', '←', '→'], wasd: ['W', 'A', 'S', 'D'] };

  var CSS = '.nkpc-guide{box-sizing:border-box;display:flex;flex-direction:column;justify-content:flex-start;gap:.28em;width:100%;height:100%;min-height:0;overflow:hidden;padding:.35em .7em;color:#f4f0ff;font-weight:700;line-height:1.35;font-size:var(--nkpc-fs,15px);text-align:start}' +
    '.nkpc-guide>:first-child{margin-top:auto}.nkpc-guide>:last-child{margin-bottom:auto}' +
    '.nkpc-h,.nkpc-rows,.nkpc-row{flex-shrink:0}' +
    '.nkpc-h{font-size:.78em;opacity:.78;letter-spacing:.04em;white-space:nowrap;overflow:hidden;text-overflow:clip}' +
    '.nkpc-rows{display:flex;flex-direction:column;gap:.28em;min-width:0}' +
    '.nkpc-row{display:flex;align-items:center;gap:.55em;min-width:0}' +
    '.nkpc-keys{flex:0 0 auto;display:inline-flex;align-items:center;gap:.18em;white-space:nowrap;direction:ltr}' +
    '.nkpc-keys .nkpc-or{opacity:.7;margin:0 .1em;font-weight:600}' +
    '.nkpc-guide kbd{display:inline-block;min-width:1.55em;padding:.08em .38em;border-radius:.35em;border:1px solid rgba(255,255,255,.55);border-bottom-width:2px;background:rgba(255,255,255,.12);color:#fff;font:inherit;font-size:.86em;text-align:center;line-height:1.25}' +
    '.nkpc-act{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}';
  function injectCss() {
    if (document.getElementById('nkpc-css')) return;
    var s = document.createElement('style'); s.id = 'nkpc-css'; s.textContent = CSS;
    (document.head || d).appendChild(s);
  }
  function kbdGroup(keys) {
    // keys: array of strings or '/' separators
    var span = document.createElement('span'); span.className = 'nkpc-keys';
    keys.forEach(function (k) {
      if (k === '/') { var o = document.createElement('span'); o.className = 'nkpc-or'; o.textContent = '/'; span.appendChild(o); return; }
      var b = document.createElement('kbd'); b.textContent = k === 'Space' ? t('space') : k; span.appendChild(b);
    });
    return span;
  }
  /** Fit: shrink font until the guide fits its box (no cut-off). */
  function fit(g) {
    if (!g || !g.isConnected || !g.offsetParent) return;
    var box = g, fs = parseFloat(g.getAttribute('data-fs-max') || '16'), min = parseFloat(g.getAttribute('data-fs-min') || '8');
    g.style.setProperty('--nkpc-fs', fs + 'px');
    var guard = 0;
    while (fs > min && (box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1) && guard++ < 40) {
      fs -= 0.5; g.style.setProperty('--nkpc-fs', fs + 'px');
    }
  }
  /**
   * guide(host, rows, opts): build a key guide inside host.
   * rows: [{ keys: [...], act: 'move' | function () { return text } }]
   * opts.watch: elements whose changes refresh dynamic rows; opts.fsMax/fsMin.
   */
  function guide(host, rows, opts) {
    opts = opts || {};
    injectCss();
    var g = document.createElement('div');
    g.className = 'nkpc-guide'; g.setAttribute('data-nk-noi18n', ''); g.setAttribute('aria-label', t('title'));
    g.setAttribute('dir', lang() === 'ar' ? 'rtl' : 'ltr');
    g.setAttribute('data-fs-max', String(opts.fsMax || 16)); g.setAttribute('data-fs-min', String(opts.fsMin || 8));
    if (opts.title !== false) { var h = document.createElement('div'); h.className = 'nkpc-h'; h.textContent = '⌨ ' + t('title'); g.appendChild(h); }
    var wrap = document.createElement('div'); wrap.className = 'nkpc-rows'; g.appendChild(wrap);
    var acts = [];
    rows.forEach(function (r) {
      var row = document.createElement('div'); row.className = 'nkpc-row';
      if (r.cls) row.className += ' ' + r.cls;
      row.appendChild(kbdGroup(r.keys));
      var a = document.createElement('span'); a.className = 'nkpc-act'; row.appendChild(a);
      wrap.appendChild(row); acts.push({ el: a, row: row, act: r.act, show: r.show });
    });
    function refresh() {
      acts.forEach(function (x) {
        var v = typeof x.act === 'function' ? x.act() : t(x.act);
        v = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
        if (x.el.textContent !== v) x.el.textContent = v;
        var vis = x.show ? !!x.show() : true;
        if (x.row.hidden === vis) x.row.hidden = !vis;
      });
      fit(g);
    }
    host.appendChild(g);
    refresh();
    var pend = 0;
    function soon() { if (pend) return; pend = requestAnimationFrame(function () { pend = 0; refresh(); }); }
    if (opts.watch && window.MutationObserver) {
      var mo = new MutationObserver(soon);
      opts.watch.forEach(function (el) { if (el) mo.observe(el, { subtree: true, childList: true, characterData: true, attributes: true }); });
    }
    window.addEventListener('resize', soon);
    try { new ResizeObserver(soon).observe(host); } catch (e) {}
    setTimeout(refresh, 300); setTimeout(refresh, 1200);
    g.nkRefresh = refresh;
    return g;
  }

  /* ---- per-game setup (<script src="nk-pc.js" data-game="...">) ---- */
  var GAME = '';
  try { GAME = (document.currentScript && document.currentScript.getAttribute('data-game')) || ''; } catch (e) {}
  function $(sel) { return document.querySelector(sel); }
  function txt(sel) { var e = $(sel); return e ? (e.textContent || '').replace(/\s+/g, ' ').trim() : ''; }
  function visible(sel) { var e = $(sel); return !!(e && !e.hidden && e.offsetParent !== null); }
  var WIDE = 'max-width:min(100vw,max(480px,62.5vh))!important;width:100%!important';
  var GAMES = {
    // トリックハウスバトル: D-pad under the house → key guide
    househouse: {
      css: 'html.nk-pc #match-controls>.match-hint,html.nk-pc #match-controls>.dpad{display:none!important}' +
        'html.nk-pc #match-controls{min-height:0!important;height:clamp(34px,6.5vh,58px);padding:3px 10px max(3px,env(safe-area-inset-bottom,0px))!important;justify-content:center!important}' +
        'html.nk-pc #match-controls .nkpc-guide{flex-direction:row;align-items:center;justify-content:center;gap:1em}' +
        'html.nk-pc #app:has(#screen-match.active){width:min(100vw,max(480px,62.5vh))!important}',
      build: function () {
        var host = $('#match-controls'); if (!host) return;
        guide(host, [{ keys: ['↑', '↓', '←', '→', '/', 'W', 'A', 'S', 'D'], act: 'move' }], { fsMax: 17, fsMin: 8 });
      }
    },
    // 猫ハウスつり: aim text + bait chips + cast button + hint → key guide (shows the current spot / bait / button state)
    nekotsuri: {
      css: 'html.nk-pc #scr-play .controls>*:not(.nkpc-guide){display:none!important}' +
        'html.nk-pc #scr-play .controls{height:clamp(84px,15vh,132px);padding:4px 10px max(6px,env(safe-area-inset-bottom))!important;gap:0!important}' +
        'html.nk-pc #app:has(#scr-play.active){' + WIDE + '}',
      build: function () {
        var host = $('#scr-play .controls'); if (!host) return;
        guide(host, [
          { keys: ['←', '→'], act: function () { return t('spot') + ': ' + txt('#aim-name').replace(/^🎯\s*/, ''); } },
          { keys: ['↑', '↓'], act: function () { var c = $('.bait-chip.sel'); if (!c) return t('bait'); var n = c.querySelector('.bn'), k = c.querySelector('.bc'); return t('bait') + ': ' + ((n && n.textContent) || '').trim() + (k && k.textContent ? ' ×' + k.textContent.trim() : ''); } },
          { keys: ['Space', '/', 'Enter'], act: function () { return txt('#main-btn'); } },
          { keys: ['Esc'], act: 'quit' }
        ], { watch: [$('#aim-name'), $('#baits'), $('#main-btn')], fsMax: 16, fsMin: 8 });
      }
    },
    // なかよし島: joystick + tool / action / cancel buttons → key guide (shows the current action and tool)
    'nakayoshi-shima': {
      css: 'html.nk-pc #scr-island .controls>*:not(.nkpc-guide){display:none!important}' +
        'html.nk-pc #scr-island .controls{height:clamp(84px,15vh,132px)!important;min-height:0!important;padding:4px 10px max(6px,env(safe-area-inset-bottom))!important;display:block!important}' +
        'html.nk-pc #scr-island .nkpc-guide{color:#5b3b1c}html.nk-pc #scr-island .nkpc-guide kbd{color:#5b3b1c;background:#fff;border-color:#b48a5a}' +
        'html.nk-pc #app:has(#scr-island.active){' + WIDE + '}',
      build: function () {
        var host = $('#scr-island .controls'); if (!host) return;
        guide(host, [
          { keys: ['↑', '↓', '←', '→', '/', 'W', 'A', 'S', 'D'], act: 'move' },
          { keys: ['Space', '/', 'Enter', '/', 'Z'], act: function () { return txt('#act-label') || t('act'); } },
          { keys: ['Q', '/', 'E'], act: function () { var n = txt('#tool-name'); return t('tool') + (n ? ': ' + n : ''); } },
          { keys: ['Esc', '/', 'M'], act: function () { return visible('#btn-cancel') ? (txt('#btn-cancel') || t('quit')) : t('menu'); } }
        ], { watch: [$('#act-label'), $('#tool-name'), $('#btn-cancel')], fsMax: 16, fsMin: 8 });
      }
    }
  };
  function setupGame() {
    var G = GAMES[GAME]; if (!G) return;
    injectCss();
    var st = document.createElement('style'); st.id = 'nkpc-css-game'; st.textContent = G.css; (document.head || d).appendChild(st);
    try { G.build(); } catch (e) {}
    // the play area width changes with the screen (wider on PC): let the game re-fit its canvas
    try {
      var app = document.getElementById('app'), lastW = 0;
      if (app && window.ResizeObserver) new ResizeObserver(function () { var w = app.clientWidth; if (w && lastW && Math.abs(w - lastW) > 1) { try { window.dispatchEvent(new Event('resize')); } catch (e) {} } lastW = w; }).observe(app);
    } catch (e) {}
  }
  if (pc && GAME) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setupGame); else setupGame(); }
  reg();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', reg);
  window.NKPC = { pc: pc, lang: lang, t: t, ja: ja, reg: reg, keys: KEYSET, guide: guide, fit: fit, strings: S };
})();
