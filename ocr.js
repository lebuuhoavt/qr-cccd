/* Đọc chữ trên ảnh thẻ căn cước / ảnh chụp màn hình VNeID — chạy hoàn toàn trên máy (Tesseract). */
(function (root) {
  'use strict';
  var worker = null, loading = null;
  function abs(p) { return new URL(p, location.href).href; }

  function getWorker(onStatus) {
    if (worker) return Promise.resolve(worker);
    if (loading) return loading;
    onStatus && onStatus('Đang tải bộ đọc chữ (chỉ lần đầu)…');
    loading = Tesseract.createWorker('vie', 1, {
      workerPath: abs('vendor/tess/worker.min.js'),
      corePath: abs('vendor/tess/'),
      langPath: abs('vendor/tess/lang'),
      gzip: true
    }).then(function (w) { worker = w; return w; });
    return loading;
  }

  // ---------- Xử lý ảnh trên canvas ----------
  function canvasOf(src, sx, sy, sw, sh, scale, rot) {
    var c = document.createElement('canvas');
    var w = Math.round(sw * scale), h = Math.round(sh * scale);
    var ctx = c.getContext('2d', { willReadFrequently: true });
    if (rot === 90 || rot === 270) { c.width = h; c.height = w; } else { c.width = w; c.height = h; }
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate((rot || 0) * Math.PI / 180);
    ctx.drawImage(src, sx, sy, sw, sh, -w / 2, -h / 2, w, h);
    return c;
  }
  // Ảnh xám + kéo giãn tương phản (cắt 2% hai đầu). threshold: chuyển đen trắng
  function enhance(c, threshold) {
    var ctx = c.getContext('2d', { willReadFrequently: true });
    var im = ctx.getImageData(0, 0, c.width, c.height), d = im.data, n = d.length / 4;
    var hist = new Uint32Array(256), gray = new Uint8ClampedArray(n);
    for (var i = 0; i < n; i++) { var v = (d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11) | 0; gray[i] = v; hist[v]++; }
    var lo = 0, hi = 255, acc = 0;
    for (acc = 0; lo < 255 && (acc += hist[lo]) < n * 0.02; lo++);
    for (acc = 0; hi > 0 && (acc += hist[hi]) < n * 0.02; hi--);
    var span = Math.max(1, hi - lo);
    for (i = 0; i < n; i++) {
      var g = (gray[i] - lo) * 255 / span;
      if (threshold) g = g > threshold ? 255 : 0;
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = g; d[i * 4 + 3] = 255;
    }
    ctx.putImageData(im, 0, 0);
    return c;
  }

  // ---------- Gọi Tesseract ----------
  function linesOf(data) {
    var out = [];
    (data.blocks || []).forEach(function (b) { (b.paragraphs || []).forEach(function (p) { (p.lines || []).forEach(function (l) {
      out.push({ text: l.text.replace(/\n/g, ' ').trim(), bbox: l.bbox, conf: l.confidence, words: (l.words || []).map(function (w) { return { text: w.text, bbox: w.bbox, conf: w.confidence }; }) });
    }); }); });
    return out;
  }
  function readText(w, canvas) {
    return w.setParameters({ tessedit_char_whitelist: '', tessedit_pageseg_mode: '6' })
      .then(function () { return w.recognize(canvas, {}, { blocks: true, text: true }); })
      .then(function (r) { return linesOf(r.data); });
  }
  function readLine(w, canvas, whitelist) {
    return w.setParameters({ tessedit_char_whitelist: whitelist, tessedit_pageseg_mode: '7' })
      .then(function () { return w.recognize(canvas); })
      .then(function (r) { return { text: r.data.text.trim(), conf: r.data.confidence }; });
  }

  var ANCHOR = /can cuoc|cong dan|chung minh|ho va ten|full name|ngay sinh|birth|gioi tinh|quoc tich|nationality|que quan|origin|thuong tru|residence|dinh danh|identity/;
  function plain(s) { return String(s || '').replace(/đ/g, 'd').replace(/Đ/g, 'D').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  function anchors(lines) {
    return lines.filter(function (l) { return ANCHOR.test(plain(l.text)) || Core.digitsIn(l.text).length >= 9; });
  }

  // Đọc lại 1 vùng (dòng số / ngày sinh) nhiều kiểu xử lý rồi bầu chọn
  function vote(w, src, box, whitelist, extract, extendRight, map) {
    if (map) { box = { x0: map.x + box.x0 / map.s, y0: map.y + box.y0 / map.s, x1: map.x + box.x1 / map.s, y1: map.y + box.y1 / map.s }; }
    if (extendRight) box = { x0: box.x0, y0: box.y0, x1: Math.min(src.width, box.x1 + (box.y1 - box.y0) * extendRight), y1: box.y1 };
    var padX = (box.x1 - box.x0) * 0.08 + 6, padY = (box.y1 - box.y0) * 0.12 + 2;
    var x0 = Math.max(0, box.x0 - padX), y0 = Math.max(0, box.y0 - padY);
    var sw = Math.min(src.width - x0, box.x1 - box.x0 + 2 * padX), sh = Math.min(src.height - y0, box.y1 - box.y0 + 2 * padY);
    var results = [], variants = [];
    [80, 110, 150].forEach(function (targetH) {
      var sc = targetH / sh;
      variants.push(enhance(canvasOf(src, x0, y0, sw, sh, sc, 0)));
      variants.push(enhance(canvasOf(src, x0, y0, sw, sh, sc, 0), 120));
    });
    return variants.reduce(function (p, c) {
      return p.then(function () { return readLine(w, c, whitelist).then(function (r) { var v = extract(r.text); if (v) results.push(v); }); });
    }, Promise.resolve()).then(function () { return results; });
  }
  function majority(list) {
    var cnt = {}; list.forEach(function (v) { cnt[v] = (cnt[v] || 0) + 1; });
    var best = null, bc = 0; Object.keys(cnt).forEach(function (k) { if (cnt[k] > bc) { bc = cnt[k]; best = k; } });
    return { value: best, count: bc, total: list.length, unanimous: Object.keys(cnt).length === 1 };
  }
  function wordBox(line, test) { // khung của từ phù hợp nhất trong dòng (vd từ có nhiều chữ số nhất)
    var best = null, bs = 0;
    (line.words || []).forEach(function (wd) { var s = test(wd.text); if (s > bs) { bs = s; best = wd.bbox; } });
    return best || line.bbox;
  }
  function unionBox(ws) {
    return ws.reduce(function (a, b) { return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }; });
  }

  // ---------- Quy trình chính ----------
  function readCard(img, onStatus) {
    var W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
    var s1 = Math.min(1, 1800 / Math.max(W, H)) * (Math.max(W, H) < 1200 ? 1.6 : 1);
    var w, pass1, rot = 0, region, card, lines, parsed, rotated, cardSc;
    return getWorker(onStatus).then(function (wk) {
      w = wk; onStatus && onStatus('Đang tìm thẻ trong ảnh…');
      var tryRot = [0, 90, 270, 180], i = 0, best = null;
      function next() {
        if (i >= tryRot.length) return Promise.resolve();
        var r = tryRot[i++];
        return readText(w, canvasOf(img, 0, 0, W, H, s1, r)).then(function (ls) {
          var a = anchors(ls);
          if (!best || a.length > best.a.length) best = { r: r, ls: ls, a: a };
          if (a.length >= 3) return; // đúng chiều rồi
          return next();
        });
      }
      return next().then(function () { rot = best.r; pass1 = best; });
    }).then(function () {
      // Cắt vùng thẻ quanh các dòng mốc, phóng to để đọc lần 2
      // Mốc chính: từ chứa dãy 9–13 số (số CCCD). Kích thước thẻ suy từ độ rộng dãy số.
      var numW = null;
      pass1.ls.forEach(function (l) { (l.words || []).forEach(function (wd) {
        var t = wd.text.replace(/^[^\w]+|[^\w]+$/g, ''), d = (t.match(/\d/g) || []).length, other = t.length - d;
        if (/[\/\-.:]/.test(t) || other > 2) return;
        var sc = d - other * 2 + (d === 12 ? 5 : 0);
        if (d >= 9 && d <= 13 && (!numW || sc > numW.d)) numW = { d: sc, b: wd.bbox };
      }); });
      var a = pass1.a.length >= 2 ? pass1.a : pass1.ls;
      var cw = (rot === 90 || rot === 270) ? H * s1 : W * s1, ch = (rot === 90 || rot === 270) ? W * s1 : H * s1;
      rotated = canvasOf(img, 0, 0, W, H, Math.max(s1, Math.min(1, 4000 / Math.max(W, H))), rot); // ảnh xoay, độ phân giải cao (tối đa 4000px)
      var k = rotated.width / cw;
      if (numW) {
        var nb = numW.b, nw = nb.x1 - nb.x0;
        region = { x0: Math.max(0, (nb.x0 - nw * 1.5) * k), y0: Math.max(0, (nb.y0 - nw * 1.1) * k), x1: Math.min(rotated.width, (nb.x1 + nw * 1.15) * k), y1: Math.min(rotated.height, (nb.y1 + nw * 1.4) * k) };
      } else if (a.length) {
        var u = unionBox(a.map(function (l) { return l.bbox; }));
        var bw = u.x1 - u.x0, bh = u.y1 - u.y0;
        region = { x0: Math.max(0, (u.x0 - bw * 0.15) * k), y0: Math.max(0, (u.y0 - bh * 0.25) * k), x1: Math.min(rotated.width, (u.x1 + bw * 0.15) * k), y1: Math.min(rotated.height, (u.y1 + bh * 0.2) * k) };
      } else region = { x0: 0, y0: 0, x1: rotated.width, y1: rotated.height };
      var rw = region.x1 - region.x0, rh = region.y1 - region.y0, sc = Math.min(3, 1800 / rw);
      cardSc = sc; card = canvasOf(rotated, region.x0, region.y0, rw, rh, sc, 0);
      onStatus && onStatus('Đang đọc chữ trên thẻ…');
      return readText(w, card);
    }).then(function (ls) {
      lines = ls;
      parsed = Core.parseCardLines(lines.map(function (l) { return l.text; }), root.VN_NAMES, root.UNITS);
      if (!parsed.name || !parsed.cccd) { // thử thêm kết quả lần 1
        var p1 = Core.parseCardLines(pass1.ls.map(function (l) { return l.text; }), root.VN_NAMES, root.UNITS);
        ['name', 'cccd', 'dob', 'gender', 'address'].forEach(function (k) { if (!parsed[k] && p1[k]) parsed[k] = p1[k]; });
        if (!parsed.name && p1.name) parsed.nameUnsure = p1.nameUnsure;
      }
      onStatus && onStatus('Đang kiểm tra số CCCD…');
      var extra = { cccdUnsure: true, dobUnsure: true };
      var steps = Promise.resolve();
      var numLine = parsed.numIdx >= 0 ? lines[parsed.numIdx] : null;
      if (numLine) steps = steps.then(function () {
        var box = wordBox(numLine, function (t) { return (t.match(/\d/g) || []).length; });
        return vote(w, rotated, box, '0123456789', function (t) { var d = Core.digitsIn(t); return d.length === 12 || d.length === 9 ? d : ''; }, 0, { x: region.x0, y: region.y0, s: cardSc }).then(function (res) {
          if (parsed.cccd.length === 12) res.push(parsed.cccd);
          var m = majority(res);
          if (m.value) { parsed.cccd = m.value; extra.cccdUnsure = !(m.unanimous && m.count >= 4); }
        });
      });
      var dobLine = parsed.dobIdx >= 0 ? lines[parsed.dobIdx] : null;
      if (dobLine) steps = steps.then(function () {
        var box = wordBox(dobLine, function (t) { return /\d.*\/.*\d/.test(t) ? t.length : 0; });
        // chỉ cần ngày/tháng từ ảnh; năm sinh lấy chắc chắn từ số CCCD (số thứ 4 = thế kỷ, số 5–6 = năm)
        var full = [];
        var dm = function (t) {
          var f = Core.findDate(t); if (f) full.push(f);
          var d = String(t).replace(/\D/g, '');
          if (d.length < 4) return '';
          var dd = +d.slice(0, 2), mm = +d.slice(2, 4);
          return dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12 ? d.slice(0, 2) + '/' + d.slice(2, 4) : '';
        };
        return vote(w, rotated, box, '0123456789/', dm, 3, { x: region.x0, y: region.y0, s: cardSc }).then(function (res) {
          var own = dm(dobLine.text); if (own) res.push(own);
          var m = majority(res);
          if (!m.value) return;
          var year = '';
          if (/^\d{12}$/.test(parsed.cccd) && +parsed.cccd[3] <= 5) year = String(1900 + 100 * Math.floor(+parsed.cccd[3] / 2) + +parsed.cccd.slice(4, 6));
          else { var fm = majority(full.map(function (f) { return f.slice(6); })); year = fm.value || ''; }
          if (!year) return;
          parsed.dob = m.value + '/' + year;
          if (!Core.parseDMY(parsed.dob)) { parsed.dob = ''; return; }
          extra.dobUnsure = !(m.count >= 3 && m.count >= m.total * 0.6) || extra.cccdUnsure;
        });
      });
      return steps.then(function () {
        // đối chiếu chéo: số thứ 5–6 của CCCD = 2 số cuối năm sinh
        if (/^\d{12}$/.test(parsed.cccd) && parsed.dob && parsed.cccd.slice(4, 6) !== parsed.dob.slice(8)) { extra.cccdUnsure = true; extra.dobUnsure = true; }
        // ảnh thẻ thu nhỏ (≤ 45.000 ký tự để lưu được vào 1 ô Google Sheet)
        var url = '';
        [[900, 0.72], [760, 0.65], [640, 0.6], [520, 0.55], [420, 0.5]].some(function (o) {
          var thumb = document.createElement('canvas'), ts = Math.min(1, o[0] / card.width);
          thumb.width = Math.round(card.width * ts); thumb.height = Math.round(card.height * ts);
          thumb.getContext('2d').drawImage(card, 0, 0, thumb.width, thumb.height);
          url = thumb.toDataURL('image/jpeg', o[1]); return url.length <= 45000;
        });
        return { parsed: parsed, extra: extra, thumb: url, lines: lines.map(function (l) { return l.text; }) };
      });
    });
  }

  root.OCR = { readCard: readCard, getWorker: getWorker };
})(this);
