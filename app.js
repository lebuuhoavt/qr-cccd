/* Giao diện QR CCCD trên iPhone */
(function () {
  'use strict';
  var KEY = 'qrcccd.guests.v1';
  var U = null, TEMPLATE = null;
  var guests = load();
  var openIds = {};
  var $ = function (s) { return document.querySelector(s); };

  // ---------- Dữ liệu ----------
  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return []; } }
  function save() { localStorage.setItem(KEY, JSON.stringify(guests)); }
  Promise.all([
    fetch('data/units.json').then(function (r) { return r.json(); }),
    fetch('template/tblt_vn_import.xlsx').then(function (r) { return r.arrayBuffer(); })
  ]).then(function (x) {
    U = x[0]; TEMPLATE = x[1]; window.UNITS = U;
    U.provinces.sort(function (a, b) { return a[0].split(' - ')[1].localeCompare(b[0].split(' - ')[1], 'vi'); });
    Object.keys(U.wards).forEach(function (c) { U.wards[c].sort(function (a, b) { return a[0].split(' - ')[1].localeCompare(b[0].split(' - ')[1], 'vi'); }); });
    render();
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
  function addFromText(text) {
    var q = Core.parseQR(text);
    if (!q) return { ok: false, msg: 'Mã QR này không phải của thẻ căn cước' };
    var dup = guests.some(function (g) { return g.cccd === q.cccd; });
    if (dup) return { ok: false, dup: true, msg: 'Đã có trong danh sách: ' + q.name };
    var g = Core.guestFromQR(q, U, new Date());
    guests.push(g); save();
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
      addedThisSession++; $('#scanAdded').textContent = 'Đã thêm: ' + addedThisSession;
      beep(); var f = $('.frame'); f.classList.add('ok'); setTimeout(function () { f.classList.remove('ok'); }, 700);
      render();
    }
  }
  $('#btnCloseScan').onclick = function () {
    scanning = false; $('#scanner').hidden = true;
    if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    stream = null;
    if (addedThisSession) toast('Đã thêm ' + addedThisSession + ' khách');
  };

  // ---------- Đọc QR từ ảnh ----------
  $('#fileInput').onchange = function (e) {
    var files = Array.prototype.slice.call(e.target.files || []); e.target.value = '';
    if (!files.length || !U) return;
    var ok = 0, ocr = 0, fail = [], dup = 0;
    files.reduce(function (p, file, idx) {
      return p.then(function () {
        var pre = files.length > 1 ? 'Ảnh ' + (idx + 1) + '/' + files.length + ': ' : '';
        toast(pre + 'Đang tìm mã QR…', 120000);
        return loadImage(file).then(function (img) {
          var text = qrFromImage(img);
          if (text) {
            var r = addFromText(text);
            if (r.ok) ok++; else if (r.dup) dup++; else fail.push(file.name);
            return;
          }
          // Không có QR đọc được → đọc chữ trên ảnh
          return OCR.readCard(img, function (msg) { toast(pre + msg, 120000); }).then(function (res) {
            var g = Core.guestFromOCR(res.parsed, U, new Date(), res.extra);
            if (!g.cccd && !g.name) { fail.push(file.name); return; }
            if (g.cccd && guests.some(function (x) { return x.cccd === g.cccd; })) { dup++; return; }
            g.thumb = res.thumb; g.ocrText = res.lines.join(' | ');
            guests.push(g); ocr++; openIds[g.id] = true;
            try { save(); } catch (err) { delete g.thumb; save(); }
          });
        }).catch(function (err) { console.error(err); fail.push(file.name); });
      });
    }, Promise.resolve()).then(function () {
      render();
      var parts = [];
      if (ok) parts.push(ok + ' khách từ mã QR');
      if (ocr) parts.push(ocr + ' khách đọc từ chữ (xem kỹ ô đỏ)');
      if (dup) parts.push(dup + ' trùng');
      if (fail.length) parts.push(fail.length + ' ảnh không đọc được');
      toast(parts.length ? 'Đã thêm: ' + parts.join(', ') : 'Không đọc được ảnh', ocr || fail.length ? 6000 : 3000);
    });
  };
  function loadImage(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () { res(img); setTimeout(function () { URL.revokeObjectURL(url); }, 1000); };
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
    var g = Core.emptyGuest(new Date()); guests.push(g); save(); openIds[g.id] = true; render();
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
    h += '<div class="sum"><div class="no">' + (i + 1) + '</div><div class="info"><div class="nm"></div><div class="sub"></div></div><span class="badge"></span></div><div class="det">';
    if (g.thumb) h += '<img class="thumb" src="' + g.thumb + '" alt="Ảnh thẻ">';
    var pairs = { dob: 'gender', arrive: 'leave' };
    for (var j = 0; j < FIELDS.length; j++) {
      var f = FIELDS[j];
      if (pairs[f[0]]) { h += '<div class="row2">' + fieldHTML(g, f) + fieldHTML(g, FIELDS[++j]) + '</div>'; }
      else h += fieldHTML(g, f);
    }
    if (g.rawAddress) h += '<div class="raw">Địa chỉ trên thẻ: ' + esc(g.rawAddress) + '</div>';
    h += '<button class="del">Xoá khách này</button></div></div>';
    return h;
  }
  function refreshCard(el, g) {
    var p = Core.problems(g, U), n = Object.keys(p).length;
    el.classList.toggle('bad', n > 0);
    el.querySelector('.nm').textContent = g.name || '(chưa có tên)';
    el.querySelector('.sub').textContent = (g.cccd || '—') + ' · ' + (g.arrive || '?').slice(0, 5) + '→' + (g.leave || '?').slice(0, 5) + (g.room ? ' · P.' + g.room : '');
    var b = el.querySelector('.badge'); b.textContent = n ? n + ' ô đỏ' : 'Đủ'; b.classList.toggle('r', n > 0);
    el.querySelectorAll('.f').forEach(function (f) {
      var k = f.getAttribute('data-f');
      f.classList.toggle('err', !!p[k]);
      var m = f.querySelector('.msg'); m.textContent = p[k] || '';
      if (p[k] && g.warn && g.warn[k] && g.ocrVals && g[k] === g.ocrVals[k] && g[k]) {
        var bt = document.createElement('button'); bt.className = 'okbtn'; bt.textContent = '✓ Đúng rồi'; bt.setAttribute('data-ok', k); m.appendChild(bt);
      }
    });
  }
  function render() {
    if (!U) return;
    var list = $('#list');
    $('#count').textContent = guests.length + ' khách';
    $('#btnExport').textContent = '⬇️ Xuất Excel' + (guests.length ? ' (' + guests.length + ')' : '');
    if (!guests.length) { list.innerHTML = '<p class="empty">Chưa có khách. Bấm <b>Quét mã QR</b> hoặc <b>Chọn ảnh</b> thẻ căn cước.</p>'; return; }
    list.innerHTML = guests.map(cardHTML).join('');
    list.querySelectorAll('.card').forEach(function (el, i) { refreshCard(el, guests[i]); });
  }
  function guestOf(el) { var c = el.closest('.card'); if (!c) return null; var id = c.getAttribute('data-id'); for (var i = 0; i < guests.length; i++) if (guests[i].id === id) return { g: guests[i], i: i, el: c }; return null; }

  $('#list').addEventListener('click', function (e) {
    var x = guestOf(e.target); if (!x) return;
    var okk = e.target.getAttribute('data-ok');
    if (okk) { delete x.g.warn[okk]; save(); refreshCard(x.el, x.g); return; }
    if (e.target.closest('.sum')) { openIds[x.g.id] = !openIds[x.g.id]; x.el.classList.toggle('open'); }
    else if (e.target.classList.contains('del')) {
      if (confirm('Xoá khách ' + (x.g.name || '') + '?')) { guests.splice(x.i, 1); save(); render(); }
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
    x.g[k] = v;
    if (k === 'province' && e.type === 'change') {
      x.g.ward = ''; x.g.wardOptions = [];
      x.el.querySelector('select[data-k="ward"]').innerHTML = wardOpts(x.g);
    }
    save(); refreshCard(x.el, x.g);
  }
  $('#list').addEventListener('input', onEdit);
  $('#list').addEventListener('change', onEdit);

  // ---------- Xuất Excel ----------
  function stamp() { var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; }; return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()); }
  $('#btnExport').onclick = function () {
    if (!guests.length) return toast('Chưa có khách nào');
    var bad = guests.filter(function (g) { return Object.keys(Core.problems(g, U)).length; }).length;
    if (bad && !confirm('Còn ' + bad + ' khách có ô đỏ (thiếu/chưa chắc chắn). Các ô này sẽ được tô đỏ trong file Excel.\nVẫn xuất file?')) return;
    Core.buildXlsx(JSZip, TEMPLATE, guests, U).then(function (bytes) {
      var name = 'tblt_vn_import_' + stamp() + '.xlsx';
      var type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      var file = new File([bytes], name, { type: type });
      showExport(file);
    }).catch(function (e) { toast('Lỗi tạo file: ' + e.message, 6000); });
  };
  function showExport(file) {
    var box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:40;display:flex;align-items:flex-end';
    var canShare = navigator.canShare && navigator.canShare({ files: [file] });
    box.innerHTML = '<div style="background:#fff;width:100%;padding:18px 16px calc(18px + env(safe-area-inset-bottom));border-radius:18px 18px 0 0">' +
      '<div style="font-weight:700;margin-bottom:4px">Đã tạo file Excel</div><div style="font-size:13px;color:#667085;margin-bottom:14px">' + esc(file.name) + '</div>' +
      (canShare ? '<button id="xShare" class="primary" style="width:100%;margin-bottom:8px;padding:14px">Gửi file (Zalo, Mail, AirDrop…)</button>' : '') +
      '<button id="xDown" style="width:100%;margin-bottom:8px;padding:14px">Lưu vào máy (Tệp)</button>' +
      '<button id="xClose" style="width:100%;padding:12px;border:none;color:#667085">Đóng</button></div>';
    document.body.appendChild(box);
    var close = function () { box.remove(); };
    box.querySelector('#xClose').onclick = close;
    if (canShare) box.querySelector('#xShare').onclick = function () {
      navigator.share({ files: [file], title: file.name }).then(close).catch(function (e) { if (e.name !== 'AbortError') toast('Không gửi được: ' + e.message); });
    };
    box.querySelector('#xDown').onclick = function () {
      var url = URL.createObjectURL(file), a = document.createElement('a');
      a.href = url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 10000); close();
    };
  }

  $('#btnClear').onclick = function () {
    if (!guests.length) return;
    if (confirm('Xoá toàn bộ ' + guests.length + ' khách khỏi máy? (Nên xoá sau khi đã khai báo xong)')) { guests = []; openIds = {}; save(); render(); }
  };

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () {});
})();
