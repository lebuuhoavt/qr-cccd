/* Giao diện QR CCCD trên iPhone */
(function () {
  'use strict';
  var KEY = 'qrcccd.guests.v1';
  var SYNC_URL_DEFAULT = 'https://script.google.com/macros/s/AKfycbwqGuVVJBGzIMuILpXwJjKJIJc45KHEAqGo6I8zjYdveuMth0S8QZSc_jq8AmjTFiG0XQ/exec'; // địa chỉ Apps Script (điền sau khi triển khai)
  // Chỉ giữ 7 ngày theo lịch: hôm nay + 6 ngày trước (khách thêm trước 0 giờ của ngày thứ 7 bị xoá)
  function keepFrom() { var d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() - 6 * 864e5; }
  var U = null, TEMPLATE = null;
  var guests = load();
  var dirty = loadObj('qrcccd.dirty'), tombs = loadObj('qrcccd.tombs');
  var openIds = {}, sel = {}, openDays = {}, view = [];
  // Thứ tự hiển thị được "đóng băng": chỉ sắp lại khi có khách mới, mở app, qua ngày, hoặc bấm Thu gọn
  var rank = {};
  var NEW_MS = 30 * 60000;
  function batchStart() { return +localStorage.getItem('qrcccd.batch') || 0; }
  function newBatch() { localStorage.setItem('qrcccd.batch', String(Date.now())); rank = {}; }
  function isNew(g) { var b = batchStart(); return b && Date.now() - b < NEW_MS && (g.created || 0) >= b && !g.exported; }
  function tier(g) {
    if (g.exported) return 3;
    if (isNew(g)) return 0;
    var bad = Object.keys(Core.problems(g, U)).length || !String(g.room || '').trim();
    return bad ? 1 : 2;
  }
  function resort() {
    var arr = guests.slice().sort(function (a, b) { return tier(a) - tier(b) || (b.created || 0) - (a.created || 0); });
    rank = {}; arr.forEach(function (g, i) { rank[g.id] = i; });
  }
  var $ = function (s) { return document.querySelector(s); };

  // ---------- Dữ liệu ----------
  function load() {
    var l; try { l = JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { l = []; }
    var now = Date.now(), d = loadObj('qrcccd.dirty');
    l.forEach(function (g) { if (!g.created) { g.created = now; g.u = now; d[g.id] = 1; } });
    localStorage.setItem('qrcccd.dirty', JSON.stringify(d));
    return l.filter(function (g) { return g.created >= keepFrom(); });
  }
  function loadObj(k) { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } }
  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(guests)); }
    catch (e) { guests.forEach(function (g, i) { if (i < guests.length - 5) delete g.thumb; }); localStorage.setItem(KEY, JSON.stringify(guests)); }
    localStorage.setItem('qrcccd.dirty', JSON.stringify(dirty));
    localStorage.setItem('qrcccd.tombs', JSON.stringify(tombs));
  }
  function touch(g) { g.u = Date.now(); if (!g.created) g.created = g.u; dirty[g.id] = 1; }
  function save() { persist(); scheduleSync(); }
  function removeGuest(id) { tombs[id] = Date.now(); delete dirty[id]; guests = guests.filter(function (g) { return g.id !== id; }); }
  Promise.all([
    fetch('data/units.json').then(function (r) { return r.json(); }),
    fetch('template/tblt_vn_import.xlsx').then(function (r) { return r.arrayBuffer(); })
  ]).then(function (x) {
    U = x[0]; TEMPLATE = x[1]; window.UNITS = U;
    U.provinces.sort(function (a, b) { return a[0].split(' - ')[1].localeCompare(b[0].split(' - ')[1], 'vi'); });
    Object.keys(U.wards).forEach(function (c) { U.wards[c].sort(function (a, b) { return a[0].split(' - ')[1].localeCompare(b[0].split(' - ')[1], 'vi'); }); });
    render();
    setTimeout(kickQueue, 1500); // ảnh còn dở từ lần trước
  }).catch(function (e) { toast('Không tải được dữ liệu: ' + e.message, 6000); });

  // ---------- Thông báo ----------
  var toastTimer;
  function toast(msg, ms) {
    var t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, ms || 2500);
  }
  var audio;
  function beep() {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      var o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = 1200; g.gain.value = 0.15; o.connect(g); g.connect(audio.destination);
      o.start(); o.stop(audio.currentTime + 0.12);
    } catch (e) {}
    if (navigator.vibrate) navigator.vibrate(80);
  }

  // ---------- Thêm khách ----------
  // ---------- Chống trùng (chỉ xét trong 48 giờ) ----------
  var DUP_MS = 48 * 3600e3;
  // Khách trùng = cùng số CCCD, thêm trong 48 giờ qua, và còn trong lượt ở đó
  function checkDup(cccd, name) {
    if (!cccd) return { kind: 'new' };
    var lim = Date.now() - DUP_MS, today = todayKey(), NL = String.fromCharCode(10);
    var old = guests.filter(function (x) { return x.cccd === cccd && (x.created || 0) >= lim; })
      .sort(function (a, b) { return (b.created || 0) - (a.created || 0); })[0];
    if (!old) return { kind: 'new' };
    var arr = dayKey(old.arrive), lv = dayKey(old.leave), addedToday = dayKey(Core.fmtDate(new Date(old.created || 0))) === today;
    if ((lv && lv > today) || arr === today || addedToday) return { kind: 'dup', old: old }; // đang ở
    if (lv && lv < today) return { kind: 'new', back: true, old: old };                    // đã trả phòng → lượt mới
    var ok = confirm((name || old.name) + ' đã đăng ký ' + (old.arrive || '?').slice(0, 5) + ' → ' + (old.leave || '?').slice(0, 5) + '.' + NL +
      'Thêm LƯỢT LƯU TRÚ MỚI từ hôm nay?' + NL + '(Huỷ = coi là trùng, không thêm)');
    return ok ? { kind: 'new', back: true, old: old } : { kind: 'dup', old: old };
  }
  // Dấu vân tay ảnh đã gửi (48 giờ)
  var IKEY = 'qrcccd.imgs';
  function getImgs() {
    var m; try { m = JSON.parse(localStorage.getItem(IKEY)) || {}; } catch (e) { m = {}; }
    var lim = Date.now() - DUP_MS; Object.keys(m).forEach(function (h) { if (m[h].t < lim) delete m[h]; });
    return m;
  }
  function setImg(h, fn) { var m = getImgs(); m[h] = m[h] || { t: Date.now(), names: [] }; fn(m[h]); localStorage.setItem(IKEY, JSON.stringify(m)); }
  function hashFile(file) {
    if (!(window.crypto && crypto.subtle && file.arrayBuffer)) return Promise.resolve('');
    return file.arrayBuffer().then(function (b) { return crypto.subtle.digest('SHA-256', b); }).then(function (d) {
      return Array.prototype.map.call(new Uint8Array(d), function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('').slice(0, 32);
    }).catch(function () { return ''; });
  }
  function hhmm(t) { var d = new Date(t), p = function (n) { return (n < 10 ? '0' : '') + n; }; return p(d.getHours()) + ':' + p(d.getMinutes()) + ' ' + p(d.getDate()) + '/' + p(d.getMonth() + 1); }

  // ---------- Số đêm ----------
  function nightsOf(g) {
    var a = Core.parseDMY(g.arrive), l = Core.parseDMY(g.leave);
    if (!a || !l) return 0;
    var n = Math.round((l - a) / 864e5); return n > 0 ? n : 0;
  }
  function setNights(g, n) {
    var a = Core.parseDMY(g.arrive); if (!a) return false;
    g.leave = Core.fmtDate(new Date(a.getFullYear(), a.getMonth(), a.getDate() + n)); return true;
  }
  function nightChips(cls, cur) {
    var h = '<div class="nts">';
    for (var i = 1; i <= 5; i++) h += '<button type="button" class="' + cls + (cur === i ? ' on' : '') + '" data-n="' + i + '">' + i + ' đêm</button>';
    return h + '</div>';
  }

  // Ký hiệu nguồn nhập: QR / ảnh / tay (nét mảnh, màu xám)
  var SRC_ICON = {
    qr: ['Nhập bằng mã QR', '<rect x="1.5" y="1.5" width="5" height="5" rx="1"/><rect x="9.5" y="1.5" width="5" height="5" rx="1"/><rect x="1.5" y="9.5" width="5" height="5" rx="1"/><path d="M9.5 9.5h2v2h-2zM12.5 12.5h2v2h-2zM12.5 9.5h2M9.5 12.5v2"/>'],
    img: ['Nhập bằng ảnh', '<rect x="1.5" y="2.5" width="13" height="11" rx="2"/><circle cx="5.5" cy="6.5" r="1.3"/><path d="M2 12l4-4 3 3 2-2 3.5 3.5"/>'],
    tay: ['Nhập tay', '<path d="M10.5 2.5l3 3L6 13H3v-3z"/><path d="M9 4l3 3"/>']
  };
  function srcIcon(g) {
    var k = g.src === 'qr' ? 'qr' : (g.src === 'ai' || g.src === 'ocr') ? 'img' : 'tay', ic = SRC_ICON[k];
    return '<svg class="si" viewBox="0 0 16 16" aria-label="' + ic[0] + '"><title>' + ic[0] + '</title>' + ic[1] + '</svg>';
  }

  function addFromText(text) {
    var q = Core.parseQR(text);
    if (!q) return { ok: false, msg: 'Mã QR này không phải của thẻ căn cước' };
    var d = checkDup(q.cccd, q.name);
    if (d.kind === 'dup') return { ok: false, dup: true, name: q.name, msg: 'Đã có trong danh sách: ' + q.name };
    var g = Core.guestFromQR(q, U, new Date());
    touch(g); guests.push(g); save();
    return { ok: true, g: g, msg: 'Đã thêm: ' + g.name };
  }
  function decodeQR(ctx, w, h, attempt) {
    var img = ctx.getImageData(0, 0, w, h);
    var code = jsQR(img.data, w, h, { inversionAttempts: attempt || 'dontInvert' });
    if (!code) return null;
    try {
      var t = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(code.binaryData));
      return t;
    } catch (e) { return code.data; }
  }

  // ---------- Quét bằng camera ----------
  var stream = null, scanning = false, lastText = '', lastTime = 0, addedThisSession = 0;
  $('#btnScan').onclick = function () {
    if (!U) return toast('Đang tải dữ liệu, thử lại sau giây lát');
    newBatch();
    beepUnlock();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return toast('Trình duyệt không cho dùng camera (cần mở bằng https)', 5000);
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then(function (s) {
        stream = s; var v = $('#video'); v.srcObject = s; v.play();
        $('#scanner').hidden = false; scanning = true; addedThisSession = 0;
        $('#scanAdded').textContent = 'Đã thêm: 0'; $('#scanMsg').textContent = 'Đưa mã QR trên thẻ vào khung';
        try { // phóng to nhẹ nếu máy hỗ trợ, giúp đọc QR nhỏ trên thẻ
          var tr = s.getVideoTracks()[0], cap = tr.getCapabilities ? tr.getCapabilities() : {};
          if (cap.zoom) tr.applyConstraints({ advanced: [{ zoom: Math.min(cap.zoom.max, 2) }] });
        } catch (e) {}
        requestAnimationFrame(tick);
      })
      .catch(function (e) { toast('Không mở được camera: ' + (e.name === 'NotAllowedError' ? 'chưa cho phép quyền camera' : e.message), 5000); });
  };
  function beepUnlock() { try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (e) {} }
  var lastTick = 0;
  function tick(ts) {
    if (!scanning) return;
    requestAnimationFrame(tick);
    if (ts - lastTick < 120) return; lastTick = ts;
    var v = $('#video'); if (v.readyState < 2) return;
    var vw = v.videoWidth, vh = v.videoHeight, side = Math.floor(Math.min(vw, vh) * 0.8);
    var sx = (vw - side) / 2, sy = (vh - side) / 2, out = Math.min(side, 900);
    var cv = $('#cv'), ctx = cv.getContext('2d', { willReadFrequently: true });
    cv.width = out; cv.height = out;
    ctx.drawImage(v, sx, sy, side, side, 0, 0, out, out);
    var text = decodeQR(ctx, out, out);
    if (!text) return;
    var now = Date.now();
    if (text === lastText && now - lastTime < 3000) return;
    lastText = text; lastTime = now;
    var r = addFromText(text);
    $('#scanMsg').textContent = r.msg;
    if (r.ok) {
      addedThisSession++; $('#scanAdded').textContent = 'Đã thêm: ' + addedThisSession + ' khách';
      beep(); setTimeout(beep, 180);
      scanFlash('ok', '✓', 'QUÉT THÀNH CÔNG', r.g.name, 'Số ' + r.g.cccd + ' · khách thứ ' + addedThisSession);
      render();
    } else if (r.dup) {
      beepLow(); scanFlash('dup', '!', 'ĐÃ CÓ TRONG DANH SÁCH', r.name || '', 'Không thêm lại');
    } else {
      beepLow(); scanFlash('bad', '✕', 'KHÔNG PHẢI QR THẺ CĂN CƯỚC', '', '');
    }
  }
  var flashTimer;
  function scanFlash(kind, icon, title, name, sub) {
    var b = $('#scanFlash'), f = $('.frame');
    b.className = kind; b.hidden = false;
    b.querySelector('.sfIcon').textContent = icon;
    b.querySelector('.sfTitle').textContent = title;
    b.querySelector('.sfName').textContent = name;
    b.querySelector('.sfSub').textContent = sub;
    b.style.animation = 'none'; void b.offsetWidth; b.style.animation = '';
    f.classList.remove('ok', 'dup'); if (kind !== 'bad') f.classList.add(kind);
    clearTimeout(flashTimer);
    flashTimer = setTimeout(function () { b.hidden = true; f.classList.remove('ok', 'dup'); }, kind === 'ok' ? 1800 : 2200);
  }
  function beepLow() {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      var o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = 400; g.gain.value = 0.15; o.connect(g); g.connect(audio.destination);
      o.start(); o.stop(audio.currentTime + 0.3);
    } catch (e) {}
  }
  $('#btnCloseScan').onclick = function () {
    scanning = false; $('#scanner').hidden = true;
    if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    stream = null;
    if (addedThisSession) toast('Đã thêm ' + addedThisSession + ' khách');
  };

  // ---------- Đọc ảnh ----------
  // Có cài đồng bộ: ảnh được lưu vào máy (IndexedDB) rồi đưa vào hàng đợi gửi Claude.
  // Tắt màn hình / thoát app giữa chừng → lần mở sau tự lấy kết quả đã đọc từ máy chủ và gửi tiếp ảnh còn lại.
  $('#fileInput').onchange = function (e) {
    var files = Array.prototype.slice.call(e.target.files || []); e.target.value = '';
    if (!files.length || !U) return;
    newBatch();
    var c = syncCfg(), useAI = !!(c.url && c.key);
    var ok = 0, ocr = 0, fail = [], dup = 0, queued = 0, hashes = [];
    (useAI ? Promise.all(files.map(hashFile)) : Promise.resolve([])).then(function (hs) {
      hashes = hs;
      if (!useAI) return;
      var m = getImgs(), seenNow = {}, old = [], keep = [], keepH = [];
      files.forEach(function (f, i) {
        var h = hs[i];
        if (h && seenNow[h]) { sess.skip++; return; } // chọn 2 lần cùng 1 ảnh
        if (h) seenNow[h] = 1;
        if (h && m[h]) old.push({ i: i, r: m[h] });
        keep.push(f); keepH.push(h);
      });
      if (old.length) {
        var NL = String.fromCharCode(10);
        var msg = old.length + ' ảnh đã gửi cho Claude trong 48 giờ qua:' + NL + old.slice(0, 6).map(function (o) {
          return '• lúc ' + hhmm(o.r.t) + (o.r.names.length ? ': ' + o.r.names.join(', ') : '');
        }).join(NL) + (old.length > 6 ? NL + '…' : '') + NL + NL + 'GỬI LẠI để đọc lại (tốn tiền)?' + NL + '(Huỷ = bỏ qua các ảnh này)';
        if (confirm(msg)) old.forEach(function (o) { var j = keep.indexOf(files[o.i]); if (j >= 0) keepH[j] = keepH[j] + '-' + Date.now().toString(36); });
        else old.forEach(function (o) { var j = keep.indexOf(files[o.i]); if (j >= 0) { keep.splice(j, 1); keepH.splice(j, 1); sess.skip++; } });
      }
      files = keep; hashes = keepH;
    }).then(function () { return files.reduce(function (p, file, idx) {
      return p.then(function () {
        var pre = files.length > 1 ? 'Ảnh ' + (idx + 1) + '/' + files.length + ': ' : '';
        toast(pre + (useAI ? 'Đang chuẩn bị ảnh…' : 'Đang tìm mã QR…'), 120000);
        return loadImage(file).then(function (img) {
          // Đã cài đồng bộ: gửi thẳng cho Claude, không dò QR trong ảnh (ảnh chụp hầu như không đọc được QR)
          var text = useAI ? null : qrFromImage(img), qrCccd = '';
          if (text) {
            var r = addFromText(text);
            if (r.ok) { ok++; qrCccd = r.g.cccd; } else if (r.dup) { dup++; qrCccd = (Core.parseQR(text) || {}).cccd; } else text = null;
          }
          if (useAI) {
            // rid theo dấu vân tay ảnh → máy chủ trả kết quả cũ nếu ảnh đã đọc (kể cả từ máy khác), không tốn tiền
            var h = hashes[idx] || '', rid = h ? 'h' + h : 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
            if (h) setImg(h.split('-')[0], function (r) { r.t = Date.now(); r.names = []; });
            return IDB.put(rid, shrink(img, 1600, 0.85)).then(function () {
              var q = getQ(); q.push({ rid: rid, h: h.split('-')[0], t: Date.now(), qr: qrCccd || '', st: 'queued', tries: 0 }); setQ(q); queued++;
            });
          }
          if (text) return;
          return OCR.readCard(img, function (msg) { toast(pre + msg, 120000); }).then(function (res) {
            var g = Core.guestFromOCR(res.parsed, U, new Date(), res.extra);
            if (!g.cccd && !g.name) { fail.push(file.name); return; }
            if (checkDup(g.cccd, g.name).kind === 'dup') { dup++; return; }
            g.thumb = res.thumb; g.ocrText = res.lines.join(' | ');
            touch(g); guests.push(g); ocr++; save();
          });
        }).catch(function (err) { console.error(err); fail.push(file.name); });
      });
    }, Promise.resolve()); }).then(function () {
      render();
      sess.qr += ok; sess.dup += dup; sess.fail += fail.length;
      if (queued) { kickQueue(); return; }
      if (useAI) { finishSess(); return; }
      var parts = [];
      if (ok) parts.push(ok + ' khách từ mã QR');
      if (ocr) parts.push(ocr + ' khách đọc từ chữ (xem kỹ ô đỏ)');
      if (dup) parts.push(dup + ' trùng');
      if (fail.length) parts.push(fail.length + ' ảnh không đọc được');
      sess = newSess();
      toast(parts.length ? 'Đã thêm: ' + parts.join(', ') : 'Không đọc được ảnh', ocr || fail.length ? 6000 : 3000);
    });
  };

  // Kho ảnh tạm trong máy (IndexedDB)
  var IDB = (function () {
    var dbp;
    function db() {
      return dbp || (dbp = new Promise(function (res, rej) {
        var r = indexedDB.open('qrcccd', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('img'); };
        r.onsuccess = function () { res(r.result); }; r.onerror = function () { dbp = null; rej(r.error); };
      }));
    }
    function tx(mode, fn) {
      return db().then(function (d) {
        return new Promise(function (res, rej) {
          var t = d.transaction('img', mode), req = fn(t.objectStore('img'));
          t.oncomplete = function () { res(req && req.result); }; t.onerror = function () { rej(t.error); };
        });
      });
    }
    return {
      put: function (k, v) { return tx('readwrite', function (s) { return s.put(v, k); }); },
      get: function (k) { return tx('readonly', function (s) { return s.get(k); }); },
      del: function (k) { return tx('readwrite', function (s) { return s.delete(k); }); }
    };
  })();

  // Hàng đợi: [{rid, t, qr, st: 'queued'|'sent', sentAt, tries}]
  var QKEY = 'qrcccd.queue';
  function getQ() { try { return JSON.parse(localStorage.getItem(QKEY)) || []; } catch (e) { return []; } }
  function setQ(q) { localStorage.setItem(QKEY, JSON.stringify(q)); }
  function updQ(rid, fn) { var q = getQ(); q.forEach(function (x) { if (x.rid === rid) fn(x); }); setQ(q); }
  function dropQ(rid) { setQ(getQ().filter(function (x) { return x.rid !== rid; })); IDB.del(rid).catch(function () {}); }
  function newSess() { return { qr: 0, ai: 0, dup: 0, room: 0, back: 0, skip: 0, fail: 0, err: '' }; }
  var sess = newSess(), qBusy = false, qTimer = null, wakeLock = null;
  var SENT_WAIT = 7 * 60000; // quá 7 phút chưa có kết quả → gửi lại (máy chủ trả kết quả cũ nếu đã đọc)

  function wakeOn() {
    if (wakeLock || !navigator.wakeLock || document.visibilityState !== 'visible') return;
    navigator.wakeLock.request('screen').then(function (w) { wakeLock = w; w.addEventListener('release', function () { wakeLock = null; }); }).catch(function () {});
  }
  function wakeOff() { if (wakeLock) { wakeLock.release().catch(function () {}); wakeLock = null; } }
  function post(c, body) {
    body.key = c.key;
    return fetch(c.url, { method: 'POST', body: JSON.stringify(body) }).then(function (r) { return r.json(); });
  }
  function kickQueue() {
    clearTimeout(qTimer);
    if (qBusy || !U) return;
    var c = syncCfg();
    if (!getQ().length) { wakeOff(); return; }
    if (!c.url || !c.key || !navigator.onLine || document.visibilityState !== 'visible') return;
    qBusy = true; wakeOn();
    stepQueue(c).catch(function (e) { console.warn(e); }).then(function () {
      qBusy = false;
      var q = getQ();
      if (!q.length) { wakeOff(); finishSess(); }
      else if (q.some(function (x) { return x.st === 'queued'; })) kickQueue();
      else qTimer = setTimeout(kickQueue, 10000); // còn ảnh đang chờ máy chủ trả lời
    });
  }
  function stepQueue(c) {
    var q = getQ(), sent = q.filter(function (x) { return x.st === 'sent'; });
    var n = q.length;
    // 1) Ảnh đã gửi mà chưa nhận kết quả (vd bị tắt màn hình) → hỏi máy chủ
    var p = !sent.length ? Promise.resolve() : post(c, { action: 'results', rids: sent.map(function (x) { return x.rid; }) }).then(function (res) {
      var R = (res && res.results) || {};
      return sent.reduce(function (pp, x) {
        return pp.then(function () {
          if (R[x.rid]) return handleResult(x.rid, R[x.rid]);
          if (Date.now() - (x.sentAt || 0) > SENT_WAIT) updQ(x.rid, function (y) { y.st = 'queued'; });
        });
      }, Promise.resolve());
    }).catch(function (e) { console.warn(e); });
    // 2) Gửi ảnh kế tiếp
    return p.then(function () {
      var item = getQ().filter(function (x) { return x.st === 'queued'; })[0];
      if (!item) return;
      if (item.tries >= 3) { sess.fail++; dropQ(item.rid); return; }
      updQ(item.rid, function (y) { y.st = 'sent'; y.sentAt = Date.now(); y.tries = (y.tries || 0) + 1; });
      toast('Claude đang đọc ảnh… (còn ' + getQ().length + ' ảnh)', 120000);
      return IDB.get(item.rid).then(function (data) {
        if (!data) { dropQ(item.rid); return; }
        return post(c, { action: 'read', rid: item.rid, image: data }).then(function (res) {
          return handleResult(item.rid, res);
        }, function (err) {
          // lỗi mạng / bị tắt màn hình: giữ lại, lần sau hỏi máy chủ
          console.warn(err);
          if (!/load failed|failed to fetch|networkerror|abort/i.test(err.message)) sess.err = err.message;
        });
      });
    });
  }
  function handleResult(rid, res) {
    var item = getQ().filter(function (x) { return x.rid === rid; })[0];
    if (!item) return Promise.resolve(); // đã xử lý rồi
    if (!res || res.error) {
      sess.err = (res && res.error) || 'không rõ'; sess.fail++; dropQ(rid); return Promise.resolve();
    }
    var cards = res.cards || (res.card ? (res.card.is_id_card === false ? [] : [res.card]) : null);
    if (!cards) { sess.err = 'Apps Script chưa cập nhật bản đọc ảnh'; sess.fail++; dropQ(rid); return Promise.resolve(); }
    return IDB.get(rid).then(function (data) { return data ? loadImage(data) : null; }).catch(function () { return null; }).then(function (img) {
      if (!getQ().some(function (x) { return x.rid === rid; })) return; // xử lý song song đã xong trước
      var got = 0, names = [];
      cards.forEach(function (k) {
        var r = mapCard(k, img, res.model);
        var g = Core.guestFromOCR(r.parsed, U, new Date(item.t), r.extra);
        if (!g.cccd && !g.name) return;
        got++;
        if (g.cccd && g.cccd === item.qr) return; // chính thẻ đã đọc bằng QR
        var d = checkDup(g.cccd, g.name), old = d.kind === 'dup' ? d.old : null;
        if (d.back) sess.back++;
        if (old) {
          // khách đã có: nếu ảnh này có thẻ phòng mà khách chưa có số phòng → điền vào
          var rm = String(k.room || '').replace(/[^0-9A-Za-z]/g, '');
          if (rm && !String(old.room || '').trim()) { old.room = rm; touch(old); sess.room++; } else sess.dup++;
          return;
        }
        g.thumb = r.thumb; g.ocrText = 'Claude: ' + (res.model || ''); g.src = 'ai';
        var room = String(k.room || '').replace(/[^0-9A-Za-z]/g, '');
        if (room) g.room = room;
        if (r.addrUnsure && g.detail) { g.warn.detail = 'Claude chưa chắc địa chỉ — so với ảnh'; g.ocrVals.detail = g.detail; }
        touch(g); guests.push(g); sess.ai++; names.push(g.name);
      });
      if (!got && !item.qr) sess.fail++;
      if (item.h) setImg(item.h, function (r) { r.names = r.names.concat(names); });
      dropQ(rid); save(); renderSafe();
    });
  }
  function finishSess() {
    var s = sess, parts = [];
    sess = newSess();
    if (s.qr) parts.push(s.qr + ' khách từ mã QR');
    if (s.ai) parts.push(s.ai + ' khách do Claude đọc (xem ô đỏ)');
    if (s.room) parts.push('điền số phòng cho ' + s.room + ' khách đã có');
    if (s.back) parts.push(s.back + ' khách quay lại (lượt mới)');
    if (s.dup) parts.push(s.dup + ' trùng');
    if (s.skip) parts.push('bỏ qua ' + s.skip + ' ảnh đã gửi');
    if (s.fail) parts.push(s.fail + ' ảnh không đọc được');
    if (s.err) parts.push('Claude lỗi: ' + s.err);
    if (parts.length) { var msg = parts.join(', '); toast((s.qr || s.ai ? 'Đã thêm: ' + msg : msg.charAt(0).toUpperCase() + msg.slice(1)), s.fail || s.err ? 7000 : 4000); }
  }
  function mapCard(k, img, model) {
    var uns = k.unsure || [];
    var cccd = String(k.cccd || '').replace(/\D/g, '');
    var parsed = {
      name: String(k.name || '').trim().toUpperCase(), nameUnsure: uns.indexOf('name') >= 0,
      dob: Core.parseDMY(k.dob || '') ? k.dob : '', gender: k.gender === 'Nam' ? 'M - Nam' : (k.gender === 'Nữ' ? 'F - Nữ' : ''),
      cccd: cccd, address: String(k.address || '').trim(), loai: AI_LOAI[k.loai] || '1 - Thẻ CCCD'
    };
    if (!parsed.gender && /^\d{12}$/.test(cccd)) { parsed.gender = +cccd[3] % 2 ? 'F - Nữ' : 'M - Nam'; parsed.genderGuess = true; }
    var thumb = '';
    if (img) {
      var box = cardBox(k.card_box);
      [[1100, 0.75], [960, 0.72], [840, 0.68], [720, 0.64], [600, 0.6], [480, 0.55], [400, 0.5]].some(function (o) { thumb = shrink(img, o[0], o[1], box); return thumb.length <= 45000; });
    }
    return { parsed: parsed, extra: { cccdUnsure: uns.indexOf('cccd') >= 0, dobUnsure: uns.indexOf('dob') >= 0 }, thumb: thumb, addrUnsure: uns.indexOf('address') >= 0 };
  }

  // Thu nhỏ ảnh về cạnh dài ≤ max, trả dataURL JPEG
  // box (tuỳ chọn) = vùng cắt theo tỉ lệ 0–1 {x0,y0,x1,y1}
  function shrink(img, max, q, box) {
    var W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
    var sx = 0, sy = 0, sw = W, sh = H;
    if (box) { sx = box.x0 * W; sy = box.y0 * H; sw = (box.x1 - box.x0) * W; sh = (box.y1 - box.y0) * H; }
    var s = Math.min(1, max / Math.max(sw, sh));
    var cv = document.createElement('canvas'); cv.width = Math.round(sw * s); cv.height = Math.round(sh * s);
    cv.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', q);
  }
  // Khung thẻ Claude báo → nới lề 5%, kiểm tra hợp lý; không hợp lý thì dùng cả ảnh
  function cardBox(b) {
    if (!b || !(b.x1 > b.x0) || !(b.y1 > b.y0)) return null;
    var m = 0.05, r = { x0: Math.max(0, b.x0 - m), y0: Math.max(0, b.y0 - m), x1: Math.min(1, b.x1 + m), y1: Math.min(1, b.y1 + m) };
    var area = (r.x1 - r.x0) * (r.y1 - r.y0);
    return area > 0.01 && area < 0.97 ? r : null;
  }
  var AI_LOAI = { CCCD: '1 - Thẻ CCCD', CAN_CUOC: '8 - Thẻ Căn Cước', CMND: '2 - Thẻ CMND', VNEID: '1 - Thẻ CCCD', KHAC: '1 - Thẻ CCCD' };
  function loadImage(file) {
    return new Promise(function (res, rej) {
      var isStr = typeof file === 'string', url = isStr ? file : URL.createObjectURL(file), img = new Image();
      img.onload = function () { res(img); if (!isStr) setTimeout(function () { URL.revokeObjectURL(url); }, 1000); };
      img.onerror = function () { rej(new Error('ảnh lỗi')); };
      img.src = url;
    });
  }
  function qrFromImage(img) {
    var W = img.naturalWidth, H = img.naturalHeight;
    // vùng thử: cả ảnh, nửa phải, góc trên phải (vị trí QR trên mặt trước thẻ), nửa trên
    var regions = [[0, 0, 1, 1], [0.5, 0, 0.5, 1], [0.45, 0, 0.55, 0.6], [0, 0, 1, 0.6], [0.6, 0, 0.4, 0.45]];
    var sizes = [1200, 2000, 2800];
    var cv = document.createElement('canvas'), ctx = cv.getContext('2d', { willReadFrequently: true });
    for (var si = 0; si < sizes.length; si++) {
      for (var ri = 0; ri < regions.length; ri++) {
        var r = regions[ri], sw = W * r[2], sh = H * r[3];
        var scale = Math.min(1, sizes[si] / Math.max(sw, sh));
        if (si > 0 && scale === 1 && Math.max(sw, sh) <= sizes[si - 1]) continue; // đã thử ở cỡ gốc
        cv.width = Math.round(sw * scale); cv.height = Math.round(sh * scale);
        ctx.drawImage(img, W * r[0], H * r[1], sw, sh, 0, 0, cv.width, cv.height);
        var t = decodeQR(ctx, cv.width, cv.height, si === sizes.length - 1 ? 'attemptBoth' : 'dontInvert');
        if (t && Core.parseQR(t)) return t;
      }
    }
    return null;
  }

  // ---------- Nhập tay ----------
  $('#btnManual').onclick = function () {
    if (!U) return;
    newBatch();
    var g = Core.emptyGuest(new Date()); touch(g); guests.push(g); save(); openIds[g.id] = true; render();
    setTimeout(function () { var el = document.getElementById('c-' + g.id); if (el) el.scrollIntoView({ behavior: 'smooth' }); }, 50);
  };

  // ---------- Hiển thị danh sách ----------
  function toISO(d) { var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(d || ''); return m ? m[3] + '-' + m[2] + '-' + m[1] : ''; }
  function fromISO(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? m[3] + '/' + m[2] + '/' + m[1] : ''; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function opts(list, val, blank) {
    var h = blank ? '<option value="">— chọn —</option>' : '';
    list.forEach(function (o) { h += '<option' + (o === val ? ' selected' : '') + '>' + esc(o) + '</option>'; });
    if (val && list.indexOf(val) < 0) h += '<option selected>' + esc(val) + '</option>';
    return h;
  }
  function wardOpts(g) {
    var code = (g.province || '').split(' - ')[0], all = (U.wards[code] || []).map(function (w) { return w[0]; });
    var h = '<option value="">— chọn phường/xã —</option>';
    var sug = (g.wardOptions || []).filter(function (w) { return all.indexOf(w) >= 0; });
    if (sug.length > 1) h += '<optgroup label="Gợi ý theo địa chỉ cũ">' + opts(sug, g.ward) + '</optgroup><optgroup label="Tất cả">';
    all.forEach(function (w) { h += '<option' + (w === g.ward && sug.length <= 1 ? ' selected' : '') + '>' + esc(w) + '</option>'; });
    if (sug.length > 1) h += '</optgroup>';
    return h;
  }
  var FIELDS = [
    ['name', 'Họ tên', 'text'], ['dob', 'Ngày sinh (dd/mm/yyyy)', 'dob'], ['gender', 'Giới tính', 'gt'],
    ['cccd', 'Số CCCD', 'num'], ['loai', 'Loại giấy tờ', 'loai'],
    ['province', 'Tỉnh / Thành phố', 'prov'], ['ward', 'Phường / Xã / Đặc khu', 'ward'], ['detail', 'Địa chỉ chi tiết', 'text'],
    ['arrive', 'Ngày đến', 'date'], ['leave', 'Ngày đi dự kiến', 'date'], ['room', 'Số phòng', 'text'],
    ['lydo', 'Lý do cư trú', 'lydo'], ['noi', 'Nơi cư trú hiện nay', 'noi'], ['phone', 'Số điện thoại', 'tel'], ['note', 'Ghi chú', 'text']
  ];
  function fieldHTML(g, f) {
    var k = f[0], t = f[2], v = g[k] || '', inp;
    var a = ' data-k="' + k + '"';
    if (t === 'gt') inp = '<select' + a + '>' + opts(U.lists.gt, v, true) + '</select>';
    else if (t === 'loai') inp = '<select' + a + '>' + opts(U.lists.loai, v, true) + '</select>';
    else if (t === 'lydo') inp = '<select' + a + '>' + opts(U.lists.lydo, v, true) + '</select>';
    else if (t === 'noi') inp = '<select' + a + '>' + opts(U.lists.noi, v, true) + '</select>';
    else if (t === 'prov') inp = '<select' + a + '>' + opts(U.provinces.map(function (p) { return p[0]; }), v, true) + '</select>';
    else if (t === 'ward') inp = '<select' + a + '>' + wardOpts(g) + '</select>';
    else if (t === 'date') inp = '<input type="date"' + a + ' value="' + toISO(v) + '">';
    else if (t === 'dob' || t === 'num') inp = '<input inputmode="numeric" autocomplete="off"' + a + ' value="' + esc(v) + '">';
    else if (t === 'tel') inp = '<input type="tel"' + a + ' value="' + esc(v) + '">';
    else inp = '<input autocomplete="off"' + a + ' value="' + esc(v) + '">';
    return '<div class="f" data-f="' + k + '"><label>' + f[1] + '</label>' + inp + '<div class="msg"></div></div>';
  }
  function cardHTML(g, i) {
    var h = '<div class="card' + (openIds[g.id] ? ' open' : '') + '" id="c-' + g.id + '" data-id="' + g.id + '">';
    h += '<div class="sum"><label class="pick"><input type="checkbox" class="pk"' + (sel[g.id] ? ' checked' : '') + '><span></span></label><div class="no">' + (i + 1) + '</div><div class="info"><div class="nmr">' + srcIcon(g) + '<div class="nm"></div></div><div class="sub"></div></div><span class="yw" title="Chưa có số phòng">!</span><span class="rm"></span><span class="nw">Mới</span><span class="xp">Đã xuất</span><span class="badge"></span></div><div class="det">';
    if (g.thumb) h += '<img class="thumb" src="' + g.thumb + '" alt="Ảnh thẻ">';
    var pairs = { dob: 'gender', arrive: 'leave' };
    for (var j = 0; j < FIELDS.length; j++) {
      var f = FIELDS[j];
      if (pairs[f[0]]) { h += '<div class="row2">' + fieldHTML(g, f) + fieldHTML(g, FIELDS[++j]) + '</div>'; if (f[0] === 'arrive') h += nightChips('nt', nightsOf(g)); }
      else h += fieldHTML(g, f);
    }
    if (g.rawAddress) h += '<div class="raw">Địa chỉ trên thẻ: ' + esc(g.rawAddress) + '</div>';
    h += '<button class="fold">▲ Thu gọn</button><button class="del">Xoá khách này</button></div></div>';
    return h;
  }
  function refreshCard(el, g) {
    var p = Core.problems(g, U), n = Object.keys(p).length;
    el.classList.toggle('bad', n > 0);
    el.classList.toggle('exp', !!g.exported);
    el.classList.toggle('isnew', !!isNew(g));
    el.querySelector('.nm').textContent = g.name || '(chưa có tên)';
    var nn = nightsOf(g);
    el.querySelector('.sub').textContent = (g.cccd || '—') + ' · ' + (g.arrive || '?').slice(0, 5) + '→' + (g.leave || '?').slice(0, 5) + (nn ? ' · ' + nn + ' đêm' : '');
    el.querySelectorAll('.nt').forEach(function (b) { b.classList.toggle('on', +b.getAttribute('data-n') === nn); });
    var b = el.querySelector('.badge'); b.textContent = n ? n + ' ô đỏ' : 'Đủ'; b.classList.toggle('r', n > 0);
    var noRoom = !String(g.room || '').trim();
    el.classList.toggle('noroom', noRoom);
    var rf = el.querySelector('.f[data-f="room"]'); if (rf) { rf.classList.toggle('yel', noRoom); rf.classList.toggle('grn', !noRoom); }
    el.querySelector('.rm').textContent = noRoom ? '' : 'P.' + String(g.room).trim();
    el.querySelectorAll('.f').forEach(function (f) {
      var k = f.getAttribute('data-f');
      f.classList.toggle('err', !!p[k]);
      var m = f.querySelector('.msg'); m.textContent = p[k] || '';
      if (p[k] && g.warn && g.warn[k] && g.ocrVals && g[k] === g.ocrVals[k] && g[k]) {
        var bt = document.createElement('button'); bt.className = 'okbtn'; bt.textContent = '✓ Đúng rồi'; bt.setAttribute('data-ok', k); m.appendChild(bt);
      }
    });
  }
  // Ngày dạng số yyyymmdd để so sánh; khách nhóm theo NGÀY ĐẾN
  function dayKey(dmy) { var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dmy || ''); return m ? +(m[3] + m[2] + m[1]) : 0; }
  function todayKey() { return dayKey(Core.fmtDate(new Date())); }
  // Khách thuộc danh sách hôm nay: ngày đến = hôm nay (chưa có ngày đến → thêm vào hôm nay)
  function isTodayGuest(g) { var k = dayKey(g.arrive), tk = todayKey(); return k ? k === tk : dayKey(Core.fmtDate(new Date(g.created || 0))) === tk; }
  var WD = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  function dayTitle(key, today) {
    if (!key) return 'Chưa có ngày đến';
    var s = String(key), d = new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8));
    var dd = s.slice(6, 8) + '/' + s.slice(4, 6);
    var t = Core.parseDMY(Core.fmtDate(new Date())), diff = Math.round((d - t) / 864e5);
    if (diff === 0) return 'Hôm nay ' + dd;
    if (diff === -1) return 'Hôm qua ' + dd;
    if (diff === 1) return 'Ngày mai ' + dd;
    return WD[d.getDay()] + ', ' + dd + '/' + s.slice(0, 4);
  }
  function render() {
    if (!U) return;
    var list = $('#list'), today = todayKey();
    $('#count').textContent = guests.length + ' khách';
    var notYet = guests.filter(function (g) { return !g.exported && isTodayGuest(g); }).length; // = số khách nút Xuất sẽ xuất
    $('#btnExport').textContent = '⬇️ Xuất Excel' + (notYet ? ' (' + notYet + ')' : '');
    if (!guests.length) { sel = {}; view = []; updSel(); list.innerHTML = '<p class="empty">Chưa có khách. Bấm <b>Quét mã QR</b> hoặc <b>Chọn ảnh</b> thẻ căn cước.</p>'; return; }
    Object.keys(sel).forEach(function (id) { if (!guests.some(function (g) { return g.id === id; })) delete sel[id]; });
    // nhóm: hôm nay & tương lai trước, rồi các ngày cũ (mới → cũ)
    var groups = {};
    if (guests.some(function (g) { return rank[g.id] === undefined; })) resort();
    guests.forEach(function (g) { var k = dayKey(g.arrive); (groups[k] = groups[k] || []).push(g); });
    Object.keys(groups).forEach(function (k) { groups[k].sort(function (a, b) { return rank[a.id] - rank[b.id]; }); });
    var keys = Object.keys(groups).map(Number).sort(function (x, y) {
      var ox = x >= today ? 0 : 1, oy = y >= today ? 0 : 1;
      return ox !== oy ? ox - oy : (ox === 0 ? x - y : y - x);
    });
    var h = '<label class="pickall"><input type="checkbox" id="pickAll"><span></span> Chọn tất cả</label>', n = 0;
    view = [];
    keys.forEach(function (k) {
      var gs = groups[k], old = k && k < today, open = old ? !!openDays[k] : true;
      var done = gs.filter(function (g) { return g.exported; }).length;
      h += '<div class="day' + (old ? ' old' : '') + (open ? ' open' : '') + '" data-day="' + k + '"><div class="dayh">' +
        '<label class="pickall pickday" title="Chọn tất cả khách ngày này"><input type="checkbox" class="pkd"><span></span></label>' +
        (old ? '<span class="car">' + (open ? '▼' : '▶') + '</span>' : '') +
        '<b>' + esc(dayTitle(k, today)) + '</b><span class="dc">' + gs.length + ' khách' + (done ? ' · ' + (done === gs.length ? 'đã xuất hết' : done + ' đã xuất') : '') + '</span></div>';
      var byN = {};
      gs.forEach(function (g) { var nn = nightsOf(g); (byN[nn] = byN[nn] || []).push(g); });
      Object.keys(byN).map(Number).sort(function (a, b) { return (a || 99) - (b || 99); }).forEach(function (nn) {
        h += '<div class="nh">' + (nn ? nn + ' đêm' : 'Chưa rõ số đêm') + ' · ' + byN[nn].length + ' khách</div>';
        byN[nn].forEach(function (g) { h += cardHTML(g, n++); view.push(g); });
      });
      h += '</div>';
    });
    list.innerHTML = h;
    list.querySelectorAll('.card').forEach(function (el, i) { refreshCard(el, view[i]); });
    updSel();
  }
  function updSel() {
    var n = Object.keys(sel).length, b = $('#btnClear'), all = $('#pickAll');
    b.textContent = n ? 'Xoá ' + n + ' khách đã chọn' : 'Xoá danh sách';
    var bk = $('#bulk'); bk.hidden = !n; $('#bulkN').textContent = 'Sửa ' + n + ' khách đã chọn';
    if (!n) { bulkN = 0; $('#bulkRoom').value = ''; bk.querySelectorAll('.bnt').forEach(function (x) { x.classList.remove('on'); }); }
    document.body.style.paddingBottom = (document.querySelector('footer').offsetHeight + 16) + 'px';
    if (all) { all.checked = n > 0 && n === guests.length; all.indeterminate = n > 0 && n < guests.length; }
    $('#list').querySelectorAll('.day').forEach(function (d) { // ô tick từng ngày
      var c = d.querySelector('.pkd'); if (!c) return;
      var ids = dayIds(d), m = ids.filter(function (id) { return sel[id]; }).length;
      c.checked = m > 0 && m === ids.length; c.indeterminate = m > 0 && m < ids.length;
    });
  }
  function dayIds(d) { return Array.prototype.map.call(d.querySelectorAll('.card'), function (c) { return c.getAttribute('data-id'); }); }
  var pendingRender = false;
  function renderSafe() {
    var a = document.activeElement;
    if (a && $('#list').contains(a) && /INPUT|SELECT/.test(a.tagName)) { pendingRender = true; return; }
    pendingRender = false; render();
  }
  $('#list').addEventListener('focusout', function () {
    setTimeout(function () { if (pendingRender) renderSafe(); }, 300);
  });
  function guestOf(el) { var c = el.closest('.card'); if (!c) return null; var id = c.getAttribute('data-id'); for (var i = 0; i < guests.length; i++) if (guests[i].id === id) return { g: guests[i], i: i, el: c }; return null; }

  $('#list').addEventListener('change', function (e) {
    if (e.target.id === 'pickAll') {
      sel = {}; if (e.target.checked) guests.forEach(function (g) { sel[g.id] = 1; });
      $('#list').querySelectorAll('.pk').forEach(function (c) { c.checked = e.target.checked; });
      updSel(); return;
    }
    if (e.target.classList.contains('pkd')) {
      var d = e.target.closest('.day'), on = e.target.checked;
      dayIds(d).forEach(function (id) { if (on) sel[id] = 1; else delete sel[id]; });
      d.querySelectorAll('.pk').forEach(function (c) { c.checked = on; });
      updSel(); return;
    }
    if (e.target.classList.contains('pk')) {
      var x = guestOf(e.target); if (!x) return;
      if (e.target.checked) sel[x.g.id] = 1; else delete sel[x.g.id];
      updSel();
    }
  });
  $('#list').addEventListener('click', function (e) {
    if (e.target.closest('.pick, .pickall')) return; // ô tick: chỉ chọn, không mở thẻ
    var dh = e.target.closest('.day.old .dayh');
    if (dh) { var dk = dh.parentNode.getAttribute('data-day'); openDays[dk] = !openDays[dk]; render(); return; }
    var x = guestOf(e.target); if (!x) return;
    if (e.target.classList.contains('nt')) {
      if (!setNights(x.g, +e.target.getAttribute('data-n'))) return toast('Chọn ngày đến trước');
      delete x.g.exported; touch(x.g); save();
      var li = x.el.querySelector('input[data-k="leave"]'); if (li) li.value = toISO(x.g.leave);
      refreshCard(x.el, x.g); return;
    }
    var okk = e.target.getAttribute('data-ok');
    if (okk) { delete x.g.warn[okk]; touch(x.g); save(); refreshCard(x.el, x.g); return; }
    if (e.target.closest('.sum')) { openIds[x.g.id] = !openIds[x.g.id]; x.el.classList.toggle('open'); }
    else if (e.target.classList.contains('fold')) {
      // Thu gọn: giữ nguyên thứ tự danh sách, chỉ đóng thẻ và đưa dòng tên khách về tầm nhìn
      delete openIds[x.g.id];
      var id = x.g.id; render(); // xếp lại vào đúng nhóm số đêm (thứ tự trong nhóm giữ nguyên)
      var ne = document.getElementById('c-' + id);
      if (ne) { var top = ne.getBoundingClientRect().top; if (top < 70 || top > innerHeight - 160) ne.scrollIntoView({ block: 'center' }); }
    }
    else if (e.target.classList.contains('del')) {
      if (confirm('Xoá khách ' + (x.g.name || '') + '?')) { removeGuest(x.g.id); save(); render(); }
    }
  });
  function onEdit(e) {
    var k = e.target.getAttribute('data-k'); if (!k) return;
    var x = guestOf(e.target); if (!x) return;
    var v = e.target.value;
    if (e.target.type === 'date') v = fromISO(v);
    if (k === 'dob' && /^\d{8}$/.test(v)) { v = v.slice(0, 2) + '/' + v.slice(2, 4) + '/' + v.slice(4); e.target.value = v; }
    if (k === 'name' && e.type === 'change') { v = v.trim().replace(/\s+/g, ' ').toLocaleUpperCase('vi'); e.target.value = v; }
    if (k === 'cccd') v = v.replace(/\D/g, '');
    if (x.g[k] !== v && x.g.exported) { delete x.g.exported; setTimeout(renderSafe, 0); } // sửa sau khi xuất → cần xuất lại
    x.g[k] = v;
    if (k === 'province' && e.type === 'change') {
      x.g.ward = ''; x.g.wardOptions = [];
      x.el.querySelector('select[data-k="ward"]').innerHTML = wardOpts(x.g);
    }
    touch(x.g); save(); refreshCard(x.el, x.g);
  }
  $('#list').addEventListener('input', onEdit);
  $('#list').addEventListener('change', onEdit);

  // ---------- Sửa hàng loạt (số đêm, số phòng) ----------
  var bulkN = 0;
  $('#bulkNights').innerHTML = nightChips('bnt', 0);
  $('#bulkNights').addEventListener('click', function (e) {
    var b = e.target.closest('.bnt'); if (!b) return;
    var n = +b.getAttribute('data-n'); bulkN = bulkN === n ? 0 : n;
    this.querySelectorAll('.bnt').forEach(function (x) { x.classList.toggle('on', +x.getAttribute('data-n') === bulkN); });
  });
  $('#bulkApply').onclick = function () {
    var room = $('#bulkRoom').value.trim(), ids = Object.keys(sel);
    if (!bulkN && !room) return toast('Chọn số đêm hoặc nhập số phòng');
    var noDate = 0;
    guests.forEach(function (g) {
      if (!sel[g.id]) return;
      if (bulkN && !setNights(g, bulkN)) noDate++;
      if (room) g.room = room;
      delete g.exported; touch(g);
    });
    sel = {}; save(); resort(); render(); // tự xếp lại theo nhóm số đêm
    toast('Đã sửa ' + ids.length + ' khách' + (noDate ? ' (' + noDate + ' khách chưa có ngày đến nên chưa đổi số đêm)' : ''), 4000);
  };

  // ---------- Xuất Excel ----------
  function stamp() { var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; }; return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()); }
  $('#btnExport').onclick = function () {
    if (!guests.length) return toast('Chưa có khách nào');
    var NL = String.fromCharCode(10), label = {};
    // Chọn khách để xuất: đã tick → các khách đã tick; không tick → khách CHƯA xuất
    var ids = Object.keys(sel), list;
    if (ids.length) list = view.filter(function (g) { return sel[g.id]; });
    else {
      // Không tick → chỉ khách HÔM NAY chưa xuất (qua ngày mới thì khách ngày cũ không bị xuất chung)
      list = view.filter(function (g) { return !g.exported && isTodayGuest(g); });
      if (!list.length) {
        var oldLeft = view.filter(function (g) { return !g.exported && !isTodayGuest(g); }).length;
        toast(oldLeft ? 'Hôm nay chưa có khách mới cần xuất. Còn ' + oldLeft + ' khách ngày cũ chưa xuất — muốn xuất: tick chọn rồi bấm Xuất Excel.'
                      : 'Khách hôm nay đã xuất hết. Muốn xuất lại: tick chọn khách rồi bấm Xuất Excel.', 7000);
        return;
      }
    }
    FIELDS.forEach(function (f) { label[f[0]] = f[1].replace(/ \(.*\)$/, ''); });
    var bad = [], noRoom = [];
    list.forEach(function (g) {
      var who = (view.indexOf(g) + 1) + '. ' + (g.name || '(chưa có tên)');
      var ks = Object.keys(Core.problems(g, U));
      if (ks.length) bad.push('• ' + who + ': ' + ks.map(function (k) { return label[k] || k; }).join(', '));
      if (!String(g.room || '').trim()) noRoom.push('• ' + who);
    });
    if (bad.length || noRoom.length) {
      var msg = '';
      if (bad.length) msg += 'THIẾU / SAI DỮ LIỆU (' + bad.length + ' khách, sẽ tô đỏ trong Excel):' + NL + bad.join(NL) + NL + NL;
      if (noRoom.length) msg += 'CHƯA CÓ SỐ PHÒNG (' + noRoom.length + ' khách):' + NL + noRoom.join(NL) + NL + NL;
      if (!confirm(msg + 'Vẫn xuất file?')) return;
    }
    list = list.slice().sort(function (a, b) { return (a.created || 0) - (b.created || 0); }); // Excel: theo giờ nhận khách
    Core.buildXlsx(JSZip, TEMPLATE, list, U).then(function (bytes) {
      var name = 'tblt_vn_import_' + stamp() + '.xlsx';
      var type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      var file = new File([bytes], name, { type: type });
      showExport(file, list);
    }).catch(function (e) { toast('Lỗi tạo file: ' + e.message, 6000); });
  };
  function markExported(list) {
    var t = Date.now();
    list.forEach(function (g) { g.exported = t; touch(g); });
    sel = {}; save(); render();
    toast('Đã đánh dấu ' + list.length + ' khách "Đã xuất"');
  }
  function showExport(file, list) {
    var box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:40;display:flex;align-items:flex-end';
    var canShare = navigator.canShare && navigator.canShare({ files: [file] });
    box.innerHTML = '<div style="background:#fff;width:100%;padding:18px 16px calc(18px + env(safe-area-inset-bottom));border-radius:18px 18px 0 0">' +
      '<div style="font-weight:700;margin-bottom:4px">Đã tạo file Excel (' + list.length + ' khách)</div><div style="font-size:13px;color:#667085;margin-bottom:14px">' + esc(file.name) + '</div>' +
      (canShare ? '<button id="xShare" class="primary" style="width:100%;margin-bottom:8px;padding:14px">Gửi file (Zalo, Mail, AirDrop…)</button>' : '') +
      '<button id="xDown" style="width:100%;margin-bottom:8px;padding:14px">Lưu vào máy (Tệp)</button>' +
      '<button id="xClose" style="width:100%;padding:12px;border:none;color:#667085">Đóng</button></div>';
    document.body.appendChild(box);
    var close = function () { box.remove(); };
    box.querySelector('#xClose').onclick = close;
    if (canShare) box.querySelector('#xShare').onclick = function () {
      navigator.share({ files: [file], title: file.name }).then(function () { close(); markExported(list); }).catch(function (e) { if (e.name !== 'AbortError') toast('Không gửi được: ' + e.message); });
    };
    box.querySelector('#xDown').onclick = function () {
      var url = URL.createObjectURL(file), a = document.createElement('a');
      a.href = url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 10000); close(); markExported(list);
    };
  }

  $('#btnClear').onclick = function () {
    if (!guests.length) return;
    var ids = Object.keys(sel);
    if (ids.length) {
      var names = guests.filter(function (g) { return sel[g.id]; }).map(function (g) { return g.name || '(chưa có tên)'; });
      var NL = String.fromCharCode(10);
      if (confirm('Xoá ' + ids.length + ' khách đã chọn?' + NL + names.slice(0, 8).join(NL) + (names.length > 8 ? NL + '…' : '') + NL + '(xoá trên mọi máy đang đồng bộ)')) {
        ids.forEach(function (id) { removeGuest(id); delete openIds[id]; }); sel = {}; save(); render();
      }
      return;
    }
    if (confirm('Xoá toàn bộ ' + guests.length + ' khách? (xoá trên mọi máy đang đồng bộ — nên xoá sau khi đã khai báo xong)')) {
      guests.slice().forEach(function (g) { removeGuest(g.id); }); openIds = {}; save(); render();
    }
  };

  // ---------- Đồng bộ qua Google Sheet (Apps Script) ----------
  var syncing = false, syncAgain = false, syncTimer = null, syncState = '';
  function syncCfg() { return { url: localStorage.getItem('qrcccd.syncUrl') || SYNC_URL_DEFAULT, key: localStorage.getItem('qrcccd.syncKey') || '' }; }
  function setSync(state, text) {
    syncState = state; var el = $('#sync');
    el.className = 'sync ' + state; el.textContent = text;
  }
  function scheduleSync(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(sync, ms == null ? 800 : ms); }
  function purgeOld() {
    var lim = keepFrom(), before = guests.length;
    guests = guests.filter(function (g) { return !g.created || g.created >= lim; });
    if (guests.length !== before) { persist(); renderSafe(); }
  }
  function sync() {
    var c = syncCfg();
    if (!c.url || !c.key) { setSync('off', '☁︎ Chưa đồng bộ'); return; }
    if (syncing) { syncAgain = true; return; }
    if (!navigator.onLine) { setSync('err', '☁︎ Mất mạng'); return; }
    syncing = true; setSync('busy', '☁︎ Đang đồng bộ…');
    var sent = {}, changes = [];
    Object.keys(dirty).forEach(function (id) {
      var g = guests.filter(function (x) { return x.id === id; })[0];
      if (!g) { delete dirty[id]; return; }
      var d = {}; Object.keys(g).forEach(function (k) { if (k !== 'thumb') d[k] = g[k]; });
      sent[id] = g.u; changes.push({ id: id, created: g.created, u: g.u, deleted: false, data: JSON.stringify(d), thumb: g.thumb || '' });
    });
    var sentT = {};
    Object.keys(tombs).forEach(function (id) { sentT[id] = tombs[id]; changes.push({ id: id, u: tombs[id], deleted: true }); });
    var since = +localStorage.getItem('qrcccd.since') || 0;
    fetch(c.url, { method: 'POST', body: JSON.stringify({ key: c.key, since: since, changes: changes }) })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (res.error) throw new Error(res.error);
        Object.keys(sent).forEach(function (id) { var g = guests.filter(function (x) { return x.id === id; })[0]; if (!g || g.u === sent[id]) delete dirty[id]; });
        Object.keys(sentT).forEach(function (id) { if (tombs[id] === sentT[id]) delete tombs[id]; });
        var changed = applyRemote(res.rows || []);
        localStorage.setItem('qrcccd.since', String(res.now || since));
        persist(); purgeOld();
        if (changed) renderSafe();
        setSync('ok', '☁︎ Đã đồng bộ');
      })
      .catch(function (e) { setSync('err', '☁︎ Lỗi đồng bộ'); console.warn(e); if (/mã/.test(e.message)) toast(e.message, 5000); })
      .then(function () { syncing = false; if (syncAgain) { syncAgain = false; scheduleSync(300); } });
  }
  function applyRemote(rows) {
    var changed = false;
    rows.forEach(function (r) {
      var i = -1; guests.forEach(function (g, k) { if (g.id === r.id) i = k; });
      var local = i >= 0 ? guests[i] : null;
      if (local && dirty[r.id] && local.u >= r.u) return; // bản trên máy mới hơn
      if (r.deleted) { if (local) { guests.splice(i, 1); changed = true; } return; }
      if (tombs[r.id]) return;
      if (local && local.u === r.u && !!local.thumb === !!r.thumb) return; // không đổi
      var g; try { g = JSON.parse(r.data); } catch (e) { return; }
      if (r.thumb) g.thumb = r.thumb;
      if (local) guests[i] = g; else guests.push(g);
      changed = true;
    });
    if (changed) guests.sort(function (a, b) { return (a.created || 0) - (b.created || 0); });
    return changed;
  }
  $('#sync').onclick = function () {
    var c = syncCfg();
    var box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:40;display:flex;align-items:center;justify-content:center;padding:16px';
    box.innerHTML = '<div style="background:#fff;width:100%;max-width:420px;padding:18px;border-radius:16px">' +
      '<div style="font-weight:700;margin-bottom:8px">Đồng bộ giữa các máy</div>' +
      '<div class="f"><label>Mã đồng bộ</label><input id="sKey" autocomplete="off" value="' + esc(c.key) + '"></div>' +
      '<details style="margin-top:10px;font-size:13px;color:#667085"><summary>Nâng cao</summary><div class="f"><label>Địa chỉ Apps Script</label><input id="sUrl" autocomplete="off" value="' + esc(c.url) + '"></div></details>' +
      '<div style="display:flex;gap:8px;margin-top:16px"><button id="sCancel" style="flex:1">Đóng</button><button id="sSave" class="primary" style="flex:1">Lưu & đồng bộ</button></div></div>';
    document.body.appendChild(box);
    box.querySelector('#sCancel').onclick = function () { box.remove(); };
    box.querySelector('#sSave').onclick = function () {
      localStorage.setItem('qrcccd.syncKey', box.querySelector('#sKey').value.trim());
      var u = box.querySelector('#sUrl').value.trim();
      if (u && u !== SYNC_URL_DEFAULT) localStorage.setItem('qrcccd.syncUrl', u); else localStorage.removeItem('qrcccd.syncUrl');
      localStorage.setItem('qrcccd.since', '0');
      guests.forEach(function (g) { dirty[g.id] = 1; }); persist();
      box.remove(); sync(); setTimeout(kickQueue, 1500);
    };
  };
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { scheduleSync(100); setTimeout(kickQueue, 600); } });
  window.addEventListener('online', function () { scheduleSync(100); setTimeout(kickQueue, 600); });
  setInterval(function () { if (document.visibilityState === 'visible') sync(); }, 20000);
  var lastDay = todayKey();
  setInterval(function () { var t = todayKey(); if (t !== lastDay) { lastDay = t; purgeOld(); rank = {}; renderSafe(); } }, 60000); // qua ngày mới → thu gọn ngày cũ
  scheduleSync(500);

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () {});
})();
