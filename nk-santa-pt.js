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
    ja: { ask: 'あなたも欲しいですか？', pick: '好きな箱をえらんでね', L: '大', M: '中', S: '小', high: '大当たり！やったね！', mid: 'いいね！', low: 'ごめんね…ちょっとだけ', limit: '今日はおしまい。また明日ね！', err: '通信できませんでした（ポイントは増えていません）', demo: 'おためし表示（ポイントは増えません）', close: 'とじる', nTitle: 'お知らせ', nBody: '気付いた人だけ得をするPTゲットのチャンス', nUntil: '期間：12月25日まで', nOk: 'OK', r1: "さっきあげたから、もうもらえないよ", r2: "さっきあげたでしょ？もうないよ〜", r3: "うーん、さっきのでガマンしてね", r4: "ほんとにもうないんだってば！", last: "しょうがないなあ…これで最後だよ！", pick2: "残りの2つからえらんでね", d1: "もう本当にないよ！", d2: "ふくろはもう空っぽだよ", d3: "今日はもうおしまい！", d4: "ほらね、もう何も出てこないよ" },
    en: { ask: 'Would you like one too?', pick: 'Pick a box!', L: 'Big', M: 'Medium', S: 'Small', high: 'Jackpot! Hooray!', mid: 'Nice one!', low: 'Sorry… just a little', limit: "That's all for today. See you tomorrow!", err: "Couldn't connect (no points added)", demo: 'Preview only (no points)', close: 'Close', nTitle: 'Notice', nBody: 'A chance to get PT — only for those who notice!', nUntil: 'Period: until December 25', nOk: 'OK', r1: "I just gave you one, so no more!", r2: "Didn't I just give you one? All gone~", r3: "Hmm, please be happy with that one", r4: "Really, there's none left!", last: "Oh, all right… this is the last one!", pick2: "Pick one of the last two", d1: "There really are no more!", d2: "My sack is empty now", d3: "That's all for today!", d4: "See? Nothing more comes out" },
    'zh-Hans': { ask: '你也想要吗？', pick: '选一个盒子吧', L: '大', M: '中', S: '小', high: '大奖！太棒了！', mid: '不错哦！', low: '抱歉…只有一点点', limit: '今天到此为止，明天见！', err: '无法连接（未增加积分）', demo: '试看（不加积分）', close: '关闭', nTitle: '公告', nBody: '只有发现的人才能获得PT的机会', nUntil: '期间：至12月25日', nOk: '确定', r1: "刚才已经给过你了，不能再给啦", r2: "刚才不是给过了吗？没有啦～", r3: "嗯…就先满足于刚才那个吧", r4: "真的已经没有了啦！", last: "真拿你没办法…这是最后一个了！", pick2: "从剩下的两个里选吧", d1: "真的一个都没有了！", d2: "袋子已经空空的了", d3: "今天就到这里啦！", d4: "你看，什么都拿不出来了" },
    'zh-Hant': { ask: '你也想要嗎？', pick: '選一個盒子吧', L: '大', M: '中', S: '小', high: '大獎！太棒了！', mid: '不錯喔！', low: '抱歉…只有一點點', limit: '今天到此為止，明天見！', err: '無法連線（未增加點數）', demo: '試看（不加點數）', close: '關閉', nTitle: '公告', nBody: '只有發現的人才能獲得PT的機會', nUntil: '期間：至12月25日', nOk: '確定', r1: "剛才已經給過你了，不能再給囉", r2: "剛才不是給過了嗎？沒有囉～", r3: "嗯…就先滿足於剛才那個吧", r4: "真的已經沒有了啦！", last: "真拿你沒辦法…這是最後一個了！", pick2: "從剩下的兩個裡選吧", d1: "真的一個都沒有了！", d2: "袋子已經空空的了", d3: "今天就到這裡囉！", d4: "你看，什麼都拿不出來了" },
    ko: { ask: '당신도 갖고 싶나요?', pick: '상자를 골라 주세요', L: '대', M: '중', S: '소', high: '대박! 해냈다!', mid: '좋아요!', low: '미안… 조금뿐이야', limit: '오늘은 끝! 내일 또 만나요!', err: '연결할 수 없습니다(포인트 없음)', demo: '미리보기(포인트 없음)', close: '닫기', nTitle: '알림', nBody: '알아챈 사람만 PT를 얻을 기회예요', nUntil: '기간: 12월 25일까지', nOk: '확인', r1: "방금 줬으니까 더는 안 돼", r2: "방금 줬잖아? 이제 없어~", r3: "음, 아까 그걸로 참아 줘", r4: "정말 이제 없다니까!", last: "어쩔 수 없네… 이게 마지막이야!", pick2: "남은 두 개 중에서 골라 줘", d1: "이제 정말 없어!", d2: "자루가 텅 비었어", d3: "오늘은 이제 끝!", d4: "봐, 이제 아무것도 안 나와" },
    es: { ask: '¿Tú también quieres uno?', pick: '¡Elige una caja!', L: 'Grande', M: 'Mediana', S: 'Pequeña', high: '¡Premio gordo! ¡Bien!', mid: '¡Genial!', low: 'Lo siento… solo un poco', limit: '¡Eso es todo por hoy! ¡Hasta mañana!', err: 'Sin conexión (no se sumaron puntos)', demo: 'Solo vista previa (sin puntos)', close: 'Cerrar', nTitle: 'Aviso', nBody: 'Una oportunidad de conseguir PT, solo para quienes se den cuenta', nUntil: 'Periodo: hasta el 25 de diciembre', nOk: 'OK', r1: "Ya te di uno, ¡no hay más!", r2: "¿No te acabo de dar uno? ¡Se acabaron!", r3: "Mmm, confórmate con ese", r4: "¡De verdad, ya no queda ninguno!", last: "Bueno, vale… ¡este es el último!", pick2: "Elige una de las dos que quedan", d1: "¡De verdad que no hay más!", d2: "Mi saco ya está vacío", d3: "¡Eso es todo por hoy!", d4: "¿Ves? Ya no sale nada" },
    pt: { ask: 'Você também quer um?', pick: 'Escolha uma caixa!', L: 'Grande', M: 'Média', S: 'Pequena', high: 'Prêmio máximo! Eba!', mid: 'Legal!', low: 'Desculpe… só um pouquinho', limit: 'Por hoje é só. Até amanhã!', err: 'Sem conexão (nenhum ponto)', demo: 'Só prévia (sem pontos)', close: 'Fechar', nTitle: 'Aviso', nBody: 'Uma chance de conseguir PT — só para quem perceber!', nUntil: 'Período: até 25 de dezembro', nOk: 'OK', r1: "Acabei de te dar um, não tem mais!", r2: "Eu não te dei um agora há pouco? Acabou~", r3: "Hmm, fique feliz com aquele", r4: "Sério, não sobrou nenhum!", last: "Tá bom… este é o último!", pick2: "Escolha uma das duas que sobraram", d1: "Não tem mais mesmo!", d2: "Meu saco está vazio", d3: "Por hoje é só!", d4: "Viu? Não sai mais nada" },
    fr: { ask: 'Tu en veux un aussi ?', pick: 'Choisis une boîte !', L: 'Grande', M: 'Moyenne', S: 'Petite', high: 'Jackpot ! Youpi !', mid: 'Bien joué !', low: 'Désolé… juste un peu', limit: "C'est tout pour aujourd'hui. À demain !", err: 'Connexion impossible (aucun point)', demo: 'Aperçu (sans points)', close: 'Fermer', nTitle: 'Annonce', nBody: "Une chance d'obtenir des PT — seulement pour ceux qui le remarquent !", nUntil: "Période : jusqu'au 25 décembre", nOk: 'OK', r1: "Je viens de t'en donner un, c'est fini !", r2: "Je ne t'en ai pas déjà donné un ? Plus rien~", r3: "Hmm, contente-toi de celui-là", r4: "Vraiment, il n'y en a plus !", last: "Bon, d'accord… c'est le dernier !", pick2: "Choisis parmi les deux qui restent", d1: "Il n'y en a vraiment plus !", d2: "Ma hotte est vide", d3: "C'est fini pour aujourd'hui !", d4: "Tu vois ? Plus rien ne sort" },
    de: { ask: 'Möchtest du auch eins?', pick: 'Wähl eine Schachtel!', L: 'Groß', M: 'Mittel', S: 'Klein', high: 'Hauptgewinn! Juhu!', mid: 'Super!', low: 'Sorry… nur ein bisschen', limit: 'Das war’s für heute. Bis morgen!', err: 'Keine Verbindung (keine Punkte)', demo: 'Nur Vorschau (keine Punkte)', close: 'Schließen', nTitle: 'Hinweis', nBody: 'Eine Chance, PT zu bekommen — nur für die, die es merken!', nUntil: 'Zeitraum: bis 25. Dezember', nOk: 'OK', r1: "Du hast gerade eins bekommen, mehr gibt's nicht!", r2: "Hab ich dir nicht gerade eins gegeben? Alle weg~", r3: "Hmm, freu dich über das von eben", r4: "Wirklich, es ist keins mehr da!", last: "Na gut… das ist das letzte!", pick2: "Wähl eine der zwei übrigen", d1: "Es gibt wirklich keine mehr!", d2: "Mein Sack ist jetzt leer", d3: "Für heute ist Schluss!", d4: "Siehst du? Da kommt nichts mehr" },
    it: { ask: 'Ne vuoi uno anche tu?', pick: 'Scegli una scatola!', L: 'Grande', M: 'Media', S: 'Piccola', high: 'Jackpot! Evviva!', mid: 'Ottimo!', low: 'Scusa… solo un pochino', limit: 'Per oggi è tutto. A domani!', err: 'Connessione non riuscita (nessun punto)', demo: 'Solo anteprima (niente punti)', close: 'Chiudi', nTitle: 'Avviso', nBody: 'Una possibilità di ottenere PT — solo per chi se ne accorge!', nUntil: 'Periodo: fino al 25 dicembre', nOk: 'OK', r1: "Te ne ho appena dato uno, basta!", r2: "Non te ne ho appena dato uno? Finiti~", r3: "Mmm, accontentati di quello", r4: "Davvero, non ne è rimasto nessuno!", last: "E va bene… questo è l'ultimo!", pick2: "Scegli tra le due rimaste", d1: "Non ce ne sono proprio più!", d2: "Il mio sacco è vuoto", d3: "Per oggi è tutto!", d4: "Visto? Non esce più niente" },
    ru: { ask: 'Хочешь тоже подарок?', pick: 'Выбери коробку!', L: 'Большая', M: 'Средняя', S: 'Маленькая', high: 'Джекпот! Ура!', mid: 'Отлично!', low: 'Прости… совсем чуть-чуть', limit: 'На сегодня всё. До завтра!', err: 'Нет связи (очки не начислены)', demo: 'Просмотр (без очков)', close: 'Закрыть', nTitle: 'Объявление', nBody: 'Шанс получить PT — только для тех, кто это заметил!', nUntil: 'Срок: до 25 декабря', nOk: 'OK', r1: "Я только что подарил, больше нельзя!", r2: "Я же только что дарил? Больше нет~", r3: "Хм, порадуйся тому подарку", r4: "Правда, больше ничего нет!", last: "Ладно уж… это последний!", pick2: "Выбери из двух оставшихся", d1: "Больше правда нет!", d2: "Мешок уже пуст", d3: "На сегодня всё!", d4: "Видишь? Больше ничего нет" },
    id: { ask: 'Kamu juga mau?', pick: 'Pilih satu kotak!', L: 'Besar', M: 'Sedang', S: 'Kecil', high: 'Jackpot! Hore!', mid: 'Mantap!', low: 'Maaf… cuma sedikit', limit: 'Cukup untuk hari ini. Sampai besok!', err: 'Gagal terhubung (poin tidak bertambah)', demo: 'Pratinjau (tanpa poin)', close: 'Tutup', nTitle: 'Pengumuman', nBody: 'Kesempatan mendapat PT — hanya untuk yang menyadari!', nUntil: 'Periode: sampai 25 Desember', nOk: 'OK', r1: "Tadi sudah kuberi, jadi tidak ada lagi!", r2: "Bukannya tadi sudah kuberi? Sudah habis~", r3: "Hmm, puaslah dengan yang tadi", r4: "Sungguh, sudah tidak ada lagi!", last: "Ya sudah… ini yang terakhir!", pick2: "Pilih dari dua yang tersisa", d1: "Benar-benar sudah habis!", d2: "Karungku sudah kosong", d3: "Cukup untuk hari ini!", d4: "Lihat? Tidak ada yang keluar lagi" },
    th: { ask: 'คุณก็อยากได้ไหม?', pick: 'เลือกกล่องเลย!', L: 'ใหญ่', M: 'กลาง', S: 'เล็ก', high: 'แจ็กพอต! เย้!', mid: 'เยี่ยม!', low: 'ขอโทษนะ… นิดเดียว', limit: 'วันนี้พอแค่นี้ พรุ่งนี้เจอกัน!', err: 'เชื่อมต่อไม่ได้ (ไม่ได้แต้ม)', demo: 'ตัวอย่าง (ไม่ได้แต้ม)', close: 'ปิด', nTitle: 'ประกาศ', nBody: 'โอกาสได้ PT สำหรับคนที่สังเกตเห็นเท่านั้น!', nUntil: 'ระยะเวลา: จนถึง 25 ธันวาคม', nOk: 'OK', r1: "เพิ่งให้ไปเมื่อกี้ เลยให้อีกไม่ได้นะ", r2: "เมื่อกี้ให้ไปแล้วไง? หมดแล้วน้า~", r3: "อืม… พอใจกับอันเมื่อกี้นะ", r4: "หมดจริงๆ แล้วนะ!", last: "ก็ได้ๆ… อันนี้อันสุดท้ายนะ!", pick2: "เลือกจากสองกล่องที่เหลือ", d1: "ไม่มีแล้วจริงๆ!", d2: "ถุงว่างเปล่าแล้ว", d3: "วันนี้พอแค่นี้!", d4: "เห็นไหม ไม่มีอะไรออกมาแล้ว" },
    vi: { ask: 'Bạn cũng muốn một món chứ?', pick: 'Chọn một hộp nhé!', L: 'Lớn', M: 'Vừa', S: 'Nhỏ', high: 'Trúng lớn! Tuyệt!', mid: 'Hay lắm!', low: 'Xin lỗi… chỉ chút xíu', limit: 'Hôm nay hết rồi. Hẹn mai nhé!', err: 'Không kết nối được (không cộng điểm)', demo: 'Xem thử (không có điểm)', close: 'Đóng', nTitle: 'Thông báo', nBody: 'Cơ hội nhận PT — chỉ dành cho người nhận ra!', nUntil: 'Thời hạn: đến ngày 25 tháng 12', nOk: 'OK', r1: "Vừa tặng rồi nên không có nữa đâu!", r2: "Chẳng phải vừa tặng rồi sao? Hết rồi~", r3: "Ừm, chịu khó với món lúc nãy nhé", r4: "Thật sự hết sạch rồi!", last: "Thôi được… đây là món cuối cùng!", pick2: "Chọn một trong hai hộp còn lại", d1: "Thật sự không còn nữa!", d2: "Túi quà trống rỗng rồi", d3: "Hôm nay hết rồi!", d4: "Thấy chưa? Chẳng còn gì nữa" },
    tr: { ask: 'Sen de ister misin?', pick: 'Bir kutu seç!', L: 'Büyük', M: 'Orta', S: 'Küçük', high: 'Büyük ikramiye! Yaşasın!', mid: 'Güzel!', low: 'Üzgünüm… azıcık', limit: 'Bugünlük bu kadar. Yarın görüşürüz!', err: 'Bağlanılamadı (puan eklenmedi)', demo: 'Sadece önizleme (puan yok)', close: 'Kapat', nTitle: 'Duyuru', nBody: 'PT kazanma şansı — yalnızca fark edenler için!', nUntil: "Süre: 25 Aralık'a kadar", nOk: 'Tamam', r1: "Az önce bir tane verdim, başka yok!", r2: "Az önce vermedim mi? Hepsi bitti~", r3: "Hmm, o hediyeyle yetin", r4: "Gerçekten hiç kalmadı!", last: "Peki peki… bu sonuncusu!", pick2: "Kalan iki kutudan birini seç", d1: "Gerçekten başka yok!", d2: "Çuvalım artık boş", d3: "Bugünlük bu kadar!", d4: "Gördün mü? Hiçbir şey çıkmıyor" },
    ar: { ask: 'هل تريد هدية أنت أيضًا؟', pick: 'اختر صندوقًا!', L: 'كبير', M: 'متوسط', S: 'صغير', high: 'الجائزة الكبرى! رائع!', mid: 'جميل!', low: 'آسف… القليل فقط', limit: 'هذا كل شيء اليوم. نراك غدًا!', err: 'تعذر الاتصال (لم تُضف نقاط)', demo: 'معاينة فقط (بدون نقاط)', close: 'إغلاق', nTitle: 'إشعار', nBody: 'فرصة للحصول على PT لمن يلاحظ فقط', nUntil: 'المدة: حتى ٢٥ ديسمبر', nOk: 'حسناً', r1: "أعطيتك واحدة للتو، لا مزيد!", r2: "ألم أعطك واحدة للتو؟ نفدت~", r3: "حسنًا، اكتفِ بتلك الهدية", r4: "حقًا، لم يتبقَّ شيء!", last: "حسنًا حسنًا… هذه الأخيرة!", pick2: "اختر من الصندوقين المتبقيين", d1: "حقًا لا يوجد المزيد!", d2: "كيسي فارغ الآن", d3: "هذا كل شيء اليوم!", d4: "أرأيت؟ لا شيء يخرج بعد الآن" },
    hi: { ask: 'क्या आपको भी चाहिए?', pick: 'एक डिब्बा चुनें!', L: 'बड़ा', M: 'मध्यम', S: 'छोटा', high: 'जैकपॉट! वाह!', mid: 'बढ़िया!', low: 'माफ़ करना… बस थोड़ा सा', limit: 'आज के लिए बस। कल मिलते हैं!', err: 'कनेक्ट नहीं हो सका (पॉइंट नहीं जुड़े)', demo: 'सिर्फ़ झलक (पॉइंट नहीं)', close: 'बंद करें', nTitle: 'सूचना', nBody: 'PT पाने का मौका — केवल उन लोगों के लिए जो ध्यान देंगे!', nUntil: 'अवधि: 25 दिसंबर तक', nOk: 'ठीक है', r1: "अभी तो दिया था, अब और नहीं!", r2: "अभी तो दिया था ना? सब खत्म~", r3: "हम्म, उसी से खुश रहो", r4: "सच में, अब कुछ नहीं बचा!", last: "ठीक है… यह आख़िरी है!", pick2: "बचे हुए दो में से चुनो", d1: "सच में अब और नहीं है!", d2: "मेरा थैला अब खाली है", d3: "आज के लिए बस!", d4: "देखा? अब कुछ नहीं निकलता" }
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
  function claim(kind, box, apply) {
    if (ST.demo) {
      if (!(ST.left[kind] > 0)) return Promise.resolve({ ok: false, error: 'limit' });
      if (kind === 'gift' && ST.boxes.indexOf(box) >= 0) return Promise.resolve({ ok: false, error: 'box' });
      ST.left[kind]--; if (kind === 'gift') ST.boxes.push(box);
      var R = DEMO_R[GAME], rg = kind === 'santa' ? R.santa : kind === 'gift' ? R.gift : (ST.period === 'gift' ? R.petGift : R.pet);
      var pt0 = rg[0] + Math.floor(Math.random() * (rg[1] - rg[0] + 1));
      if (window.__nkSantaDemoQ != null) pt0 = Math.round(rg[0] + (rg[1] - rg[0]) * window.__nkSantaDemoQ);
      var q0 = (pt0 - rg[0]) / Math.max(1, rg[1] - rg[0]);
      var pt = (kind !== 'gift' && q0 >= 0.9) ? pt0 * 3 : pt0;
      var dj = { ok: true, demo: true, pt: pt, q: q0, min: rg[0], max: rg[1], kind: kind, box: box };
      if (apply !== false) applyAward(dj);
      return Promise.resolve(dj);
    }
    if (typeof window.__nkAddPt !== 'function') return Promise.resolve({ ok: false, error: 'game' });
    return api('/claim', { game: GAME, id: pid(), kind: kind, box: box || undefined }).then(function (j) {
      if (j && j.left) ST.left = j.left;
      if (j && j.boxes) ST.boxes = j.boxes;
      if (j && j.ok && kind === 'gift' && ST.boxes.indexOf(box) < 0) ST.boxes.push(box);
      if (j) { j.kind = j.kind || kind; j.box = box; }
      if (j && j.ok && j.pt > 0 && apply !== false) applyAward(j);
      return j || { ok: false };
    });
  }
  function applyAward(j) {
    if (!j || !j.ok || !(j.pt > 0) || j._applied) return j;
    if (!j.demo && typeof window.__nkAddPt === 'function') {
      var total = null;
      try { total = window.__nkAddPt(j.pt); } catch (e) {}
      j.total = total;
      if (typeof total === 'number') j._from = total - j.pt;
    }
    j._applied = true;
    try { if (!j.demo && window.__nkVisitUi) window.__nkVisitUi('santa_pt', j.kind === 'gift' ? 'gift@' + (j.box || '') : (j.kind || ''), j.pt); } catch (e) {}
    return j;
  }
  function awardQ(j) {
    if (!j) return 0.5;
    var q = j.q, pt = j.pt, min = j.min, max = j.max;
    if (typeof q === 'number' && isFinite(q)) {
      if (q >= 0 && q <= 1) return q;
      if (q > 1) return 1;
    }
    if (typeof pt === 'number' && typeof min === 'number' && typeof max === 'number' && max > min) {
      if (pt > max) {
        var qq = (pt / 3 - min) / (max - min);
        if (qq >= 0.9) return Math.max(0, Math.min(1, qq));
      }
      return Math.max(0, Math.min(1, (pt - min) / (max - min)));
    }
    return 0.5;
  }
  function coinTier(q) {
    q = (typeof q === 'number') ? q : 0.5;
    return q >= 0.9 ? 'top' : (q >= 0.7 ? 'high' : (q >= 0.35 ? 'mid' : 'low'));
  }
  function coinSize(q) {
    q = (typeof q === 'number' && isFinite(q)) ? Math.max(0, Math.min(1, q)) : 0.5;
    var vis = Math.round(48 * 0.7 * (0.8 + 0.6 * q));
    var hw = Math.max(22, Math.round(vis / 2 + 6));
    return { vis: vis, hw: hw };
  }
  var TIER_R = { low: 24, mid: 28, high: 32, top: 36 };

  /* ---------- styles ---------- */
  var css = document.createElement('style');
  css.textContent = [
    '.xm-santa.nsp-coin,.xm-santa.nsp-dlg,.xm-santa.nsp-hit{pointer-events:auto}',
    '.xm-santa-hit{pointer-events:none!important}',
    '.nk-snow,.nk-pets,.xm-garland,.xm-cane,.xm-banner,.xm-hat,.xm-corner,.xm-glow,.title-scene,.title-moon{pointer-events:none!important}',
    '.nsp-hit{position:fixed;z-index:10001;pointer-events:auto;background:transparent;padding:0;border:0;margin:0;touch-action:manipulation;-webkit-tap-highlight-color:transparent}',
    '.nsp-santa-hit{z-index:10002;}',
    '.nsp-coin{position:fixed;z-index:10020;width:44px;height:44px;margin:-22px 0 0 -22px;padding:0;border:0;background:none;cursor:pointer;pointer-events:auto;-webkit-tap-highlight-color:transparent;touch-action:manipulation}',
    '.nsp-coin i{position:absolute;left:50%;top:50%;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff7b0 0 18%,#ffd84a 30%,#e8a81a 70%,#b87800 100%);box-shadow:0 0 0 2px #a86a00 inset,0 0 10px 3px rgba(255,214,80,.8);animation:nspSpin 1.1s linear infinite}',
    '.nsp-coin i:after{content:"★";position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:bold 22px/1 sans-serif;color:#a86a00}',
    '.nsp-coin.tier-low{width:44px;height:44px;margin:-22px 0 0 -22px}',
    '.nsp-coin.tier-low i{width:27px;height:27px;margin:-13.5px 0 0 -13.5px;background:radial-gradient(circle at 35% 30%,#f0d0a0 0 18%,#c47a3a 32%,#8a4a18 70%,#5a2e0c 100%);box-shadow:0 0 0 2px #5a2e0c inset,0 0 8px 2px rgba(180,100,40,.55)}',
    '.nsp-coin.tier-low i:after{font-size:11px;color:#6a3a10}',
    '.nsp-coin.tier-mid{width:44px;height:44px;margin:-22px 0 0 -22px}',
    '.nsp-coin.tier-mid i{width:34px;height:34px;margin:-17px 0 0 -17px;background:radial-gradient(circle at 35% 30%,#fff 0 16%,#e8eef4 30%,#9aa4b0 68%,#5a6570 100%);box-shadow:0 0 0 2px #5a6570 inset,0 0 9px 3px rgba(200,210,220,.8)}',
    '.nsp-coin.tier-mid i:after{font-size:15px;color:#4a5560}',
    '.nsp-coin.tier-high{width:45px;height:45px;margin:-22.5px 0 0 -22.5px}',
    '.nsp-coin.tier-high i{width:38px;height:38px;margin:-19px 0 0 -19px;background:radial-gradient(circle at 35% 30%,#fff7b0 0 18%,#ffd84a 30%,#e8a81a 70%,#b87800 100%);box-shadow:0 0 0 2px #a86a00 inset,0 0 12px 4px rgba(255,214,80,.9)}',
    '.nsp-coin.tier-high i:after{font-size:17px;color:#a86a00}',
    '.nsp-coin.tier-top{width:50px;height:50px;margin:-25px 0 0 -25px}',
    '.nsp-coin.tier-top i{width:43px;height:43px;margin:-21.5px 0 0 -21.5px;background:conic-gradient(#ff5a7a,#ffd23a,#5ae07a,#5ac8ff,#c07aff,#ff5a7a);box-shadow:0 0 0 2px #fff inset,0 0 13px 4px rgba(255,120,255,.55),0 0 22px 7px rgba(80,200,255,.4);animation:nspSpin 1.1s linear infinite,nspRainbow 1.2s linear infinite}',
    '.nsp-coin.tier-top i:after{font-size:20px;color:#fff;text-shadow:0 0 6px #000}',
    '@keyframes nspRainbow{0%{filter:hue-rotate(0deg) brightness(1.15)}100%{filter:hue-rotate(360deg) brightness(1.15)}}',
    '.nsp-coin.box i{border-radius:6px;animation:nspBob 1s ease-in-out infinite;background:linear-gradient(90deg,transparent 42%,#ffd23a 42% 58%,transparent 58%),linear-gradient(0deg,transparent 42%,#ffd23a 42% 58%,transparent 58%),#e23a4a;box-shadow:0 0 0 2px #8a1020 inset,0 0 12px 4px rgba(255,214,80,.7)}',
    '.nsp-coin.box i:after{content:""}',
    '.nsp-coin.box.tier-low i{background:linear-gradient(90deg,transparent 42%,#e8c090 42% 58%,transparent 58%),linear-gradient(0deg,transparent 42%,#e8c090 42% 58%,transparent 58%),#8a4a18;box-shadow:0 0 0 2px #5a2e0c inset,0 0 10px 3px rgba(180,100,40,.5);animation:nspBob 1s ease-in-out infinite}',
    '.nsp-coin.box.tier-mid i{background:linear-gradient(90deg,transparent 42%,#fff 42% 58%,transparent 58%),linear-gradient(0deg,transparent 42%,#fff 42% 58%,transparent 58%),#7a8490;box-shadow:0 0 0 2px #4a5560 inset,0 0 12px 4px rgba(200,210,220,.7);animation:nspBob 1s ease-in-out infinite}',
    '.nsp-coin.box.tier-high i{background:linear-gradient(90deg,transparent 42%,#ffd23a 42% 58%,transparent 58%),linear-gradient(0deg,transparent 42%,#ffd23a 42% 58%,transparent 58%),#e23a4a;box-shadow:0 0 0 2px #8a1020 inset,0 0 16px 5px rgba(255,214,80,.85);animation:nspBob 1s ease-in-out infinite}',
    '.nsp-coin.box.tier-top i{background:conic-gradient(#ff5a7a,#ffd23a,#5ae07a,#5ac8ff,#c07aff,#ff5a7a);box-shadow:0 0 0 2px #fff inset,0 0 18px 6px rgba(255,120,255,.55);animation:nspBob 1s ease-in-out infinite,nspRainbow 1.2s linear infinite}',
    '.nsp-coin.fade{transition:opacity .6s;opacity:0}',
    '@keyframes nspSpin{0%{transform:scaleX(1)}50%{transform:scaleX(.25)}100%{transform:scaleX(1)}}',
    '@keyframes nspBob{0%,100%{transform:translateY(0) rotate(-6deg)}50%{transform:translateY(-3px) rotate(6deg)}}',
    '.nsp-dlg{position:fixed;z-index:10030;box-sizing:border-box;width:min(300px,calc(100vw - 16px));padding:12px 12px 10px;border-radius:16px;background:#fffdf6;color:#3a1a10;border:3px solid #d92b2b;box-shadow:0 6px 24px rgba(0,0,0,.35),0 0 0 3px #fff inset;font:600 15px/1.35 system-ui,-apple-system,"Hiragino Sans","Noto Sans JP","Noto Sans",sans-serif;text-align:center;animation:nspPop .28s ease-out}',
    '.nsp-dlg .q{font-size:17px;font-weight:800;margin:0 26px 2px;overflow-wrap:anywhere}',
    '.nsp-dlg .p{font-size:12.5px;font-weight:600;color:#7a4a30;margin-bottom:8px;overflow-wrap:anywhere}',
    '.nsp-dlg .p.nsp-pt-num{margin:6px 0 2px;font-family:"Arial Black",Arial,"Helvetica Neue",system-ui,sans-serif;font-weight:900;font-variant-numeric:tabular-nums;font-feature-settings:"tnum" 1;font-size:clamp(26px,7.2vw,36px);line-height:1.1;letter-spacing:.02em;color:#1a0800;-webkit-text-fill-color:#1a0800;-webkit-text-stroke:0;paint-order:normal;text-shadow:none;overflow-wrap:normal}',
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
    '.nsp-tip{position:fixed;z-index:10030;box-sizing:border-box;max-width:min(260px,calc(100vw - 16px));padding:6px 10px;border-radius:12px;background:rgba(255,253,246,.96);color:#3a1a10;border:2px solid #d92b2b;font:700 13px/1.3 system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;text-align:center;pointer-events:none;animation:nspPop .2s ease-out;overflow-wrap:anywhere}',
    '.nsp-fx{position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:10025;pointer-events:none}',
    '.nsp-big{position:fixed;z-index:10035;left:50%;top:42%;transform:translate(-50%,-50%);pointer-events:none;font-size:clamp(36px,11vw,72px);line-height:1;white-space:nowrap;animation:nspBig 2.6s ease-out forwards}',
    '.nsp-big.small{font-size:clamp(28px,8vw,42px);-webkit-text-stroke:2.5px #140800;animation:nspSmall 1.5s ease-out forwards}',
    '@keyframes nspBig{0%{transform:translate(-50%,-50%) scale(.2) rotate(-12deg);opacity:0}12%{transform:translate(-50%,-50%) scale(1.25) rotate(4deg);opacity:1}22%{transform:translate(-50%,-50%) scale(1) rotate(0)}80%{transform:translate(-50%,-50%) scale(1.04);opacity:1}100%{transform:translate(-50%,-80%) scale(.7);opacity:0}}',
    '@keyframes nspSmall{0%{transform:translate(-50%,-50%) scale(.5);opacity:0}15%{transform:translate(-50%,-50%) scale(1.12);opacity:1}75%{opacity:1;transform:translate(-50%,-50%) scale(1)}100%{transform:translate(-50%,-80%) scale(.92);opacity:0}}',
    '.nsp-pulse{animation:nspPulse 1.4s ease-out}',
    '@keyframes nspPulse{0%{transform:scale(1);filter:none}15%{transform:scale(1.18);filter:drop-shadow(0 0 8px #ffd23a) brightness(1.4)}40%{transform:scale(.96)}60%{transform:scale(1.08);filter:drop-shadow(0 0 6px #ffd23a)}100%{transform:scale(1);filter:none}}',
    '.nsp-pt-pop{z-index:10035!important;pointer-events:none!important;animation:nspPtPop 2.05s ease-in-out;will-change:transform,filter;filter:drop-shadow(0 0 14px #ffd23a)}',
    '.nsp-pt-pop{position:fixed!important;right:auto!important;bottom:auto!important;margin:0!important;z-index:10035!important;pointer-events:none!important;box-sizing:border-box}',
    '.nsp-pt-pop.origin-tr{transform-origin:100% 0% !important}',
    '.nsp-pt-pop.origin-tl{transform-origin:0 0% !important}',
    '.nsp-pt-pop.origin-r{transform-origin:100% 50% !important}',
    '.nsp-pt-pop.origin-c{transform-origin:50% 50% !important}',
    '@keyframes nspPtPop{0%{transform:scale(1);filter:brightness(1) drop-shadow(0 0 0 #ffd23a)}8%{transform:scale(1.72);filter:brightness(1.65) saturate(1.35) drop-shadow(0 0 18px #ffe36a)}16%{transform:scale(1.38)}32%{transform:scale(1.62);filter:brightness(1.7) saturate(1.4) drop-shadow(0 0 22px #ffd23a)}50%{transform:scale(1.45)}78%{transform:scale(1.5);filter:brightness(1.45) drop-shadow(0 0 14px #ffe36a)}100%{transform:scale(1);filter:none}}',
    '@media (min-width:800px){.nsp-pt-pop{animation-name:nspPtPopWide}}',
    '@keyframes nspPtPopWide{0%{transform:scale(1);filter:brightness(1)}8%{transform:scale(1.42);filter:brightness(1.5) drop-shadow(0 0 16px #ffe36a)}16%{transform:scale(1.22)}32%{transform:scale(1.38);filter:brightness(1.55) drop-shadow(0 0 18px #ffd23a)}78%{transform:scale(1.28)}100%{transform:scale(1);filter:none}}',
    '.nsp-pt-plus,.nsp-big{font-family:"Arial Black",Arial,"Helvetica Neue",system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;font-weight:900;font-style:normal;font-variant-numeric:tabular-nums;font-feature-settings:"tnum" 1;letter-spacing:.03em;color:#fffef4;-webkit-text-fill-color:#fffef4;-webkit-text-stroke:3px #140800;paint-order:stroke fill;text-shadow:0 1px 0 #000,0 3px 0 #0a0500,0 0 10px rgba(255,230,120,.9),0 0 22px rgba(255,180,40,.7);background:none}',
    '.nsp-pt-plus{position:fixed;z-index:10036;pointer-events:none;box-sizing:border-box;max-width:calc(100vw - 16px);padding:4px 6px;font-size:clamp(30px,9vw,48px);line-height:1.05;white-space:nowrap;overflow:visible;animation:nspPtPlus 2.05s ease-out forwards}',
    '@keyframes nspPtPlus{0%{transform:scale(.4);opacity:0}12%{transform:scale(1.18);opacity:1}78%{opacity:1;transform:scale(1)}100%{opacity:0;transform:scale(.88) translateY(-10px)}}',
    '.nsp-pt-halo{position:fixed;z-index:10025;pointer-events:none;border-radius:50%;background:radial-gradient(circle,rgba(255,220,80,.7) 0 28%,rgba(255,180,40,.2) 55%,transparent 70%);animation:nspPtHalo 2.05s ease-out forwards}',
    '@keyframes nspPtHalo{0%{transform:scale(.4);opacity:0}12%{transform:scale(1);opacity:1}80%{opacity:.85}100%{transform:scale(1.15);opacity:0}}',
    '.nsp-notice-dim{position:fixed;inset:0;z-index:10038;background:rgba(18,6,8,.52);pointer-events:auto;display:flex;align-items:center;justify-content:center;padding:18px;box-sizing:border-box}',
    '.nsp-notice{position:relative;left:auto;top:auto;z-index:10040;box-sizing:border-box;width:min(340px,calc(100vw - 36px));max-width:100%;max-height:calc(100dvh - 36px);max-height:calc(100vh - 36px);overflow:visible;padding:12px 10px 10px;border:0;border-radius:22px;background:repeating-linear-gradient(-45deg,#c41e1e 0 7px,#fffaf2 7px 14px);color:#3a1a10;box-shadow:0 0 0 2px #fff,0 0 0 5px #e8c14a,0 0 0 7px #1e7a38,0 10px 32px rgba(0,0,0,.45),0 0 22px rgba(255,210,80,.55),0 0 40px rgba(210,40,40,.22);font:600 15px/1.4 system-ui,-apple-system,"Hiragino Sans","Noto Sans JP","Noto Sans Arabic","Noto Sans",sans-serif;text-align:center;animation:nspPop .28s ease-out}',
    '.nsp-notice .card{position:relative;box-sizing:border-box;max-height:calc(100dvh - 60px);max-height:calc(100vh - 60px);overflow:auto;padding:20px 14px 14px;border-radius:14px;background:linear-gradient(180deg,#fffef8 0%,#fff4e4 100%);box-shadow:0 0 0 2px #fff inset,0 0 0 3px rgba(232,193,74,.7),inset 0 0 18px rgba(255,230,160,.35)}',
    '.nsp-notice .bow{position:absolute;left:50%;top:0;width:56px;height:30px;margin-left:-28px;z-index:5;pointer-events:none}',
    '.nsp-notice .bow svg{display:block;width:56px;height:30px}',
    '.nsp-notice .holly{position:absolute;width:34px;height:34px;z-index:4;pointer-events:none}',
    '.nsp-notice .holly svg{display:block;width:34px;height:34px}',
    '.nsp-notice .holly.tl{left:0;top:0}',
    '.nsp-notice .holly.tr{right:0;top:0;transform:scaleX(-1)}',
    '.nsp-notice .holly.bl{left:0;bottom:0;transform:scaleY(-1)}',
    '.nsp-notice .holly.br{right:0;bottom:0;transform:scale(-1)}',
    '.nsp-notice .bells{position:absolute;left:16px;right:16px;bottom:0;height:20px;display:flex;justify-content:space-between;z-index:4;pointer-events:none}',
    '.nsp-notice .bells svg{display:block}',
    '.nsp-notice .lights{position:absolute;left:34px;right:34px;top:3px;height:14px;z-index:3;pointer-events:none}',
    '.nsp-notice .lights .cord{position:absolute;left:0;right:0;top:5px;height:8px;width:100%;display:block}',
    '.nsp-notice .lights span{position:absolute;top:1px;width:8px;height:8px;margin-left:-4px;border-radius:50%;box-shadow:0 2px 0 #3a2010,0 0 6px currentColor;animation:nspTwinkle 1.15s ease-in-out infinite}',
    '.nsp-notice .lights span:nth-child(2){left:4%;color:#ff4d4d;background:#ff4d4d;animation-delay:0s}',
    '.nsp-notice .lights span:nth-child(3){left:20%;color:#ffe44d;background:#ffe44d;animation-delay:.15s}',
    '.nsp-notice .lights span:nth-child(4){left:36%;color:#3dcc66;background:#3dcc66;animation-delay:.3s}',
    '.nsp-notice .lights span:nth-child(5){left:52%;color:#ff4d4d;background:#ff4d4d;animation-delay:.45s}',
    '.nsp-notice .lights span:nth-child(6){left:68%;color:#6ec8ff;background:#6ec8ff;animation-delay:.6s}',
    '.nsp-notice .lights span:nth-child(7){left:84%;color:#ffe44d;background:#ffe44d;animation-delay:.75s}',
    '.nsp-notice .lights span:nth-child(8){left:96%;color:#3dcc66;background:#3dcc66;animation-delay:.9s}',
    '@keyframes nspTwinkle{0%,100%{opacity:.4;transform:scale(.82)}50%{opacity:1;transform:scale(1.18)}}',
    '.nsp-notice .snow{position:absolute;left:8px;right:8px;top:9px;height:16px;z-index:2;pointer-events:none;background:radial-gradient(circle at 6% 100%,#fff 0 6px,transparent 7px),radial-gradient(circle at 18% 110%,#fff8f0 0 5px,transparent 6px),radial-gradient(circle at 31% 100%,#fff 0 7px,transparent 8px),radial-gradient(circle at 46% 112%,#fff 0 5px,transparent 6px),radial-gradient(circle at 60% 100%,#fff8f0 0 6px,transparent 7px),radial-gradient(circle at 75% 110%,#fff 0 5px,transparent 6px),radial-gradient(circle at 88% 100%,#fff 0 7px,transparent 8px),radial-gradient(circle at 97% 110%,#fff8f0 0 4px,transparent 5px)}',
    '.nsp-notice .kicker{display:inline-block;margin:2px 28px 8px;padding:3px 12px;border-radius:999px;background:#d92b2b;color:#fffbe8;font-size:clamp(11px,3.4vw,13px);font-weight:800;letter-spacing:.06em;overflow-wrap:anywhere;box-shadow:0 0 0 2px #e8c14a}',
    '.nsp-notice .body{font-size:clamp(15px,4.5vw,20px);font-weight:800;margin:2px 6px 10px;overflow-wrap:break-word;word-break:normal;line-height:1.35}',
    '.nsp-notice .until{font-size:clamp(12px,3.6vw,15px);font-weight:700;color:#a03020;margin:0 6px 14px;overflow-wrap:anywhere}',
    '.nsp-notice .ok{display:block;width:100%;max-width:220px;margin:0 auto;padding:10px 16px;border:0;border-radius:999px;background:linear-gradient(180deg,#e23a3a,#c41e1e);color:#fffbe8;font:800 16px/1.2 inherit;font-family:inherit;cursor:pointer;touch-action:manipulation;min-height:44px;box-shadow:0 0 0 2px #e8c14a,0 3px 0 #8a1414}',
    '.nsp-notice .ok:active{transform:scale(.97);filter:brightness(.95)}',
    '.nsp-notice .card>.x{top:6px;right:6px}'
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
      p = parts[i]; p.t += dt;
      if (p.typ === 'fly') {
        if (p.t < 0) continue;
        if (p.t >= p.life) { parts.splice(i, 1); continue; }
        k = p.t / p.life; k = 1 - Math.pow(1 - k, 2);
        p.x = p.x0 + (p.x1 - p.x0) * k;
        p.y = p.y0 + (p.y1 - p.y0) * k - Math.sin(Math.PI * k) * 90;
        c.globalAlpha = k < 0.12 ? k / 0.12 : (k > 0.85 ? (1 - k) / 0.15 : 1);
        var fSx = Math.abs(Math.cos(p.t * 10 + p.sp));
        c.fillStyle = '#e8a81a'; c.beginPath(); c.ellipse(p.x, p.y, p.r * Math.max(0.2, fSx), p.r, 0, 0, 6.2832); c.fill();
        c.fillStyle = '#ffe36a'; c.beginPath(); c.ellipse(p.x, p.y, p.r * 0.7 * Math.max(0.2, fSx), p.r * 0.7, 0, 0, 6.2832); c.fill();
        continue;
      }
      if (p.t >= p.life) { parts.splice(i, 1); continue; }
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
  function trailSpark(x, y) {
    var cols = ['#fff7c8', '#ffd23a', '#fff', '#7ae0ff', '#ff8ad0'];
    parts.push({ x: x + (Math.random() - 0.5) * 10, y: y + (Math.random() - 0.5) * 10, vx: (Math.random() - 0.5) * 50, vy: -30 - Math.random() * 50, r: 2 + Math.random() * 2.8, life: 0.28 + Math.random() * 0.2, t: 0, coin: Math.random() < 0.35, col: cols[(Math.random() * cols.length) | 0], sp: Math.random() * 10 });
    fxStart();
  }
  function flyTo(x0, y0, x1, y1, n) {
    var i;
    for (i = 0; i < n; i++) {
      parts.push({ typ: 'fly', x: x0, y: y0, x0: x0 + (Math.random() - 0.5) * 18, y0: y0 + (Math.random() - 0.5) * 18, x1: x1 + (Math.random() - 0.5) * 12, y1: y1 + (Math.random() - 0.5) * 10, t: -i * 0.045, life: 0.85 + Math.random() * 0.3, r: 5 + Math.random() * 3.5, coin: true, col: '#ffd23a', sp: Math.random() * 10 });
    }
    fxStart();
  }
  /* the game's own PT display counts up from the old total to the new one */
  function countPt(from, to, ms) {
    if (!PT_SEL) return;
    var L = document.querySelectorAll(PT_SEL), t0 = performance.now();
    function put(v) {
      var nodes = [], i;
      for (i = 0; i < L.length; i++) nodes.push(L[i]);
      var extra = document.querySelectorAll('.nsp-pt-pop');
      for (i = 0; i < extra.length; i++) nodes.push(extra[i]);
      for (i = 0; i < nodes.length; i++) {
        var e = nodes[i], tx = e.textContent, re = /[0-9][0-9,.\u00a0\u202f ]*[0-9]|[0-9]/g, m, last = null;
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
  function showPtGain(j, srcX, srcY) {
    var gain = Math.max(0, Math.floor(Number(j && j.pt) || 0)), total = j && j.total, from = (j && j._from != null) ? j._from : ((typeof total === 'number') ? total - gain : null);
    if (from != null && typeof total === 'number') countPt(from, total, 1900);
    popBadge(gain, srcX, srcY, !!(j && j.demo));
  }
  function popBadge(gain, srcX, srcY, demo) {
    if (!PT_SEL || !gain) return;
    var el = document.querySelector(PT_SEL);
    if (!el || el.offsetParent === null) return;
    var r = el.getBoundingClientRect(), cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
    var ox = '50%', oy = '50%', share = el.parentElement && el.parentElement.querySelector('.share-btn,[data-share-btn]');
    if (r.right > W() * 0.62) { ox = '100%'; oy = (r.top < 110) ? '0%' : '50%'; }
    else if (r.left < W() * 0.38) { ox = '0%'; oy = (r.top < 110) ? '0%' : '50%'; }
    if (share) {
      var sr = share.getBoundingClientRect();
      var nearY = !(sr.bottom < r.top - 8 || sr.top > r.bottom + 8);
      if (nearY && sr.left >= r.right - 12) { ox = '100%'; oy = '50%'; }
    }
    var originCls = (ox === '100%' && oy === '0%') ? 'origin-tr' : (ox === '0%' && oy === '0%') ? 'origin-tl' : (ox === '100%') ? 'origin-r' : 'origin-c';
    var oldClone = document.querySelector('.nsp-pt-pop');
    if (oldClone && oldClone.parentNode) oldClone.parentNode.removeChild(oldClone);
    var clone = el.cloneNode(true);
    clone.removeAttribute('id');
    clone.classList.add('nsp-pt-pop', 'xm-santa', originCls);
    clone.setAttribute('aria-hidden', 'true');
    var peak = W() >= 800 ? 1.46 : 1.75, oxp = (ox === '100%') ? r.width : (ox === '0%' ? 0 : r.width / 2), oyp = (oy === '0%') ? 0 : (oy === '100%' ? r.height : r.height / 2);
    var cl = r.left, ct = r.top, sl, sr, st, sb;
    sl = cl + oxp - oxp * peak; sr = cl + oxp + (r.width - oxp) * peak;
    st = ct + oyp - oyp * peak; sb = ct + oyp + (r.height - oyp) * peak;
    if (sl < 2) cl += 2 - sl;
    if (sr > W() - 2) cl -= sr - (W() - 2);
    if (st < 2) ct += 2 - st;
    if (sb > H() - 2) ct -= sb - (H() - 2);
    clone.style.position = 'fixed';
    clone.style.left = cl + 'px';
    clone.style.top = ct + 'px';
    clone.style.width = r.width + 'px';
    clone.style.height = r.height + 'px';
    clone.style.right = 'auto';
    clone.style.bottom = 'auto';
    clone.style.margin = '0';
    clone.style.transformOrigin = ox + ' ' + oy;
    clone.style.pointerEvents = 'none';
    clone.style.zIndex = '10035';
    document.body.appendChild(clone);
    el.style.opacity = '0';
    var halo = nodeOf('div', 'xm-santa nsp-pt-halo'), hs = Math.max(120, Math.max(r.width, r.height) * 3.2);
    halo.style.width = hs + 'px'; halo.style.height = hs + 'px';
    halo.style.left = (cx - hs / 2) + 'px'; halo.style.top = (cy - hs / 2) + 'px';
    document.body.appendChild(halo);
    var plus = nodeOf('div', 'xm-santa nsp-pt-plus');
    plus.textContent = '+' + fmt(gain) + ' ' + UNIT + (demo ? ' *' : '');
    plus.setAttribute('dir', 'auto');
    document.body.appendChild(plus);
    var pw = plus.offsetWidth, ph = plus.offsetHeight, px, py, peak = 1.22, needW = Math.ceil(pw * peak) + 6, needH = Math.ceil(ph * peak) + 4;
    function overlap(x, y) { return x < r.right + 4 && x + needW > r.left - 4 && y < r.bottom + 4 && y + needH > r.top - 4; }
    if (ox === '100%') {
      px = r.left - needW; py = r.top + (r.height - ph) / 2;
      if (px < 8 || overlap(px, py)) { px = Math.max(8, Math.min(W() - needW - 8, r.right - needW)); py = r.bottom + 12; }
    } else {
      px = cx - needW / 2; py = r.top - needH - 8;
      if (py < 8 || overlap(px, py)) py = r.bottom + 12;
    }
    var inset = 16;
    px = Math.max(inset, Math.min(W() - needW - inset, px));
    py = Math.max(inset, Math.min(H() - needH - inset, py));
    if (overlap(px, py)) { py = Math.min(H() - needH - inset, r.bottom + 12); px = Math.max(inset, Math.min(W() - needW - inset, r.left)); }
    plus.style.left = px + 'px'; plus.style.top = py + 'px';
    if (srcX != null && srcY != null) flyTo(srcX, srcY, cx, cy, 14);
    else flyTo(cx, Math.min(H() - 20, cy + 80), cx, cy, 10);
    setTimeout(function () { burst(cx, cy, 40, false); }, 1900);
    setTimeout(function () {
      if (clone.parentNode) clone.parentNode.removeChild(clone);
      el.style.opacity = '';
      if (plus.parentNode) plus.parentNode.removeChild(plus);
      if (halo.parentNode) halo.parentNode.removeChild(halo);
    }, 2150);
  }
  function bigText(pt, small, x, y, demo) {
    var b = nodeOf('div', 'xm-santa nsp-big' + (small ? ' small' : ''));
    b.setAttribute('aria-live', 'polite');
    document.body.appendChild(b);
    function place() {
      if (!(small && x != null)) return;
      var w = b.offsetWidth || 80, h = b.offsetHeight || 40, pad = 16;
      b.style.left = Math.max(w / 2 + pad, Math.min(W() - w / 2 - pad, x)) + 'px';
      b.style.top = Math.max(h / 2 + pad, Math.min(H() - h / 2 - pad, y)) + 'px';
    }
    var t0 = performance.now(), dur = small ? 500 : 1300;
    b.textContent = '+' + fmt(pt) + ' ' + UNIT + (demo ? ' *' : '');
    place();
    (function step() {
      var u = Math.min(1, (performance.now() - t0) / dur), e = 1 - Math.pow(1 - u, 3);
      b.textContent = '+' + fmt(Math.round(pt * e)) + ' ' + UNIT + (demo && u >= 1 ? ' *' : '');
      if (u === 0) place();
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

  /* ---------- clear of menu buttons / min 44px hit ---------- */
  var BTN_SEL = 'button,a,input,select,textarea,label,summary,[role=button],[onclick],.nk-lang-wrap,.nk-lang-btn,.nk-lang-list,.menu-btn,.btn,.uibtn,.mini,.hub-link,.share-btn';
  /* Also treat whole clickable panels as blocked (CPU対戦ブロック、menu-panel、ハウスの btn-col など)。ボタン本体だけだと見出しのすぐ上が空扱いになり、コインが「普通レベル」にかぶる。 */
  var PANEL_SEL = '.cpu-diff-block,#com-rank-panel,.com-rank-panel,.menu-panel,.menu-footer,.hub-row,.btn-col,.title-lv,.title-points-row';
  var MIN_HIT = 44, HIT_R = MIN_HIT / 2, VIEW_M = 8;
  function viewRect() {
    var vv = window.visualViewport;
    var w = Math.max(1, (vv && vv.width) || window.innerWidth || (document.documentElement && document.documentElement.clientWidth) || 320);
    var h = Math.max(1, (vv && vv.height) || window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 480);
    var x = (vv && isFinite(vv.offsetLeft)) ? vv.offsetLeft : 0;
    var y = (vv && isFinite(vv.offsetTop)) ? vv.offsetTop : 0;
    return { x: x, y: y, w: w, h: h, r: x + w, b: y + h };
  }
  function clampCoinXY(x, y, hw, vis) {
    var v = viewRect(), rad = Math.max(hw || HIT_R, (vis || 0) / 2), m = VIEW_M;
    var minX = v.x + m + rad, maxX = v.r - m - rad, minY = v.y + m + rad, maxY = v.b - m - rad;
    if (minX > maxX) x = (v.x + v.r) / 2; else x = Math.max(minX, Math.min(maxX, x));
    if (minY > maxY) y = (v.y + v.b) / 2; else y = Math.max(minY, Math.min(maxY, y));
    return { x: x, y: y };
  }
  function isMenuBtn(el) {
    if (!el || !el.closest) return false;
    if (el.closest('.xm-santa,.nsp-hit,.nsp-coin,.nsp-dlg,.nsp-tip,.nsp-fx,.nsp-big,.xm-hat,.nsp-notice-dim')) return false;
    return !!el.closest(BTN_SEL);
  }
  function menuBoxes(btnsOnly) {
    var out = [], L, i, e, r, st, sel = btnsOnly ? BTN_SEL : (BTN_SEL + ',' + PANEL_SEL);
    try { L = document.querySelectorAll(sel); } catch (err) { return out; }
    for (i = 0; i < L.length; i++) {
      e = L[i];
      if (e.closest && e.closest('.xm-santa,.nsp-hit,.nsp-coin,.nsp-dlg,.xm-hat,.nsp-notice-dim')) continue;
      if (e.classList && e.classList.contains('nk-lang-list') && !e.classList.contains('open')) continue;
      st = getComputedStyle(e);
      if (st.display === 'none' || st.visibility === 'hidden' || st.pointerEvents === 'none' || +st.opacity === 0) continue;
      r = e.getBoundingClientRect();
      var vv = viewRect();
      if (r.width < 8 || r.height < 8 || r.bottom < vv.y || r.top > vv.b || r.right < vv.x || r.left > vv.r) continue;
      out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, name: e.id || e.className || e.tagName });
    }
    return out;
  }
  function coinBoxes(except) {
    var out = [], i, c, hw, x, y;
    for (i = 0; i < coins.length; i++) {
      c = coins[i];
      if (!c || c === except || c.pending || (except && c.el && except.el && c.el === except.el)) continue;
      hw = c.hw || HIT_R;
      x = (c.landed ? c.x : (c.x1 || c.x));
      y = (c.landed ? c.y : (c.y1 || c.y));
      if (x == null || y == null) continue;
      out.push({ left: x - hw, top: y - hw, right: x + hw, bottom: y + hw, name: 'coin:' + (c.kind || '') });
    }
    return out;
  }
  function boxHits(x1, y1, x2, y2, boxes, pad) {
    pad = pad == null ? 3 : pad;
    var i, b;
    for (i = 0; i < boxes.length; i++) {
      b = boxes[i];
      if (x1 < b.right + pad && x2 > b.left - pad && y1 < b.bottom + pad && y2 > b.top - pad) return b;
    }
    return null;
  }
  function placeClear(x, y, hw, preferDir, btnsOnly, except) {
    hw = hw || HIT_R;
    var boxes = menuBoxes(!!btnsOnly).concat(coinBoxes(except)), v = viewRect(), ww = v.w, hh = v.h;
    function clamp(px, py) {
      return clampCoinXY(px, py, hw);
    }
    function ok(px, py) {
      var p = clamp(px, py);
      return boxHits(p.x - hw, p.y - hw, p.x + hw, p.y + hw, boxes, 3) ? null : p;
    }
    var p = ok(x, y), i, j, d = preferDir || -1, dirs = [[d, 0], [d, -1], [d, 1], [0, -1], [0, 1], [-d, 0], [-d, -1], [-d, 1]];
    if (p) return p;
    for (i = 6; i <= 260; i += 6) {
      for (j = 0; j < dirs.length; j++) {
        p = ok(x + dirs[j][0] * i, y + dirs[j][1] * i);
        if (p) return p;
      }
    }
    var best = null, bestD = 1e9, gx, gy, dd;
    for (gy = v.y + hw + VIEW_M; gy <= v.b - hw - VIEW_M; gy += 10) {
      for (gx = v.x + hw + VIEW_M; gx <= v.r - hw - VIEW_M; gx += 10) {
        p = ok(gx, gy);
        if (!p) continue;
        dd = Math.abs(gx - x) + Math.abs(gy - y) * 0.8 + (d < 0 ? (gx - v.x) : (v.r - gx)) * 0.2;
        if (dd < bestD) { bestD = dd; best = p; }
      }
    }
    return best || null;
  }
  function fitCoinEl(b, hw, vis) {
    vis = vis || Math.max(26, Math.round(hw * 2 - 12));
    b.style.width = (hw * 2) + 'px';
    b.style.height = (hw * 2) + 'px';
    b.style.margin = (-hw) + 'px 0 0 ' + (-hw) + 'px';
    var iel = b.querySelector('i');
    if (iel) {
      iel.style.width = vis + 'px';
      iel.style.height = vis + 'px';
      iel.style.margin = (-vis / 2) + 'px 0 0 ' + (-vis / 2) + 'px';
    }
  }
  function forwardBtn(under) {
    var btn = under && under.closest && under.closest(BTN_SEL);
    if (!btn || btn.closest('.xm-santa,.nsp-hit,.nsp-coin,.nsp-dlg,.nsp-notice-dim')) return;
    setTimeout(function () { try { btn.click(); } catch (err) {} }, 0);
  }
  function guardPointer(el, onOk) {
    el.addEventListener('pointerdown', function (e) {
      el.style.pointerEvents = 'none';
      var under = document.elementFromPoint(e.clientX, e.clientY);
      el.style.pointerEvents = 'auto';
      /* 上の段の中央にいるサンタは紹介バナー（リンク）の上に重なるので、サンタのタップはバナーより優先する（言語ボタンなどはこれまでどおり優先） */
      if (isMenuBtn(under) && !(el.classList.contains('nsp-santa-hit') && under.closest && under.closest('.nk-feat') && !(under.closest('.nk-lang-wrap,.nk-lang-btn,.nk-lang-list')))) {
        e.preventDefault();
        e.stopImmediatePropagation();
        forwardBtn(under);
        return;
      }
      if (onOk) onOk(e);
    }, true);
  }
  var santaPad = null, petPads = { cat: null, dog: null }, padRaf = 0;
  function mkPad(cls) {
    var e = nodeOf('div', 'xm-santa nsp-hit ' + cls);
    e.setAttribute('aria-hidden', 'true');
    document.body.appendChild(e);
    return e;
  }
  function setPad(el, l, t, r, b, on) {
    if (!on || r - l < 8 || b - t < 8) { el.style.display = 'none'; return; }
    el.style.display = '';
    el.style.left = l + 'px'; el.style.top = t + 'px';
    el.style.width = (r - l) + 'px'; el.style.height = (b - t) + 'px';
  }
  function inflateBox(b, side) {
    var w = Math.max(MIN_HIT, b.right - b.left), h = Math.max(MIN_HIT, b.bottom - b.top), l, r, t, bot, cx = (b.left + b.right) / 2, cy = (b.top + b.bottom) / 2;
    if (side < 0) { r = Math.max(b.right, b.left + 4); l = r - w; if (l < 2) { l = 2; r = Math.min(W() - 2, l + w); } }
    else { l = Math.min(b.left, b.right - 4); r = l + w; if (r > W() - 2) { r = W() - 2; l = Math.max(2, r - w); } }
    t = cy - h / 2; bot = t + h;
    if (t < 2) { t = 2; bot = Math.min(H() - 2, t + h); }
    if (bot > H() - 2) { bot = H() - 2; t = Math.max(2, bot - h); }
    return { left: l, top: t, right: r, bottom: bot };
  }
  function syncPads() {
    padRaf = requestAnimationFrame(syncPads);
    var D = deco(), orig = document.querySelector('.xm-santa-hit'), b, q, on, box, P, k, p, sc, cx, top, w, h, feet;
    if (!santaPad) {
      santaPad = mkPad('nsp-santa-hit');
      guardPointer(santaPad, function (e) {
        e.preventDefault(); e.stopPropagation();
        if (!orig || orig.style.display === 'none') return;
        var pe = orig.style.pointerEvents;
        orig.style.pointerEvents = 'auto';
        orig.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId || 1, pointerType: e.pointerType || 'touch', isPrimary: true, buttons: 1 }));
        orig.style.pointerEvents = pe;
      });
    }
    on = D && D.santaOn && D.santaOn() && orig && orig.style.display !== 'none' && (b = D.santaBox && D.santaBox());
    if (on) {
      q = D.santa && D.santa();
      box = inflateBox(b, q && q.side);
      setPad(santaPad, box.left, box.top, box.right, box.bottom, true);
    } else setPad(santaPad, 0, 0, 0, 0, false);
    P = D && D.pets && D.pets();
    top = D && D.top && D.top();
    ['cat', 'dog'].forEach(function (k) {
      if (!petPads[k]) {
        petPads[k] = mkPad('nsp-pet-hit nsp-pet-' + k);
        guardPointer(petPads[k], function (e) { e.stopPropagation(); });
      }
      p = P && P[k];
      if (!P || top == null || !p) { setPad(petPads[k], 0, 0, 0, 0, false); return; }
      sc = k === 'cat' ? 0.7 : 1;
      cx = p.x + (p.shx || 0);
      h = Math.max(MIN_HIT, 56 * sc);
      w = Math.max(MIN_HIT, 48 * sc);
      feet = top + 94;
      var pl = cx - w / 2, pt = feet - h - 2, pr = cx + w / 2, pb = feet - 2, boxes = menuBoxes(), hit, n = 0, dy;
      while ((hit = boxHits(pl, pt, pr, pb, boxes, 2)) && n < 12) {
        if (hit.bottom <= pb && hit.top < pb) { dy = hit.top - 4 - pb; pt += dy; pb += dy; }
        else if ((pl + pr) / 2 < (hit.left + hit.right) / 2) { pl -= 8; pr -= 8; }
        else { pl += 8; pr += 8; }
        n++;
      }
      setPad(petPads[k], pl, pt, pr, pb, true);
    });
  }
  function hitInfo() {
    function rec(el, n) {
      if (!el || el.style.display === 'none') return null;
      var r = el.getBoundingClientRect(), hit = boxHits(r.left, r.top, r.right, r.bottom, menuBoxes(true), 0);
      return { n: n, w: Math.round(r.width), h: Math.round(r.height), l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), over: hit && (hit.name || true) };
    }
    return { santa: rec(santaPad, 'santa'), cat: rec(petPads.cat, 'cat'), dog: rec(petPads.dog, 'dog'), coins: coins.map(function (c) { return rec(c.el, c.kind); }) };
  }

  /* ---------- coins (santa fall / pets) ---------- */
  var coins = [];
  function coinOrigin(kind, fbX, fbY) {
    var D = deco(), q, b, P, p, sc, sg, top, feet;
    if (kind === 'santa') {
      q = D && D.santa && D.santa();
      b = D && D.santaBox && D.santaBox();
      if (q) {
        sc = q.sc || 1;
        sg = q.side < 0 ? 1 : -1;
        return { x: q.x + sg * (-12) * sc, y: q.y - 14 * sc };
      }
      if (b) return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 };
    } else if (kind === 'cat' || kind === 'dog') {
      P = D && D.pets && D.pets();
      p = P && P[kind];
      top = D && D.top && D.top();
      if (p) {
        sc = kind === 'cat' ? 0.7 : 1;
        feet = top != null ? top + 94 : fbY + 24;
        return { x: p.x + (p.shx || 0), y: feet - 32 * sc };
      }
    }
    return { x: fbX, y: fbY };
  }
  function spawnCoin(kind, x, y, isBox) {
    for (var i = 0; i < coins.length; i++) if (coins[i].kind === kind) return null;   /* one at a time per source */
    var slot = { kind: kind, pending: true, busy: true, el: null, award: null };
    coins.push(slot);
    claim(kind, null, false).then(function (j) {
      var ix = coins.indexOf(slot); if (ix >= 0) coins.splice(ix, 1);
      if (!(j && j.ok && j.pt > 0)) return;
      var qv = awardQ(j), tier = coinTier(qv), sz = coinSize(qv), hw = sz.hw, vis = sz.vis;
      var dir = x < W() / 2 ? -1 : 1, p = placeClear(x, y, hw, dir) || placeClear(x, y, hw, dir, true);
      while (!p && hw > 22) {
        hw -= 4; vis = Math.max(26, vis - 8);
        p = placeClear(x, y, hw, dir) || placeClear(x, y, hw, dir, true);
      }
      hw = Math.max(22, hw); vis = Math.max(26, vis);
      p = clampCoinXY((p && p.x) || x, (p && p.y) || y, hw, vis);
      var b = nodeOf('button', 'xm-santa nsp-coin' + (kind === 'santa' ? '' : ' pet') + (isBox ? ' box' : '') + ' tier-' + tier);
      b.type = 'button'; b.setAttribute('aria-label', 'coin');
      b.appendChild(nodeOf('i'));
      fitCoinEl(b, hw, vis);
      document.body.appendChild(b);
      var o = coinOrigin(kind, x, y);
      var dist = Math.sqrt((p.x - o.x) * (p.x - o.x) + (p.y - o.y) * (p.y - o.y));
      var flyDur = Math.max(0.62, Math.min(0.88, 0.66 + dist / 900));
      var arcH = Math.max(70, Math.min(160, 55 + dist * 0.32));
      var kickDir = (p.x - o.x >= 0 ? 1 : -1);
      if (Math.abs(p.x - o.x) < 48) kickDir = (o.x < W() / 2 ? 1 : -1);
      var kick = (Math.abs(p.x - o.x) < 48 ? 56 : 24) * kickDir;
      burst(o.x, o.y, kind === 'santa' ? 18 : 14, false);
      var C = { kind: kind, el: b, x: o.x, y: o.y, x0: o.x, y0: o.y, x1: p.x, y1: p.y, gy: p.y, fly: 0, flyDur: flyDur, arcH: arcH, kick: kick, trailAcc: 0, landT: 0, t: 0, landed: false, busy: false, award: j, tier: tier, hw: hw, vis: vis };
      coins.push(C);
      b.style.left = o.x + 'px'; b.style.top = o.y + 'px';
      b.style.transform = 'scale(.4)';
      b.style.pointerEvents = 'none';
      b.style.zIndex = '10021';
      guardPointer(b, function (e) { e.preventDefault(); e.stopPropagation(); takeCoin(C); });
      b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); });
      animCoins();
    });
    return slot;
  }
  var coinRaf = 0, coinLast = 0;
  function animCoins() { if (!coinRaf) { coinLast = performance.now(); coinRaf = requestAnimationFrame(coinLoop); } }
  function coinLoop(ts) {
    var dt = Math.min(0.05, (ts - coinLast) / 1000), i, C; coinLast = ts;
    for (i = coins.length - 1; i >= 0; i--) {
      C = coins[i]; C.t += dt;
      if (!C.landed && C.el && C.flyDur) {
        C.fly += dt;
        var k = Math.min(1, C.fly / C.flyDur), u = k * k * (3 - 2 * k), pop;
        C.x = C.x0 + (C.x1 - C.x0) * u + Math.sin(Math.PI * k) * (C.kick || 0);
        C.y = C.y0 + (C.y1 - C.y0) * u - Math.sin(Math.PI * k) * C.arcH;
        var mid = clampCoinXY(C.x, C.y, C.hw, C.vis); C.x = mid.x; C.y = mid.y;
        pop = k < 0.12 ? (0.55 + 0.55 * (k / 0.12)) : (k > 0.88 ? (1.08 - 0.08 * ((k - 0.88) / 0.12)) : 1);
        C.el.style.left = C.x + 'px'; C.el.style.top = C.y + 'px';
        C.el.style.transform = 'scale(' + pop + ')';
        C.trailAcc += dt;
        if (C.trailAcc >= 0.028) { C.trailAcc = 0; trailSpark(C.x, C.y); }
        if (k >= 1) {
          var land = clampCoinXY(C.x1, C.y1, C.hw, C.vis);
          C.x = C.x1 = land.x; C.y = C.y1 = C.gy = land.y; C.landed = true; C.landT = 0;
          C.el.style.left = C.x + 'px'; C.el.style.top = C.y + 'px';
          C.el.style.transform = '';
          C.el.style.zIndex = '10020';
          C.el.style.pointerEvents = 'auto';
        }
      } else if (!C.landed && C.el) {
        var drop = clampCoinXY(C.x, C.gy || C.y, C.hw, C.vis);
        C.x = drop.x; C.y = C.gy = drop.y; C.landed = true; C.landT = 0;
        C.el.style.left = C.x + 'px'; C.el.style.top = C.y + 'px';
        C.el.style.zIndex = '10020';
        C.el.style.pointerEvents = 'auto';
      }
      if (C.landed) C.landT = (C.landT || 0) + dt;
      if (C.landed && C.landT > 14 && !C.busy) { if (C.award) takeCoin(C); else if (!C.pending) removeCoin(C, true); }
    }
    coinRaf = coins.length ? requestAnimationFrame(coinLoop) : 0;
  }
  function reseatCoins() {
    var i, C, dir, p, hw, vis, v = viewRect();
    for (i = 0; i < coins.length; i++) {
      C = coins[i];
      if (!C || !C.el || C.pending) continue;
      hw = C.hw || HIT_R; vis = C.vis;
      dir = (C.x1 || C.x) < (v.x + v.w / 2) ? -1 : 1;
      p = placeClear(C.x1 || C.x, C.y1 || C.y, hw, dir, false, C) || placeClear(C.x1 || C.x, C.y1 || C.y, hw, dir, true, C);
      p = clampCoinXY((p && p.x) || C.x1 || C.x, (p && p.y) || C.y1 || C.y, hw, vis);
      C.x1 = p.x; C.y1 = p.y; C.gy = p.y;
      if (C.landed) {
        C.x = p.x; C.y = p.y;
        C.el.style.left = p.x + 'px'; C.el.style.top = p.y + 'px';
        C.el.style.zIndex = '10020';
        C.el.style.pointerEvents = 'auto';
      }
    }
  }
  function onViewChange() { reseatCoins(); }
  function removeCoin(C, fade) {
    var i = coins.indexOf(C); if (i >= 0) coins.splice(i, 1);
    /* keep the (now invisible) element a moment so the rest of the tap does not fall through to a menu button */
    C.el.classList.add('fade'); if (!fade) C.el.style.transition = 'opacity .15s';
    setTimeout(function () { if (C.el.parentNode) C.el.parentNode.removeChild(C.el); }, fade ? 650 : 700);
  }
  function finishTake(C, j) {
    applyAward(j);
    removeCoin(C, false);
    if (j && j.ok) {
      burst(C.x, C.y, C.kind === 'santa' ? 28 : 18, false);
      var badge = PT_SEL && document.querySelector(PT_SEL), br = badge && badge.offsetParent ? badge.getBoundingClientRect() : null;
      var nearBadge = br && Math.abs(C.y - (br.top + br.bottom) / 2) < 140 && Math.abs(C.x - (br.left + br.right) / 2) < 220;
      if (!nearBadge) bigText(j.pt, true, C.x, C.y - 10, j.demo);
      if (j.demo) tip(tr('demo'), C.x, nearBadge ? Math.min(H() - 40, (br ? br.bottom + 56 : C.y)) : (C.y - 50), 1800);
      showPtGain(j, C.x, C.y);
    } else if (j && (j.error === 'limit' || j.error === 'season')) tip(tr('limit'), C.x, C.y - 20, 2200);
    else tip(tr('err'), C.x, C.y - 20, 2400);
  }
  function takeCoin(C) {
    if (C.busy || C.pending || !C.el) return; C.busy = true;
    C.el.style.transform = 'scale(1.15)';
    if (C.award) finishTake(C, C.award);
    else claim(C.kind).then(function (j) { finishTake(C, j); });
  }
  function clearCoins() {
    while (coins.length) {
      var C = coins[0];
      if (C.award && !C.award._applied && !C.busy) applyAward(C.award);
      if (C.el) removeCoin(C, false); else coins.shift();
    }
  }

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
      pp.textContent = '+' + fmt(j.pt) + ' ' + UNIT; pp.className = 'p nsp-pt-num'; pp.style.cssText = '';
      if (row) row.style.display = 'none';
      burst(bx, by, kind === 'high' ? 90 : (kind === 'mid' ? 60 : 36), true);
      if (kind === 'high') rain(60);
      placeDlg(dlg._box);
      var dr = dlg.getBoundingClientRect(), bt = bigText(j.pt, false, null, null, j.demo);
      bt.style.top = (dr.bottom < H() * 0.55 ? Math.min(H() - 50, dr.bottom + 78) : Math.max(50, dr.top - 78)) + 'px';
      showPtGain(j, bx, by);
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
        var gutter = ((q.side != null ? q.side : info.side) < 0 ? -1 : 1);   /* into the side gutter, away from the menu */
        var x = q.x + gutter * 26 * (q.sc || 1);
        var y = clampCoinXY(x, q.y - 8, HIT_R).y;
        spawnCoin('santa', x, y);
      }, 80);
    },
    pet: function (info) {
      var k = info.k; if (k !== 'cat' && k !== 'dog') return;
      if (!ST.ready || (ST.period !== 'coin' && ST.period !== 'gift') || !ST.left || !(ST.left[k] > 0)) return;
      var gutter = info.x < W() / 2 ? -1 : 1, x = info.x + gutter * 34 * (info.sc || 1);
      spawnCoin(k, x, info.y - 10, ST.period === 'gift');
    }
  };

  var NOTICE_KEY = 'nk_notice_ptup_2026xmas_' + GAME;
  var NOTICE_LAST = '2026-12-25';
  var noticeEl = null, noticeTried = false, noticeWaited = false;
  function onMenuScreen() {
    try {
      if (GAME === 'stb') return window.__stbScreen === 'menu' || !!(document.querySelector('#screen-menu.active'));
      return !!(document.querySelector('#screen-title.active'));
    } catch (e) { return false; }
  }
  function noticeSeen() {
    try { if (localStorage.getItem(NOTICE_KEY) === '1') return true; } catch (e) {}
    return noticeTried;
  }
  function markNoticeSeen() {
    noticeTried = true;
    try { localStorage.setItem(NOTICE_KEY, '1'); } catch (e) {}
  }
  function noticeInPeriod() {
    if (ST.ready && ST.day && /^\d{4}-\d{2}-\d{2}$/.test(ST.day)) return ST.day <= NOTICE_LAST;
    try {
      var p = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
      }).formatToParts(new Date()), i, g = {};
      for (i = 0; i < p.length; i++) g[p[i].type] = p[i].value;
      return ((g.year || '0000') + '-' + (g.month || '00') + '-' + (g.day || '00') + ' ' + (g.hour || '00') + ':' + (g.minute || '00') + ':' + (g.second || '00')) <= (NOTICE_LAST + ' 23:59:59');
    } catch (e) { return false; }
  }
  function fillKeep(el, text) {
    el.textContent = '';
    var re = /[A-Za-z0-9]+[ァ-ヶー]*/g, last = 0, m, s;
    while ((m = re.exec(text))) {
      if (m.index > last) el.appendChild(document.createTextNode(text.slice(last, m.index)));
      s = nodeOf('span'); s.style.whiteSpace = 'nowrap'; s.textContent = m[0];
      el.appendChild(s);
      last = m.index + m[0].length;
    }
    if (last < text.length) el.appendChild(document.createTextNode(text.slice(last)));
    if (!el.childNodes.length) el.textContent = text;
  }
  function closeNotice() {
    if (noticeEl && noticeEl.parentNode) noticeEl.parentNode.removeChild(noticeEl);
    noticeEl = null;
  }
  function openNotice() {
    if (noticeEl || noticeSeen() || !noticeInPeriod() || !onMenuScreen()) return false;
    markNoticeSeen();
    var dim = nodeOf('div', 'nsp-notice-dim');
    var box = nodeOf('div', 'xm-santa nsp-dlg nsp-notice');
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('dir', 'auto');
    var deco = nodeOf('div', 'xmas-deco'); deco.setAttribute('aria-hidden', 'true');
    deco.innerHTML = "<div class='bow'><svg viewBox='0 0 64 34' width='56' height='30' focusable='false'><path d='M32 16 C20 2 4 4 8 16 C12 26 24 22 32 17 C40 22 52 26 56 16 C60 4 44 2 32 16Z' fill='#d92b2b'/><path d='M32 16 C22 6 8 7 11 16 C14 23 24 21 32 17Z' fill='#ff4a4a'/><path d='M22 17 L8 32 L18 27 L26 19Z' fill='#b01616'/><path d='M42 17 L56 32 L46 27 L38 19Z' fill='#b01616'/><path d='M22 17 L10 30 L18 26Z' fill='#e23a3a'/><circle cx='32' cy='16' r='6.2' fill='#e8c14a'/><circle cx='32' cy='16' r='4' fill='#d92b2b'/><circle cx='31' cy='14.5' r='1.1' fill='#fff3a8'/></svg></div>" +
      "<div class='holly tl'><svg viewBox='0 0 36 36' width='36' height='36' focusable='false'><g transform='translate(18,20)'><ellipse rx='10' ry='5.2' fill='#1e7a38' transform='rotate(-40)'/><ellipse rx='10' ry='5.2' fill='#2a9a4a' transform='rotate(38)'/><ellipse rx='9' ry='4.6' fill='#166b30' transform='rotate(-95)'/><ellipse rx='8' ry='4.2' fill='#25964a' transform='rotate(100)'/><circle cx='-3.2' cy='4.2' r='3.1' fill='#d92b2b'/><circle cx='3.2' cy='4.6' r='2.8' fill='#c41e1e'/><circle cx='0' cy='1.8' r='2.6' fill='#e23a3a'/><circle cx='-3' cy='3.2' r='.7' fill='#ffd0d0'/><circle cx='3.4' cy='3.7' r='.6' fill='#ffd0d0'/></g></svg></div><div class='holly tr'><svg viewBox='0 0 36 36' width='36' height='36' focusable='false'><g transform='translate(18,20)'><ellipse rx='10' ry='5.2' fill='#1e7a38' transform='rotate(-40)'/><ellipse rx='10' ry='5.2' fill='#2a9a4a' transform='rotate(38)'/><ellipse rx='9' ry='4.6' fill='#166b30' transform='rotate(-95)'/><ellipse rx='8' ry='4.2' fill='#25964a' transform='rotate(100)'/><circle cx='-3.2' cy='4.2' r='3.1' fill='#d92b2b'/><circle cx='3.2' cy='4.6' r='2.8' fill='#c41e1e'/><circle cx='0' cy='1.8' r='2.6' fill='#e23a3a'/><circle cx='-3' cy='3.2' r='.7' fill='#ffd0d0'/><circle cx='3.4' cy='3.7' r='.6' fill='#ffd0d0'/></g></svg></div>" +
      "<div class='holly bl'><svg viewBox='0 0 36 36' width='36' height='36' focusable='false'><g transform='translate(18,20)'><ellipse rx='10' ry='5.2' fill='#1e7a38' transform='rotate(-40)'/><ellipse rx='10' ry='5.2' fill='#2a9a4a' transform='rotate(38)'/><ellipse rx='9' ry='4.6' fill='#166b30' transform='rotate(-95)'/><ellipse rx='8' ry='4.2' fill='#25964a' transform='rotate(100)'/><circle cx='-3.2' cy='4.2' r='3.1' fill='#d92b2b'/><circle cx='3.2' cy='4.6' r='2.8' fill='#c41e1e'/><circle cx='0' cy='1.8' r='2.6' fill='#e23a3a'/><circle cx='-3' cy='3.2' r='.7' fill='#ffd0d0'/><circle cx='3.4' cy='3.7' r='.6' fill='#ffd0d0'/></g></svg></div><div class='holly br'><svg viewBox='0 0 36 36' width='36' height='36' focusable='false'><g transform='translate(18,20)'><ellipse rx='10' ry='5.2' fill='#1e7a38' transform='rotate(-40)'/><ellipse rx='10' ry='5.2' fill='#2a9a4a' transform='rotate(38)'/><ellipse rx='9' ry='4.6' fill='#166b30' transform='rotate(-95)'/><ellipse rx='8' ry='4.2' fill='#25964a' transform='rotate(100)'/><circle cx='-3.2' cy='4.2' r='3.1' fill='#d92b2b'/><circle cx='3.2' cy='4.6' r='2.8' fill='#c41e1e'/><circle cx='0' cy='1.8' r='2.6' fill='#e23a3a'/><circle cx='-3' cy='3.2' r='.7' fill='#ffd0d0'/><circle cx='3.4' cy='3.7' r='.6' fill='#ffd0d0'/></g></svg></div>" +
      "<div class='bells'><svg viewBox='0 0 20 22' width='18' height='20' focusable='false'><path d='M10 2.2 C6.2 2.2 4 6 4 10 L4 13 C4 15.4 2.6 17 2.6 17 H17.4 C17.4 17 16 15.4 16 13 L16 10 C16 6 13.8 2.2 10 2.2Z' fill='#e8c14a'/><path d='M10 2.2 C7.2 2.2 5.2 5.4 5.1 9 L5 13 C5 14.6 4.2 16 3.6 16.6 H10 V2.2Z' fill='#ffe27a'/><rect x='8' y='1' width='4' height='3.2' rx='1.2' fill='#c41e1e'/><circle cx='10' cy='18.2' r='2.1' fill='#e8c14a'/><circle cx='10' cy='18.2' r='1.1' fill='#c41e1e'/></svg><svg viewBox='0 0 20 22' width='18' height='20' focusable='false'><path d='M10 2.2 C6.2 2.2 4 6 4 10 L4 13 C4 15.4 2.6 17 2.6 17 H17.4 C17.4 17 16 15.4 16 13 L16 10 C16 6 13.8 2.2 10 2.2Z' fill='#e8c14a'/><path d='M10 2.2 C7.2 2.2 5.2 5.4 5.1 9 L5 13 C5 14.6 4.2 16 3.6 16.6 H10 V2.2Z' fill='#ffe27a'/><rect x='8' y='1' width='4' height='3.2' rx='1.2' fill='#c41e1e'/><circle cx='10' cy='18.2' r='2.1' fill='#e8c14a'/><circle cx='10' cy='18.2' r='1.1' fill='#c41e1e'/></svg></div>" +
      "<div class='lights'><svg class='cord' viewBox='0 0 100 8' preserveAspectRatio='none' focusable='false'><path d='M0 5 Q 8 1 16 5 T 32 5 T 48 5 T 64 5 T 80 5 T 100 5' stroke='#1a5c2a' fill='none' stroke-width='1.15' stroke-linecap='round'/></svg>" +
      "<span></span><span></span><span></span><span></span><span></span><span></span><span></span></div>" +
      "<div class='snow'></div>";
    var card = nodeOf('div', 'card');
    var x = nodeOf('button', 'x'); x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', tr('close'));
    var kick = nodeOf('div', 'kicker'); kick.textContent = tr('nTitle');
    var body = nodeOf('div', 'body'); fillKeep(body, tr('nBody'));
    var until = nodeOf('div', 'until'); fillKeep(until, tr('nUntil'));
    var ok = nodeOf('button', 'ok'); ok.type = 'button'; ok.textContent = tr('nOk');
    function go(e) { if (e) { e.preventDefault(); e.stopPropagation(); } closeNotice(); }
    x.addEventListener('click', go);
    ok.addEventListener('click', go);
    dim.addEventListener('click', function (e) { e.stopPropagation(); }); /* close only by the button */
    box.addEventListener('click', function (e) { e.stopPropagation(); });
    card.appendChild(x); card.appendChild(kick); card.appendChild(body); card.appendChild(until); card.appendChild(ok);
    box.appendChild(deco); box.appendChild(card);
    dim.appendChild(box);
    document.body.appendChild(dim);
    noticeEl = dim;
    try { ok.focus(); } catch (e) {}
    return true;
  }
  function maybeNotice() {
    if (noticeEl && !onMenuScreen()) { closeNotice(); return; }
    if (noticeSeen() || noticeEl || !onMenuScreen()) return;
    if (!(ST.ready || ST.fail || noticeWaited)) return;
    openNotice();
  }
  function scheduleNotice() {
    loadState().then(function () { maybeNotice(); }, function () { maybeNotice(); });
    setTimeout(function () { noticeWaited = true; maybeNotice(); }, 800);
  }

  function boot() {
    var D = deco();
    if (!D || !D.season) { if (++boot.n < 40) setTimeout(boot, 250); return; }
    scheduleNotice();   /* お知らせは期間内なら飾りが止まっていても、タイトル／メニューで一度だけ出す */
    if (!D.season() || !D.day()) return;   /* not in the season on this device / no Santa: nothing to do */
    window.__nkSantaHook = HOOK;
    loadState();
    if (!padRaf) syncPads();
    setInterval(function () {
      maybeNotice();
      var on = D.santaOn ? D.santaOn() : true;
      if (!on) { if (dlg) closeDlg(); if (coins.length) clearCoins(); }
      else if (dlg && !giftBusy && D.santaBox) { dlg._box = D.santaBox() || dlg._box; placeDlg(dlg._box); }
      if (on && !ST.ready && !stateP) loadState();
    }, 500);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { stateP = null; loadState(); } });
    window.addEventListener('resize', onViewChange);
    window.addEventListener('orientationchange', onViewChange);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', onViewChange);
      window.visualViewport.addEventListener('scroll', onViewChange);
    }
  }
  boot.n = 0;
  window.__nkSantaPt = { state: function () { return ST; }, reload: function () { stateP = null; return loadState(); }, spawn: spawnCoin, coins: function () { return coins; }, take: takeCoin, open: openGift, close: closeDlg, pick: function (k) { var b = dlg && dlg.querySelector('.bx.' + k); if (b) pickBox(k, b); return !!b; }, dlg: function () { return dlg; }, hook: HOOK, burst: burst, big: bigText, api: API, say: say, tr: tr, hits: hitInfo, placeClear: placeClear, showPtGain: showPtGain, popBadge: popBadge, coinTier: coinTier, coinSize: coinSize, viewRect: viewRect, clampCoinXY: clampCoinXY, reseat: reseatCoins, notice: function () { return noticeEl; }, openNotice: openNotice, closeNotice: closeNotice, noticeKey: NOTICE_KEY, noticeInPeriod: noticeInPeriod, resetNotice: function () { closeNotice(); noticeTried = false; noticeWaited = true; try { localStorage.removeItem(NOTICE_KEY); } catch (e) {} } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
