/* nk-santa-pt.js — サンタのポイント（スペーストリックバトル / トリックハウスバトルの本番だけが読み込む）
   ・12/1〜23：触って落としたサンタがコインを落とす（1日10回）。ねこ・いぬを触るとコイン（各5回・半分のpt）
   ・12/24・25：サンタを触ると「あなたも欲しいですか？」→ 大・中・小の箱から選ぶ。そのあと触ると4回ことわり、
     5回目に「これで最後だよ」で残り2つの箱から選ぶ（1日2回まで）。そのあとは「もうないよ」をいろいろ言う。
     ねこ・いぬは小さな箱（各5回・ギフトの半分のpt）。12/26 はポイントなし
   日付・回数・ptはサーバー（santa-gift Worker）が決める。サーバーに届かないときは何ももらえない。
   ?xmasday=N がサーバーの日付と違うときは「おためし」（ptは増えない）。
   設定: <script src="nk-santa-pt.js" data-game="stb|house" data-pt="#menu-pt" data-idkey="..." data-unit="PT"> と window.__nkAddPt(n) */
(function () {
  'use strict';
  if (window.__nkSantaPt) return;
  var me = document.currentScript || document.querySelector('script[src*="nk-santa-pt.js"]');
  var GAME = me && me.getAttribute('data-game');
  if (GAME !== 'stb' && GAME !== 'house') return;
  var PT_SEL = (me && me.getAttribute('data-pt')) || '';
  var ID_KEY = (me && me.getAttribute('data-idkey')) || ('nkSantaId_' + GAME);
  var UNIT = (me && me.getAttribute('data-unit')) || 'PT';
  var LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  var API = (me && me.getAttribute('data-api')) || (LOCAL ? 'https://santa-gift-test.nikkukyuu.workers.dev' : 'https://santa-gift.nikkukyuu.workers.dev');
  var dayParam = (function () { var m = /[?&]xmasday=(\d{1,2})/.exec(location.search); return m ? Math.max(1, Math.min(26, +m[1])) : 0; })();
  var testNow = LOCAL ? ((/[?&]santanow=([^&]+)/.exec(location.search) || [])[1] || '') : '';

  /* ---------- 17 languages ---------- */
  var T = {
    ja: { ask: 'あなたも欲しいですか？', pick: '好きな箱をえらんでね', L: '大', M: '中', S: '小', high: '大当たり！やったね！', mid: 'いいね！', low: 'ごめんね…ちょっとだけ', limit: '今日はおしまい。また明日ね！', err: '通信できませんでした（ポイントは増えていません）', demo: 'おためし表示（ポイントは増えません）', close: 'とじる', r1: "さっきあげたから、もうもらえないよ", r2: "さっきあげたでしょ？もうないよ〜", r3: "うーん、さっきのでガマンしてね", r4: "ほんとにもうないんだってば！", last: "しょうがないなあ…これで最後だよ！", pick2: "残りの2つからえらんでね", d1: "もう本当にないよ！", d2: "ふくろはもう空っぽだよ", d3: "今日はもうおしまい！", d4: "ほらね、もう何も出てこないよ" },
    en: { ask: 'Would you like one too?', pick: 'Pick a box!', L: 'Big', M: 'Medium', S: 'Small', high: 'Jackpot! Hooray!', mid: 'Nice one!', low: 'Sorry… just a little', limit: "That's all for today. See you tomorrow!", err: "Couldn't connect (no points added)", demo: 'Preview only (no points)', close: 'Close', r1: "I just gave you one, so no more!", r2: "Didn't I just give you one? All gone~", r3: "Hmm, please be happy with that one", r4: "Really, there's none left!", last: "Oh, all right… this is the last one!", pick2: "Pick one of the last two", d1: "There really are no more!", d2: "My sack is empty now", d3: "That's all for today!", d4: "See? Nothing more comes out" },
    'zh-Hans': { ask: '你也想要吗？', pick: '选一个盒子吧', L: '大', M: '中', S: '小', high: '大奖！太棒了！', mid: '不错哦！', low: '抱歉…只有一点点', limit: '今天到此为止，明天见！', err: '无法连接（未增加积分）', demo: '试看（不加积分）', close: '关闭', r1: "刚才已经给过你了，不能再给啦", r2: "刚才不是给过了吗？没有啦～", r3: "嗯…就先满足于刚才那个吧", r4: "真的已经没有了啦！", last: "真拿你没办法…这是最后一个了！", pick2: "从剩下的两个里选吧", d1: "真的一个都没有了！", d2: "袋子已经空空的了", d3: "今天就到这里啦！", d4: "你看，什么都拿不出来了" },
    'zh-Hant': { ask: '你也想要嗎？', pick: '選一個盒子吧', L: '大', M: '中', S: '小', high: '大獎！太棒了！', mid: '不錯喔！', low: '抱歉…只有一點點', limit: '今天到此為止，明天見！', err: '無法連線（未增加點數）', demo: '試看（不加點數）', close: '關閉', r1: "剛才已經給過你了，不能再給囉", r2: "剛才不是給過了嗎？沒有囉～", r3: "嗯…就先滿足於剛才那個吧", r4: "真的已經沒有了啦！", last: "真拿你沒辦法…這是最後一個了！", pick2: "從剩下的兩個裡選吧", d1: "真的一個都沒有了！", d2: "袋子已經空空的了", d3: "今天就到這裡囉！", d4: "你看，什麼都拿不出來了" },
    ko: { ask: '당신도 갖고 싶나요?', pick: '상자를 골라 주세요', L: '대', M: '중', S: '소', high: '대박! 해냈다!', mid: '좋아요!', low: '미안… 조금뿐이야', limit: '오늘은 끝! 내일 또 만나요!', err: '연결할 수 없습니다(포인트 없음)', demo: '미리보기(포인트 없음)', close: '닫기', r1: "방금 줬으니까 더는 안 돼", r2: "방금 줬잖아? 이제 없어~", r3: "음, 아까 그걸로 참아 줘", r4: "정말 이제 없다니까!", last: "어쩔 수 없네… 이게 마지막이야!", pick2: "남은 두 개 중에서 골라 줘", d1: "이제 정말 없어!", d2: "자루가 텅 비었어", d3: "오늘은 이제 끝!", d4: "봐, 이제 아무것도 안 나와" },
    es: { ask: '¿Tú también quieres uno?', pick: '¡Elige una caja!', L: 'Grande', M: 'Mediana', S: 'Pequeña', high: '¡Premio gordo! ¡Bien!', mid: '¡Genial!', low: 'Lo siento… solo un poco', limit: '¡Eso es todo por hoy! ¡Hasta mañana!', err: 'Sin conexión (no se sumaron puntos)', demo: 'Solo vista previa (sin puntos)', close: 'Cerrar', r1: "Ya te di uno, ¡no hay más!", r2: "¿No te acabo de dar uno? ¡Se acabaron!", r3: "Mmm, confórmate con ese", r4: "¡De verdad, ya no queda ninguno!", last: "Bueno, vale… ¡este es el último!", pick2: "Elige una de las dos que quedan", d1: "¡De verdad que no hay más!", d2: "Mi saco ya está vacío", d3: "¡Eso es todo por hoy!", d4: "¿Ves? Ya no sale nada" },
    pt: { ask: 'Você também quer um?', pick: 'Escolha uma caixa!', L: 'Grande', M: 'Média', S: 'Pequena', high: 'Prêmio máximo! Eba!', mid: 'Legal!', low: 'Desculpe… só um pouquinho', limit: 'Por hoje é só. Até amanhã!', err: 'Sem conexão (nenhum ponto)', demo: 'Só prévia (sem pontos)', close: 'Fechar', r1: "Acabei de te dar um, não tem mais!", r2: "Eu não te dei um agora há pouco? Acabou~", r3: "Hmm, fique feliz com aquele", r4: "Sério, não sobrou nenhum!", last: "Tá bom… este é o último!", pick2: "Escolha uma das duas que sobraram", d1: "Não tem mais mesmo!", d2: "Meu saco está vazio", d3: "Por hoje é só!", d4: "Viu? Não sai mais nada" },
    fr: { ask: 'Tu en veux un aussi ?', pick: 'Choisis une boîte !', L: 'Grande', M: 'Moyenne', S: 'Petite', high: 'Jackpot ! Youpi !', mid: 'Bien joué !', low: 'Désolé… juste un peu', limit: "C'est tout pour aujourd'hui. À demain !", err: 'Connexion impossible (aucun point)', demo: 'Aperçu (sans points)', close: 'Fermer', r1: "Je viens de t'en donner un, c'est fini !", r2: "Je ne t'en ai pas déjà donné un ? Plus rien~", r3: "Hmm, contente-toi de celui-là", r4: "Vraiment, il n'y en a plus !", last: "Bon, d'accord… c'est le dernier !", pick2: "Choisis parmi les deux qui restent", d1: "Il n'y en a vraiment plus !", d2: "Ma hotte est vide", d3: "C'est fini pour aujourd'hui !", d4: "Tu vois ? Plus rien ne sort" },
    de: { ask: 'Möchtest du auch eins?', pick: 'Wähl eine Schachtel!', L: 'Groß', M: 'Mittel', S: 'Klein', high: 'Hauptgewinn! Juhu!', mid: 'Super!', low: 'Sorry… nur ein bisschen', limit: 'Das war’s für heute. Bis morgen!', err: 'Keine Verbindung (keine Punkte)', demo: 'Nur Vorschau (keine Punkte)', close: 'Schließen', r1: "Du hast gerade eins bekommen, mehr gibt's nicht!", r2: "Hab ich dir nicht gerade eins gegeben? Alle weg~", r3: "Hmm, freu dich über das von eben", r4: "Wirklich, es ist keins mehr da!", last: "Na gut… das ist das letzte!", pick2: "Wähl eine der zwei übrigen", d1: "Es gibt wirklich keine mehr!", d2: "Mein Sack ist jetzt leer", d3: "Für heute ist Schluss!", d4: "Siehst du? Da kommt nichts mehr" },
    it: { ask: 'Ne vuoi uno anche tu?', pick: 'Scegli una scatola!', L: 'Grande', M: 'Media', S: 'Piccola', high: 'Jackpot! Evviva!', mid: 'Ottimo!', low: 'Scusa… solo un pochino', limit: 'Per oggi è tutto. A domani!', err: 'Connessione non riuscita (nessun punto)', demo: 'Solo anteprima (niente punti)', close: 'Chiudi', r1: "Te ne ho appena dato uno, basta!", r2: "Non te ne ho appena dato uno? Finiti~", r3: "Mmm, accontentati di quello", r4: "Davvero, non ne è rimasto nessuno!", last: "E va bene… questo è l'ultimo!", pick2: "Scegli tra le due rimaste", d1: "Non ce ne sono proprio più!", d2: "Il mio sacco è vuoto", d3: "Per oggi è tutto!", d4: "Visto? Non esce più niente" },
    ru: { ask: 'Хочешь тоже подарок?', pick: 'Выбери коробку!', L: 'Большая', M: 'Средняя', S: 'Маленькая', high: 'Джекпот! Ура!', mid: 'Отлично!', low: 'Прости… совсем чуть-чуть', limit: 'На сегодня всё. До завтра!', err: 'Нет связи (очки не начислены)', demo: 'Просмотр (без очков)', close: 'Закрыть', r1: "Я только что подарил, больше нельзя!", r2: "Я же только что дарил? Больше нет~", r3: "Хм, порадуйся тому подарку", r4: "Правда, больше ничего нет!", last: "Ладно уж… это последний!", pick2: "Выбери из двух оставшихся", d1: "Больше правда нет!", d2: "Мешок уже пуст", d3: "На сегодня всё!", d4: "Видишь? Больше ничего нет" },
    id: { ask: 'Kamu juga mau?', pick: 'Pilih satu kotak!', L: 'Besar', M: 'Sedang', S: 'Kecil', high: 'Jackpot! Hore!', mid: 'Mantap!', low: 'Maaf… cuma sedikit', limit: 'Cukup untuk hari ini. Sampai besok!', err: 'Gagal terhubung (poin tidak bertambah)', demo: 'Pratinjau (tanpa poin)', close: 'Tutup', r1: "Tadi sudah kuberi, jadi tidak ada lagi!", r2: "Bukannya tadi sudah kuberi? Sudah habis~", r3: "Hmm, puaslah dengan yang tadi", r4: "Sungguh, sudah tidak ada lagi!", last: "Ya sudah… ini yang terakhir!", pick2: "Pilih dari dua yang tersisa", d1: "Benar-benar sudah habis!", d2: "Karungku sudah kosong", d3: "Cukup untuk hari ini!", d4: "Lihat? Tidak ada yang keluar lagi" },
    th: { ask: 'คุณก็อยากได้ไหม?', pick: 'เลือกกล่องเลย!', L: 'ใหญ่', M: 'กลาง', S: 'เล็ก', high: 'แจ็กพอต! เย้!', mid: 'เยี่ยม!', low: 'ขอโทษนะ… นิดเดียว', limit: 'วันนี้พอแค่นี้ พรุ่งนี้เจอกัน!', err: 'เชื่อมต่อไม่ได้ (ไม่ได้แต้ม)', demo: 'ตัวอย่าง (ไม่ได้แต้ม)', close: 'ปิด', r1: "เพิ่งให้ไปเมื่อกี้ เลยให้อีกไม่ได้นะ", r2: "เมื่อกี้ให้ไปแล้วไง? หมดแล้วน้า~", r3: "อืม… พอใจกับอันเมื่อกี้นะ", r4: "หมดจริงๆ แล้วนะ!", last: "ก็ได้ๆ… อันนี้อันสุดท้ายนะ!", pick2: "เลือกจากสองกล่องที่เหลือ", d1: "ไม่มีแล้วจริงๆ!", d2: "ถุงว่างเปล่าแล้ว", d3: "วันนี้พอแค่นี้!", d4: "เห็นไหม ไม่มีอะไรออกมาแล้ว" },
    vi: { ask: 'Bạn cũng muốn một món chứ?', pick: 'Chọn một hộp nhé!', L: 'Lớn', M: 'Vừa', S: 'Nhỏ', high: 'Trúng lớn! Tuyệt!', mid: 'Hay lắm!', low: 'Xin lỗi… chỉ chút xíu', limit: 'Hôm nay hết rồi. Hẹn mai nhé!', err: 'Không kết nối được (không cộng điểm)', demo: 'Xem thử (không có điểm)', close: 'Đóng', r1: "Vừa tặng rồi nên không có nữa đâu!", r2: "Chẳng phải vừa tặng rồi sao? Hết rồi~", r3: "Ừm, chịu khó với món lúc nãy nhé", r4: "Thật sự hết sạch rồi!", last: "Thôi được… đây là món cuối cùng!", pick2: "Chọn một trong hai hộp còn lại", d1: "Thật sự không còn nữa!", d2: "Túi quà trống rỗng rồi", d3: "Hôm nay hết rồi!", d4: "Thấy chưa? Chẳng còn gì nữa" },
    tr: { ask: 'Sen de ister misin?', pick: 'Bir kutu seç!', L: 'Büyük', M: 'Orta', S: 'Küçük', high: 'Büyük ikramiye! Yaşasın!', mid: 'Güzel!', low: 'Üzgünüm… azıcık', limit: 'Bugünlük bu kadar. Yarın görüşürüz!', err: 'Bağlanılamadı (puan eklenmedi)', demo: 'Sadece önizleme (puan yok)', close: 'Kapat', r1: "Az önce bir tane verdim, başka yok!", r2: "Az önce vermedim mi? Hepsi bitti~", r3: "Hmm, o hediyeyle yetin", r4: "Gerçekten hiç kalmadı!", last: "Peki peki… bu sonuncusu!", pick2: "Kalan iki kutudan birini seç", d1: "Gerçekten başka yok!", d2: "Çuvalım artık boş", d3: "Bugünlük bu kadar!", d4: "Gördün mü? Hiçbir şey çıkmıyor" },
    ar: { ask: 'هل تريد هدية أنت أيضًا؟', pick: 'اختر صندوقًا!', L: 'كبير', M: 'متوسط', S: 'صغير', high: 'الجائزة الكبرى! رائع!', mid: 'جميل!', low: 'آسف… القليل فقط', limit: 'هذا كل شيء اليوم. نراك غدًا!', err: 'تعذر الاتصال (لم تُضف نقاط)', demo: 'معاينة فقط (بدون نقاط)', close: 'إغلاق', r1: "أعطيتك واحدة للتو، لا مزيد!", r2: "ألم أعطك واحدة للتو؟ نفدت~", r3: "حسنًا، اكتفِ بتلك الهدية", r4: "حقًا، لم يتبقَّ شيء!", last: "حسنًا حسنًا… هذه الأخيرة!", pick2: "اختر من الصندوقين المتبقيين", d1: "حقًا لا يوجد المزيد!", d2: "كيسي فارغ الآن", d3: "هذا كل شيء اليوم!", d4: "أرأيت؟ لا شيء يخرج بعد الآن" },
    hi: { ask: 'क्या आपको भी चाहिए?', pick: 'एक डिब्बा चुनें!', L: 'बड़ा', M: 'मध्यम', S: 'छोटा', high: 'जैकपॉट! वाह!', mid: 'बढ़िया!', low: 'माफ़ करना… बस थोड़ा सा', limit: 'आज के लिए बस। कल मिलते हैं!', err: 'कनेक्ट नहीं हो सका (पॉइंट नहीं जुड़े)', demo: 'सिर्फ़ झलक (पॉइंट नहीं)', close: 'बंद करें', r1: "अभी तो दिया था, अब और नहीं!", r2: "अभी तो दिया था ना? सब खत्म~", r3: "हम्म, उसी से खुश रहो", r4: "सच में, अब कुछ नहीं बचा!", last: "ठीक है… यह आख़िरी है!", pick2: "बचे हुए दो में से चुनो", d1: "सच में अब और नहीं है!", d2: "मेरा थैला अब खाली है", d3: "आज के लिए बस!", d4: "देखा? अब कुछ नहीं निकलता" }
  };
  function lang() {
    var c = '';
    try { c = localStorage.getItem('nkUiLang') || ''; } catch (e) {}
    if (!c) c = document.documentElement.lang || navigator.language || 'ja';
    if (c === 'zh') c = 'zh-Hans'; else if (c === 'zh-TW') c = 'zh-Hant';
    if (T[c]) return c;
    var l = c.slice(0, 2).toLowerCase();
    if (l === 'zh') return /hant|tw|hk|mo/i.test(c) ? 'zh-Hant' : 'zh-Hans';
    return T[l] ? l : 'ja';
  }
  function tr(k) { var L = T[lang()] || T.ja; return L[k] || T.ja[k]; }
  function fmt(n) { try { return Number(n).toLocaleString('en-US'); } catch (e) { return String(n); } }

  /* ---------- player id (random, kept with a backup copy; moves with 引き継ぎ as a normal key) ---------- */
  function pid() {
    var k2 = ID_KEY + (GAME === 'stb' ? '_bak' : '-bak'), v = '';
    try { v = localStorage.getItem(ID_KEY) || localStorage.getItem(k2) || ''; } catch (e) {}
    if (!/^[A-Za-z0-9_-]{12,64}$/.test(v)) {
      var a = new Uint8Array(18), s = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', i;
      (window.crypto || window.msCrypto).getRandomValues(a);
      v = 'sp'; for (i = 0; i < a.length; i++) v += s[a[i] & 63];
    }
    try { localStorage.setItem(ID_KEY, v); localStorage.setItem(k2, v); } catch (e) {}
    return v;
  }

  /* ---------- server ---------- */
  var ST = { ready: false, real: false, demo: false, period: 'none', left: null, day: '', fail: false, boxes: [] };
  function api(path, body) {
    var url = API + path + (testNow ? (path.indexOf('?') < 0 ? '?' : '&') + 'now=' + encodeURIComponent(decodeURIComponent(testNow)) : '');
    var ctl = window.AbortController ? new AbortController() : null, to = setTimeout(function () { if (ctl) ctl.abort(); }, 7000);
    return fetch(url, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { return r.json(); })
      .then(function (j) { clearTimeout(to); return j || { ok: false }; }, function () { clearTimeout(to); return { ok: false, error: 'net' }; });
  }
  var stateP = null;
  function loadState() {
    if (stateP) return stateP;
    stateP = api('/state?game=' + GAME + '&id=' + encodeURIComponent(pid())).then(function (j) {
      if (!j || !j.ok) { ST.fail = true; stateP = null; return ST; }
      ST.fail = false; ST.day = j.day; ST.ready = true;
      var realP = j.period || 'none';
      if (dayParam && !(j.month === 12 && j.date === dayParam)) {   /* preview param that does not match the server date: demo only */
        ST.real = false; ST.demo = true; ST.period = dayParam >= 26 ? 'none' : (dayParam >= 24 ? 'gift' : 'coin'); ST.day = 'demo-' + dayParam; ST.boxes = [];
        ST.left = { santa: 10, cat: 5, dog: 5, gift: ST.period === 'gift' ? 2 : 0 };
      } else {
        ST.real = realP !== 'none'; ST.demo = false; ST.period = realP; ST.left = j.left || { santa: 0, cat: 0, dog: 0, gift: 0 }; ST.boxes = j.boxes || [];
      }
      return ST;
    });
    return stateP;
  }
  var DEMO_R = { stb: { santa: [100, 500], pet: [50, 250], gift: [10000, 30000], petGift: [5000, 15000] }, house: { santa: [2, 10], pet: [1, 5], gift: [30, 100], petGift: [15, 50] } };
  function claim(kind, box) {
    if (ST.demo) {
      if (!(ST.left[kind] > 0)) return Promise.resolve({ ok: false, error: 'limit' });
      if (kind === 'gift' && ST.boxes.indexOf(box) >= 0) return Promise.resolve({ ok: false, error: 'box' });
      ST.left[kind]--; if (kind === 'gift') ST.boxes.push(box);
      var R = DEMO_R[GAME], rg = kind === 'santa' ? R.santa : kind === 'gift' ? R.gift : (ST.period === 'gift' ? R.petGift : R.pet);
      var pt = rg[0] + Math.floor(Math.random() * (rg[1] - rg[0] + 1));
      if (window.__nkSantaDemoQ != null) pt = Math.round(rg[0] + (rg[1] - rg[0]) * window.__nkSantaDemoQ);
      return Promise.resolve({ ok: true, demo: true, pt: pt, q: (pt - rg[0]) / (rg[1] - rg[0]), min: rg[0], max: rg[1] });
    }
    if (typeof window.__nkAddPt !== 'function') return Promise.resolve({ ok: false, error: 'game' });
    return api('/claim', { game: GAME, id: pid(), kind: kind, box: box || undefined }).then(function (j) {
      if (j && j.left) ST.left = j.left;
      if (j && j.boxes) ST.boxes = j.boxes;
      if (j && j.ok && kind === 'gift' && ST.boxes.indexOf(box) < 0) ST.boxes.push(box);
      if (j && j.ok && j.pt > 0) {
        var total = null;
        try { total = window.__nkAddPt(j.pt); } catch (e) {}
        j.total = total;
        if (typeof total === 'number') countPt(total - j.pt, total, kind === 'gift' ? 2200 : 1100);
        try { if (window.__nkVisitUi) window.__nkVisitUi('santa_pt', kind === 'gift' ? 'gift@' + box : kind, j.pt); } catch (e) {}   /* 訪問ログ（獲得の通知用） */
      }
      return j || { ok: false };
    });
  }

  /* ---------- styles ---------- */
  var css = document.createElement('style');
  css.textContent = [
    '.xm-santa.nsp-coin,.xm-santa.nsp-dlg{pointer-events:auto}',
    '.nsp-coin{position:fixed;z-index:10002;width:40px;height:40px;margin:-20px 0 0 -20px;padding:0;border:0;background:none;cursor:pointer;-webkit-tap-highlight-color:transparent;touch-action:manipulation}',
    '.nsp-coin.pet{width:36px;height:36px;margin:-18px 0 0 -18px}',
    '.nsp-coin i{position:absolute;left:50%;top:50%;width:24px;height:24px;margin:-12px 0 0 -12px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff7b0 0 18%,#ffd84a 30%,#e8a81a 70%,#b87800 100%);box-shadow:0 0 0 1.5px #a86a00 inset,0 0 10px 3px rgba(255,214,80,.75);animation:nspSpin 1.1s linear infinite}',
    '.nsp-coin.pet i{width:19px;height:19px;margin:-9.5px 0 0 -9.5px}',
    '.nsp-coin i:after{content:"★";position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:bold 12px/1 sans-serif;color:#a86a00}',
    '.nsp-coin.pet i:after{font-size:10px}',
    '.nsp-coin.box i{border-radius:3px;animation:nspBob 1s ease-in-out infinite;background:linear-gradient(90deg,transparent 42%,#ffd23a 42% 58%,transparent 58%),linear-gradient(0deg,transparent 42%,#ffd23a 42% 58%,transparent 58%),#e23a4a;box-shadow:0 0 0 1.5px #8a1020 inset,0 0 10px 3px rgba(255,214,80,.7)}',
    '.nsp-coin.box i:after{content:""}',
    '.nsp-coin.fade{transition:opacity .6s;opacity:0}',
    '@keyframes nspSpin{0%{transform:scaleX(1)}50%{transform:scaleX(.25)}100%{transform:scaleX(1)}}',
    '@keyframes nspBob{0%,100%{transform:translateY(0) rotate(-6deg)}50%{transform:translateY(-3px) rotate(6deg)}}',
    '.nsp-dlg{position:fixed;z-index:10003;box-sizing:border-box;width:min(300px,calc(100vw - 16px));padding:12px 12px 10px;border-radius:16px;background:#fffdf6;color:#3a1a10;border:3px solid #d92b2b;box-shadow:0 6px 24px rgba(0,0,0,.35),0 0 0 3px #fff inset;font:600 15px/1.35 system-ui,-apple-system,"Hiragino Sans","Noto Sans JP","Noto Sans",sans-serif;text-align:center;animation:nspPop .28s ease-out}',
    '.nsp-dlg .q{font-size:17px;font-weight:800;margin:0 26px 2px;overflow-wrap:anywhere}',
    '.nsp-dlg .p{font-size:12.5px;font-weight:600;color:#7a4a30;margin-bottom:8px;overflow-wrap:anywhere}',
    '.nsp-dlg .row{display:flex;justify-content:center;align-items:flex-end;gap:8px}',
    '.nsp-dlg .bx{flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:4px;padding:6px 2px 5px;border:2px solid #f0c8a0;border-radius:12px;background:#fff4e0;color:#3a1a10;font:700 13px/1.2 inherit;font-family:inherit;cursor:pointer;touch-action:manipulation;min-height:84px}',
    '.nsp-dlg .bx:active{transform:scale(.96)}',
    '.nsp-dlg .bx b{display:block;border-radius:5px;position:relative;box-shadow:0 2px 0 rgba(0,0,0,.25)}',
    '.nsp-dlg .bx b:before{content:"";position:absolute;left:50%;top:-7px;width:16px;height:9px;margin-left:-8px;border-radius:50% 50% 0 0;border:3px solid #ffd23a;border-bottom:0;box-sizing:border-box}',
    '.nsp-dlg .bx span{display:block;max-width:100%;overflow-wrap:anywhere}',
    '.nsp-dlg .bx.L b{width:46px;height:40px;background:linear-gradient(90deg,transparent 42%,#ffd23a 42% 58%,transparent 58%),linear-gradient(0deg,transparent 40%,#ffd23a 40% 56%,transparent 56%),#d92b2b}',
    '.nsp-dlg .bx.M b{width:36px;height:31px;background:linear-gradient(90deg,transparent 42%,#fff 42% 58%,transparent 58%),linear-gradient(0deg,transparent 40%,#fff 40% 56%,transparent 56%),#2a9a4a}',
    '.nsp-dlg .bx.S b{width:27px;height:23px;background:linear-gradient(90deg,transparent 40%,#ff6b8a 40% 60%,transparent 60%),linear-gradient(0deg,transparent 38%,#ff6b8a 38% 58%,transparent 58%),#3a7ae0}',
    '.nsp-dlg .bx.pick b{animation:nspShake .12s linear infinite}',
    '.nsp-dlg .bx[disabled]{cursor:default;opacity:.55}.nsp-dlg .bx.pick{opacity:1;border-color:#d92b2b;background:#ffe2c0}',
    '.nsp-dlg .x{position:absolute;right:6px;top:5px;width:30px;height:30px;border:0;border-radius:50%;background:#f3e3d0;color:#7a3a20;font:700 18px/30px sans-serif;cursor:pointer;padding:0}',
    '.nsp-dlg .msg{font-size:16px;font-weight:800;margin:4px 6px 2px;overflow-wrap:anywhere}',
    '.nsp-dlg .demo,.nsp-tip .demo{display:block;font-size:11px;font-weight:600;color:#a05030;margin-top:4px}',
    '@keyframes nspPop{0%{transform:scale(.6);opacity:0}100%{transform:scale(1);opacity:1}}',
    '@keyframes nspShake{0%{transform:rotate(-8deg)}50%{transform:rotate(8deg)}100%{transform:rotate(-8deg)}}',
    '.nsp-tip{position:fixed;z-index:10003;box-sizing:border-box;max-width:min(260px,calc(100vw - 16px));padding:6px 10px;border-radius:12px;background:rgba(255,253,246,.96);color:#3a1a10;border:2px solid #d92b2b;font:700 13px/1.3 system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;text-align:center;pointer-events:none;animation:nspPop .2s ease-out;overflow-wrap:anywhere}',
    '.nsp-fx{position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:10004;pointer-events:none}',
    '.nsp-big{position:fixed;z-index:10005;left:50%;top:42%;transform:translate(-50%,-50%);pointer-events:none;font:900 clamp(30px,10vw,64px)/1 system-ui,-apple-system,"Hiragino Sans",sans-serif;color:#fff2a0;-webkit-text-stroke:2px #b86a00;text-shadow:0 0 18px #ffcf40,0 0 36px #ff8a00,0 4px 0 #8a4a00;white-space:nowrap;animation:nspBig 2.6s ease-out forwards}',
    '.nsp-big.small{font-size:clamp(22px,6vw,34px);animation:nspSmall 1.5s ease-out forwards}',
    '@keyframes nspBig{0%{transform:translate(-50%,-50%) scale(.2) rotate(-12deg);opacity:0}12%{transform:translate(-50%,-50%) scale(1.25) rotate(4deg);opacity:1}22%{transform:translate(-50%,-50%) scale(1) rotate(0)}80%{transform:translate(-50%,-50%) scale(1.04);opacity:1}100%{transform:translate(-50%,-80%) scale(.7);opacity:0}}',
    '@keyframes nspSmall{0%{transform:translate(-50%,-30%) scale(.5);opacity:0}15%{transform:translate(-50%,-60%) scale(1.15);opacity:1}75%{opacity:1}100%{transform:translate(-50%,-160%) scale(.9);opacity:0}}',
    '.nsp-pulse{animation:nspPulse 1.4s ease-out}',
    '@keyframes nspPulse{0%{transform:scale(1);filter:none}15%{transform:scale(1.18);filter:drop-shadow(0 0 8px #ffd23a) brightness(1.4)}40%{transform:scale(.96)}60%{transform:scale(1.08);filter:drop-shadow(0 0 6px #ffd23a)}100%{transform:scale(1);filter:none}}'
  ].join('\n');
  document.head.appendChild(css);

  function deco() { return window.__nkDeco; }
  function nodeOf(tag, cls) { var e = document.createElement(tag); if (cls) e.className = cls; e.setAttribute('data-nk-noi18n', ''); return e; }
  var W = function () { return window.innerWidth; }, H = function () { return window.innerHeight; };

  /* ---------- flashy effect ---------- */
  var fxCv = null, fxCtx = null, parts = [], fxRaf = 0, fxLast = 0;
  function fxStart() {
    if (!fxCv) { fxCv = nodeOf('canvas', 'xm-santa nsp-fx'); fxCv.setAttribute('aria-hidden', 'true'); document.body.appendChild(fxCv); fxCtx = fxCv.getContext('2d'); }
    var d = Math.min(2, window.devicePixelRatio || 1);
    if (fxCv.width !== Math.round(W() * d)) { fxCv.width = Math.round(W() * d); fxCv.height = Math.round(H() * d); }
    fxCv._d = d;
    if (!fxRaf) { fxLast = performance.now(); fxRaf = requestAnimationFrame(fxLoop); }
  }
  function burst(x, y, n, big) {
    var i, a, v, cols = ['#ffd23a', '#fff2a0', '#ffb020', '#ff6b8a', '#7ae0ff', '#5ad87a'];
    for (i = 0; i < n; i++) {
      a = Math.random() * 6.2832; v = (big ? 220 : 120) + Math.random() * (big ? 320 : 160);
      parts.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - (big ? 200 : 120), r: (big ? 5 : 3.5) + Math.random() * (big ? 5 : 3), life: 1.2 + Math.random() * (big ? 1.2 : 0.6), t: 0, coin: Math.random() < 0.6, col: cols[i % cols.length], sp: Math.random() * 10 });
    }
    fxStart();
  }
  function rain(n) {
    for (var i = 0; i < n; i++) parts.push({ x: Math.random() * W(), y: -20 - Math.random() * H() * 0.5, vx: (Math.random() - 0.5) * 40, vy: 120 + Math.random() * 160, r: 5 + Math.random() * 4, life: 2.8, t: 0, coin: true, col: '#ffd23a', sp: Math.random() * 10 });
    fxStart();
  }
  function fxLoop(ts) {
    var dt = Math.min(0.05, (ts - fxLast) / 1000), c = fxCtx, d = fxCv._d || 1, i, p, k; fxLast = ts;
    c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, W(), H());
    for (i = parts.length - 1; i >= 0; i--) {
      p = parts[i]; p.t += dt; if (p.t >= p.life) { parts.splice(i, 1); continue; }
      p.vy += 520 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.99;
      k = 1 - Math.max(0, (p.t - p.life * 0.6) / (p.life * 0.4));
      c.globalAlpha = k;
      if (p.coin) {
        var sx = Math.abs(Math.cos(p.t * 8 + p.sp));
        c.fillStyle = '#e8a81a'; c.beginPath(); c.ellipse(p.x, p.y, p.r * Math.max(0.2, sx), p.r, 0, 0, 6.2832); c.fill();
        c.fillStyle = '#ffe36a'; c.beginPath(); c.ellipse(p.x, p.y, p.r * 0.7 * Math.max(0.2, sx), p.r * 0.7, 0, 0, 6.2832); c.fill();
      } else {
        c.fillStyle = p.col; c.save(); c.translate(p.x, p.y); c.rotate(p.t * 6 + p.sp); c.beginPath();
        for (var j = 0; j < 10; j++) { var rr = j % 2 ? p.r * 0.45 : p.r, aa = j * 0.6283; c.lineTo(Math.cos(aa) * rr, Math.sin(aa) * rr); }
        c.closePath(); c.fill(); c.restore();
      }
    }
    c.globalAlpha = 1;
    if (parts.length) fxRaf = requestAnimationFrame(fxLoop); else { fxRaf = 0; c.clearRect(0, 0, W(), H()); }
  }
  function pulsePt() {
    if (!PT_SEL) return;
    var L = document.querySelectorAll(PT_SEL), i;
    for (i = 0; i < L.length; i++) { var e = L[i]; e.classList.remove('nsp-pulse'); void e.offsetWidth; e.classList.add('nsp-pulse'); if (getComputedStyle(e).display === 'inline') e.style.display = 'inline-block'; }
  }
  /* the game's own PT display counts up from the old total to the new one */
  function countPt(from, to, ms) {
    if (!PT_SEL) return;
    var L = document.querySelectorAll(PT_SEL), t0 = performance.now();
    function put(v) {
      for (var i = 0; i < L.length; i++) {
        var e = L[i], tx = e.textContent, re = /[0-9][0-9,.\u00a0\u202f ]*[0-9]|[0-9]/g, m, last = null;
        while ((m = re.exec(tx))) last = m;
        if (!last) continue;
        var vs = tx.indexOf(',') >= 0 || to >= 1000 ? Number(v).toLocaleString('ja-JP') : String(v);
        if (GAME === 'house') vs = String(v);
        e.textContent = tx.slice(0, last.index) + vs + tx.slice(last.index + last[0].length);
      }
    }
    (function step() {
      var u = Math.min(1, (performance.now() - t0) / ms), k = 1 - Math.pow(1 - u, 3);
      put(Math.round(from + (to - from) * k));
      if (u < 1) requestAnimationFrame(step);
    })();
  }
  function bigText(pt, small, x, y, demo) {
    var b = nodeOf('div', 'xm-santa nsp-big' + (small ? ' small' : ''));
    b.setAttribute('aria-live', 'polite');
    if (small && x != null) { b.style.left = Math.max(60, Math.min(W() - 60, x)) + 'px'; b.style.top = Math.max(40, y) + 'px'; }
    document.body.appendChild(b);
    var t0 = performance.now(), dur = small ? 500 : 1300;
    (function step() {
      var u = Math.min(1, (performance.now() - t0) / dur), e = 1 - Math.pow(1 - u, 3);
      b.textContent = '+' + fmt(Math.round(pt * e)) + ' ' + UNIT + (demo && u >= 1 ? ' *' : '');
      if (u < 1) requestAnimationFrame(step);
    })();
    setTimeout(function () { if (b.parentNode) b.parentNode.removeChild(b); }, small ? 1600 : 2700);
    return b;
  }
  function tip(text, x, y, ms, demo) {
    var t = nodeOf('div', 'xm-santa nsp-tip'); t.textContent = text;
    if (demo) { var d = nodeOf('span', 'demo'); d.textContent = tr('demo'); t.appendChild(d); }
    t.setAttribute('dir', 'auto');
    document.body.appendChild(t);
    var w = t.offsetWidth, h = t.offsetHeight;
    t.style.left = Math.max(8, Math.min(W() - w - 8, x - w / 2)) + 'px';
    t.style.top = Math.max(8, Math.min(H() - h - 8, y - h)) + 'px';
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, ms || 2200);
    return t;
  }

  /* ---------- coins (santa fall / pets) ---------- */
  var coins = [];
  function spawnCoin(kind, x, y, isBox) {
    for (var i = 0; i < coins.length; i++) if (coins[i].kind === kind) return null;   /* one at a time per source */
    var b = nodeOf('button', 'xm-santa nsp-coin' + (kind === 'santa' ? '' : ' pet') + (isBox ? ' box' : ''));
    b.type = 'button'; b.setAttribute('aria-label', 'coin');
    b.appendChild(nodeOf('i'));
    document.body.appendChild(b);
    var C = { kind: kind, el: b, x: x, y: y, gy: y, vy: -260, t: 0, landed: false, busy: false };
    C.y = y - 30;
    coins.push(C);
    b.style.left = x + 'px'; b.style.top = C.y + 'px';
    b.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); takeCoin(C); });
    b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); });
    animCoins();
    return C;
  }
  var coinRaf = 0, coinLast = 0;
  function animCoins() { if (!coinRaf) { coinLast = performance.now(); coinRaf = requestAnimationFrame(coinLoop); } }
  function coinLoop(ts) {
    var dt = Math.min(0.05, (ts - coinLast) / 1000), i, C; coinLast = ts;
    for (i = coins.length - 1; i >= 0; i--) {
      C = coins[i]; C.t += dt;
      if (!C.landed) {
        C.vy += 900 * dt; C.y += C.vy * dt;
        if (C.y >= C.gy) { C.y = C.gy; if (C.vy > 160) C.vy = -C.vy * 0.35; else { C.vy = 0; C.landed = true; } }
        C.el.style.top = C.y + 'px';
      }
      if (C.t > 14 && !C.busy) removeCoin(C, true);
    }
    coinRaf = coins.length ? requestAnimationFrame(coinLoop) : 0;
  }
  function removeCoin(C, fade) {
    var i = coins.indexOf(C); if (i >= 0) coins.splice(i, 1);
    /* keep the (now invisible) element a moment so the rest of the tap does not fall through to a menu button */
    C.el.classList.add('fade'); if (!fade) C.el.style.transition = 'opacity .15s';
    setTimeout(function () { if (C.el.parentNode) C.el.parentNode.removeChild(C.el); }, fade ? 650 : 700);
  }
  function takeCoin(C) {
    if (C.busy) return; C.busy = true;
    C.el.style.transform = 'scale(1.3)';
    claim(C.kind).then(function (j) {
      removeCoin(C, false);
      if (j && j.ok) {
        burst(C.x, C.y, C.kind === 'santa' ? 28 : 18, false);
        bigText(j.pt, true, C.x, C.y - 10, j.demo);
        if (j.demo) tip(tr('demo'), C.x, C.y - 50, 1800);
        pulsePt();
      } else if (j && (j.error === 'limit' || j.error === 'season')) tip(tr('limit'), C.x, C.y - 20, 2200);
      else tip(tr('err'), C.x, C.y - 20, 2400);
    });
  }
  function clearCoins() { while (coins.length) removeCoin(coins[0], false); }

  /* ---------- gift dialog (12/24–26) ---------- */
  var dlg = null, giftBusy = false;
  function placeDlg(box) {
    if (!dlg) return;
    var w = dlg.offsetWidth, h = dlg.offsetHeight, x, y;
    var cx = box ? (box.left + box.right) / 2 : W() / 2;
    x = Math.max(8, Math.min(W() - w - 8, cx - w / 2));
    y = box ? box.bottom + 10 : H() * 0.3;
    if (y + h > H() - 8) y = box ? box.top - h - 10 : H() - h - 8;
    y = Math.max(8, Math.min(H() - h - 8, y));
    dlg.style.left = x + 'px'; dlg.style.top = y + 'px';
  }
  function closeDlg(keepPose) {
    if (dlg && dlg.parentNode) dlg.parentNode.removeChild(dlg);
    dlg = null; giftBusy = false;
    if (!keepPose && deco() && deco().santaPose) deco().santaPose(null);
  }
  function openGift(info, only, title, sub) {
    if (dlg) return true;
    if (lastTip && lastTip.parentNode) lastTip.parentNode.removeChild(lastTip);
    var D = deco(); if (D && D.santaPose) D.santaPose('ask', 0);
    dlg = nodeOf('div', 'xm-santa nsp-dlg'); dlg.setAttribute('role', 'dialog'); dlg.setAttribute('dir', 'auto');
    var x = nodeOf('button', 'x'); x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', tr('close'));
    x.addEventListener('click', function (e) { e.stopPropagation(); if (!giftBusy) closeDlg(); });
    var q = nodeOf('div', 'q'); q.textContent = title || tr('ask');
    var p = nodeOf('div', 'p'); p.textContent = sub || tr('pick');
    var row = nodeOf('div', 'row');
    (only || ['L', 'M', 'S']).forEach(function (k) {
      var b = nodeOf('button', 'bx ' + k); b.type = 'button';
      b.appendChild(nodeOf('b')); var s = nodeOf('span'); s.textContent = tr(k); b.appendChild(s);
      b.addEventListener('click', function (e) { e.stopPropagation(); pickBox(k, b); });
      row.appendChild(b);
    });
    dlg.appendChild(x); dlg.appendChild(q); dlg.appendChild(p); dlg.appendChild(row);
    if (ST.demo) { var dm = nodeOf('span', 'demo'); dm.textContent = tr('demo'); dlg.appendChild(dm); }
    document.body.appendChild(dlg);
    dlg._box = info && info.box;
    placeDlg(dlg._box);
    return true;
  }
  function pickBox(k, btn) {
    if (giftBusy || !dlg) return; giftBusy = true;
    var bs = dlg.querySelectorAll('.bx'), i; for (i = 0; i < bs.length; i++) { bs[i].disabled = true; }
    btn.classList.add('pick');
    var t0 = performance.now();
    claim('gift', k).then(function (j) {
      setTimeout(function () { giftResult(j, btn); }, Math.max(0, 850 - (performance.now() - t0)));
    });
  }
  function giftResult(j, btn) {
    if (!dlg) { giftBusy = false; return; }
    var D = deco(), r = btn.getBoundingClientRect(), bx = (r.left + r.right) / 2, by = (r.top + r.bottom) / 2;
    var row = dlg.querySelector('.row'), pp = dlg.querySelector('.p'), q = dlg.querySelector('.q');
    if (j && j.ok) {
      var qv = typeof j.q === 'number' ? j.q : 0.5, kind = qv >= 0.7 ? 'high' : (qv >= 0.35 ? 'mid' : 'low');
      if (D && D.santaPose) D.santaPose(kind, 3.6);
      q.textContent = tr(kind); q.className = 'msg';
      pp.textContent = '+' + fmt(j.pt) + ' ' + UNIT; pp.style.cssText = 'font-size:22px;font-weight:900;color:#c06000;margin:2px 0 0';
      if (row) row.style.display = 'none';
      burst(bx, by, kind === 'high' ? 90 : (kind === 'mid' ? 60 : 36), true);
      if (kind === 'high') rain(60);
      placeDlg(dlg._box);
      var dr = dlg.getBoundingClientRect(), bt = bigText(j.pt, false, null, null, j.demo);
      bt.style.top = (dr.bottom < H() * 0.55 ? Math.min(H() - 50, dr.bottom + 78) : Math.max(50, dr.top - 78)) + 'px';
      pulsePt(); setTimeout(pulsePt, 1500);
      placeDlg(dlg._box);
      setTimeout(function () { closeDlg(true); }, 3600);
    } else {
      if (row) row.style.display = 'none';
      pp.textContent = '';
      q.textContent = (j && (j.error === 'limit' || j.error === 'season')) ? tr('limit') : tr('err'); q.className = 'msg';
      placeDlg(dlg._box);
      setTimeout(function () { closeDlg(); }, 2600);
    }
  }

  /* how many times Santa has said no today (per server day; demo days separate) */
  var TALK_KEY = 'nkSantaTalk_' + GAME;
  function talk() {
    var o = null; try { o = JSON.parse(localStorage.getItem(TALK_KEY) || 'null'); } catch (e) {}
    if (!o || o.day !== ST.day) o = { day: ST.day, n: 0, d: 0 };
    return o;
  }
  function saveTalk(o) { try { localStorage.setItem(TALK_KEY, JSON.stringify(o)); } catch (e) {} }
  var lastTip = null;
  function say(text, info, pose) {
    var D = deco(); if (D && D.santaPose) D.santaPose(pose || 'low', 2.2);
    if (lastTip && lastTip.parentNode) lastTip.parentNode.removeChild(lastTip);
    var b = (info && info.box) || (D && D.santaBox && D.santaBox());
    var cx = b ? (b.left + b.right) / 2 : W() / 2, top = b ? b.top - 6 : H() * 0.3;
    lastTip = tip(text, cx, top < 60 && b ? b.bottom + 48 : top, 2300, ST.demo);
  }
  /* ---------- hooks from nk-deco.js ---------- */
  var HOOK = {
    tap: function (info) {
      if (!ST.ready || ST.period !== 'gift' || !ST.left) return false;
      if (!ST.demo && typeof window.__nkAddPt !== 'function') return false;
      if (dlg) return true;
      var got = ST.boxes.length, o;
      if (got === 0 && ST.left.gift > 0) return openGift(info);
      if (got === 1 && ST.left.gift > 0) {
        o = talk();
        if (o.n < 4) { o.n++; saveTalk(o); say(tr('r' + o.n), info, 'low'); return true; }
        o.n = 5; saveTalk(o);
        return openGift(info, ['L', 'M', 'S'].filter(function (k) { return ST.boxes.indexOf(k) < 0; }), tr('last'), tr('pick2'));
      }
      o = talk(); o.d = (o.d % 4) + 1; saveTalk(o);
      say(tr('d' + o.d), info, 'low');
      return true;
    },
    fall: function (info) {
      if (!ST.ready || ST.period !== 'coin' || !ST.left || !(ST.left.santa > 0)) return;
      setTimeout(function () {   /* read where he actually lies a frame later (the layout may move the ledge) */
        var D = deco(), q = (D && D.santa && D.santa()) || info;
        var dir = (q.side != null ? q.side : info.side) < 0 ? 1 : -1;   /* toward the screen, away from the frame edge */
        var x = Math.max(22, Math.min(W() - 22, q.x + dir * 30 * (q.sc || 1)));
        spawnCoin('santa', x, Math.max(30, Math.min(H() - 22, q.y - 8)));
      }, 80);
    },
    pet: function (info) {
      var k = info.k; if (k !== 'cat' && k !== 'dog') return;
      if (!ST.ready || (ST.period !== 'coin' && ST.period !== 'gift') || !ST.left || !(ST.left[k] > 0)) return;
      var side = info.x < W() / 2 ? 1 : -1, x = Math.max(20, Math.min(W() - 20, info.x + side * 34 * (info.sc || 1)));
      spawnCoin(k, x, info.y - 10, ST.period === 'gift');
    }
  };

  function boot() {
    var D = deco();
    if (!D || !D.season) { if (++boot.n < 40) setTimeout(boot, 250); return; }
    if (!D.season() || !D.day()) return;   /* not in the season on this device / no Santa: nothing to do */
    window.__nkSantaHook = HOOK;
    loadState();
    setInterval(function () {
      var on = D.santaOn ? D.santaOn() : true;
      if (!on) { if (dlg) closeDlg(); if (coins.length) clearCoins(); }
      else if (dlg && !giftBusy && D.santaBox) { dlg._box = D.santaBox() || dlg._box; placeDlg(dlg._box); }
      if (on && !ST.ready && !stateP) loadState();
    }, 500);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { stateP = null; loadState(); } });
  }
  boot.n = 0;
  window.__nkSantaPt = { state: function () { return ST; }, reload: function () { stateP = null; return loadState(); }, spawn: spawnCoin, coins: function () { return coins; }, open: openGift, close: closeDlg, pick: function (k) { var b = dlg && dlg.querySelector('.bx.' + k); if (b) pickBox(k, b); return !!b; }, dlg: function () { return dlg; }, hook: HOOK, burst: burst, big: bigText, api: API, say: say, tr: tr };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
