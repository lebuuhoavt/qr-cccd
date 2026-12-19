/* Lõi xử lý QR CCCD: đọc nội dung QR, quy đổi địa chỉ, kiểm tra, xuất Excel theo mẫu.
   Chạy được cả trong trình duyệt (window.Core) lẫn Node (module.exports) để kiểm thử. */
(function (root) {
  'use strict';

  // ---------- Chuẩn hoá chuỗi ----------
  function nk(s) {
    s = String(s || '').replace(/đ/g, 'd').replace(/Đ/g, 'D').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    s = s.replace(/[^a-z0-9]/g, '');
    return s.replace(/(^|[^0-9])0+(?=[0-9])/g, '$1');
  }
  function strip(k, prefixes) {
    for (var i = 0; i < prefixes.length; i++) {
      var p = prefixes[i];
      if (k.indexOf(p) === 0 && k.length > p.length) return k.slice(p.length);
    }
    return k;
  }
  var PROV = ['thanhpho', 'tinh', 'tp'];
  var DIST = ['thanhpho', 'thixa', 'quan', 'huyen', 'tp', 'tx'];
  var WARD = ['thitran', 'phuong', 'xa', 'dackhu'];
  var PROV_ALIAS = { thuathienhue: 'hue', hcm: 'hochiminh', tphcm: 'hochiminh', hn: 'hanoi', daklac: 'daklak', daknong: 'daknong' };

  // Mở rộng viết tắt đầu mỗi phần địa chỉ: "P. 5" -> "Phường 5", "TP." -> "Thành phố"
  function expand(part) {
    var s = part.trim();
    s = s.replace(/^T\.?\s*P\.?\s+|^TP\.\s*|^Tp\.\s*/i, 'Thành phố ');
    s = s.replace(/^TX\.?\s*/i, 'Thị xã ').replace(/^TT\.?\s*/i, 'Thị trấn ');
    s = s.replace(/^Q\.\s*/i, 'Quận ').replace(/^H\.\s*/i, 'Huyện ').replace(/^P\.\s*/i, 'Phường ').replace(/^X\.\s*/i, 'Xã ');
    return s;
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtDate(d) { return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear(); }
  function parseDMY(s) {
    var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s || '');
    if (!m) return null;
    var d = new Date(+m[3], +m[2] - 1, +m[1]);
    return d.getDate() === +m[1] && d.getMonth() === +m[2] - 1 ? d : null;
  }
  function ddmmyyyy(s) { // "01012000" -> "01/01/2000"
    s = String(s || '').replace(/\D/g, '');
    if (s.length !== 8) return '';
    var v = s.slice(0, 2) + '/' + s.slice(2, 4) + '/' + s.slice(4);
    return parseDMY(v) ? v : '';
  }

  // ---------- Đọc nội dung QR trên CCCD / thẻ Căn cước ----------
  // Dạng: SốCCCD|SốCMND|Họ tên|NgàySinh(ddmmyyyy)|Giới tính|Địa chỉ|NgàyCấp(ddmmyyyy)[|...]
  function parseQR(text) {
    text = String(text || '').normalize('NFC').trim();
    var f = text.split('|').map(function (x) { return x.trim(); });
    if (f.length < 6 || !/^\d{12}$/.test(f[0])) return null;
    var r = { cccd: f[0], cmnd: f[1] || '', name: f[2] || '', dob: ddmmyyyy(f[3]), gender: '', address: f[5] || '', issue: ddmmyyyy(f[6]), raw: text };
    var g = nk(f[4]);
    r.gender = g === 'nam' ? 'M - Nam' : (g === 'nu' ? 'F - Nữ' : '');
    return r;
  }

  // ---------- Kiểm tra số CCCD theo cấu trúc ----------
  var TINH_KS = '001 002 004 006 008 010 011 012 014 015 017 019 020 022 024 025 026 027 030 031 033 034 035 036 037 038 040 042 044 045 046 048 049 051 052 054 056 058 060 062 064 066 067 068 070 072 074 075 077 079 080 082 083 084 086 087 089 091 092 093 094 095 096'.split(' ');
  function checkCCCD(cccd, dob, gender) {
    var errs = [];
    if (!/^\d{12}$/.test(cccd || '')) return ['Số CCCD phải đủ 12 chữ số'];
    if (TINH_KS.indexOf(cccd.slice(0, 3)) < 0) errs.push('3 số đầu không phải mã tỉnh');
    var g = +cccd[3];
    var d = parseDMY(dob);
    if (d) {
      var century = Math.floor(d.getFullYear() / 100);
      var expectG = (century - 19) * 2 + (gender === 'F - Nữ' ? 1 : 0);
      if (gender && g !== expectG) errs.push('Số thứ 4 không khớp giới tính/thế kỷ sinh');
      if (cccd.slice(4, 6) !== String(d.getFullYear()).slice(2)) errs.push('Số 5–6 không khớp năm sinh');
    }
    return errs;
  }

  // ---------- Quy đổi địa chỉ (cũ hoặc mới) sang Tỉnh/Phường-Xã theo mẫu ----------
  function lev(a, b) {
    if (Math.abs(a.length - b.length) > 3) return 99;
    var prev = [], cur, i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      for (j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  // Tìm khoá gần đúng (chịu được lỗi nhận dạng chữ 1–2 ký tự); chỉ nhận khi kết quả tốt nhất là duy nhất
  function fuzzyKey(key, keys) {
    if (!key) return null;
    if (keys.indexOf(key) >= 0) return key;
    var maxD = key.length >= 10 ? 2 : (key.length >= 5 ? 1 : 0), best = null, bd = 99, ties = 0;
    keys.forEach(function (k) { var d = lev(key, k); if (d < bd) { bd = d; best = k; ties = 1; } else if (d === bd) ties++; });
    return bd <= maxD && ties === 1 ? best : null;
  }
  function fuzzyGet(obj, key) { if (!obj) return null; var k = fuzzyKey(key, Object.keys(obj)); return k ? obj[k] : null; }
  function provKey(part, U) {
    var k = strip(nk(expand(part)), PROV);
    k = PROV_ALIAS[k] || k;
    if (U && !U.old[k] && !U.provinces.some(function (p) { return p[1] === k; })) {
      var all = Object.keys(U.old).concat(U.provinces.map(function (p) { return p[1]; }));
      k = fuzzyKey(k, all) || k;
    }
    return k;
  }
  function parseAddress(addr, U) {
    var res = { province: '', ward: '', detail: '', options: [], ok: false };
    var parts = String(addr || '').normalize('NFC').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!parts.length) return res;
    var n = parts.length;
    var pk = provKey(parts[n - 1], U);
    var newProv = null;
    for (var i = 0; i < U.provinces.length; i++) if (U.provinces[i][1] === pk) newProv = U.provinces[i][0];
    var old = U.old[pk];
    var wk = function (p) { return strip(nk(expand(p)), WARD); };
    var dk = function (p) { return strip(nk(expand(p)), DIST); };
    var hit = null, detailEnd = n - 1;

    var getX = function (obj, key, fz) { return obj ? (fz ? fuzzyGet(obj, key) : obj[key]) : null; };
    var fuzzyUsed = false;
    [false, true].forEach(function (fz) {
      if (hit) return;
      // 1) Địa chỉ cũ: ..., Xã, Huyện, Tỉnh
      if (old && n >= 3) {
        var wh = getX(getX(old.d, dk(parts[n - 2]), fz), wk(parts[n - 3]), fz);
        if (wh) { hit = wh; detailEnd = n - 3; }
      }
      // 2) Địa chỉ mới: ..., Xã, Tỉnh
      if (!hit && newProv && n >= 2) {
        var wl = U.wards[newProv.split(' - ')[0]] || [], k0 = wk(parts[n - 2]);
        var key = fz ? fuzzyKey(k0, wl.map(function (w) { return w[1]; })) : k0;
        var list = wl.filter(function (w) { return w[1] === key; });
        if (list.length) { hit = list.map(function (w) { return w[0]; }); detailEnd = n - 2; }
      }
      // 3) Dò đúng tên xã cũ trong cả tỉnh (thiếu/khác huyện)
      if (!hit && old && !fz) {
        for (var j = n - 2; j >= Math.max(0, n - 3) && !hit; j--) {
          var found = [], key2 = wk(parts[j]);
          Object.keys(old.d).forEach(function (d) {
            (old.d[d][key2] || []).forEach(function (w) { if (found.indexOf(w) < 0) found.push(w); });
          });
          if (found.length) { hit = found; detailEnd = j; }
        }
      }
      if (hit && fz) fuzzyUsed = true;
    });
    if (!hit && n >= 2) { // không nhận ra tỉnh (đọc sai) → tìm huyện + xã cũ trên cả nước
      var dKey = dk(parts[n - 2]), wKey = wk(parts[n - 3] || ''), found2 = [];
      Object.keys(U.old).forEach(function (pk2) {
        var dm = U.old[pk2].d[dKey]; if (!dm) return;
        var w2 = dm[wKey] || fuzzyGet(dm, wKey); if (w2) found2.push(w2);
      });
      if (found2.length === 1) { hit = found2[0]; detailEnd = n - 3; fuzzyUsed = true; }
    }
    res.fuzzy = fuzzyUsed;
    res.province = old ? old.p : (newProv || '');
    if (hit) {
      res.options = hit;
      if (hit.length === 1) { res.ward = hit[0]; res.ok = true; }
      res.province = provinceOfWard(hit[0], U) || res.province;
    }
    res.detail = parts.slice(0, hit ? detailEnd : Math.max(0, n - 3)).join(', ');
    return res;
  }
  function provinceOfWard(wardDisplay, U) {
    for (var code in U.wards) {
      var l = U.wards[code];
      for (var i = 0; i < l.length; i++) if (l[i][0] === wardDisplay) {
        for (var j = 0; j < U.provinces.length; j++) if (U.provinces[j][0].split(' - ')[0] === code) return U.provinces[j][0];
      }
    }
    return '';
  }

  // ---------- Tạo bản ghi khách từ QR ----------
  function addDays(d, k) { var x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + k); return x; }
  function guestFromQR(q, U, today) {
    today = today || new Date();
    var a = parseAddress(q.address, U);
    var issue = parseDMY(q.issue);
    return {
      id: q.cccd + '-' + Date.now(),
      src: 'qr',
      name: q.name.toLocaleUpperCase('vi'),
      dob: q.dob, gender: q.gender, nat: 'VNM - Viet Nam',
      loai: issue && issue >= new Date(2024, 6, 1) ? '8 - Thẻ Căn Cước' : '1 - Thẻ CCCD',
      cccd: q.cccd, phone: '', noi: '1 - Thường trú',
      province: a.province, ward: a.ward, wardOptions: a.options, detail: a.detail,
      arrive: fmtDate(today), leave: fmtDate(addDays(today, 1)),
      room: '', lydo: '1 - Du lịch', note: '',
      rawAddress: q.address, cmnd: q.cmnd, issue: q.issue
    };
  }
  function emptyGuest(today) {
    today = today || new Date();
    return { id: 'tay-' + Date.now(), src: 'tay', name: '', dob: '', gender: '', nat: 'VNM - Viet Nam', loai: '1 - Thẻ CCCD', cccd: '', phone: '', noi: '1 - Thường trú', province: '', ward: '', wardOptions: [], detail: '', arrive: fmtDate(today), leave: fmtDate(addDays(today, 1)), room: '', lydo: '1 - Du lịch', note: '', rawAddress: '' };
  }

  // ---------- Đọc chữ trên ảnh thẻ (OCR) ----------
  function plain(s) { // bỏ dấu, chữ thường, giữ khoảng trắng
    return String(s || '').replace(/đ/g, 'd').replace(/Đ/g, 'D').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9\/: ]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  var LBL = {
    name: ['ho va ten', 'va ten', 'va len', 'full name', 'ho chu dem', 'chu dem va ten', 'ho ten'],
    dob: ['ngay sinh', 'date of birth', 'of birth', 'nam sinh', 'ngay '],
    sex: ['gioi tinh', 'gioi t', ' tinh c', 'sex'],
    nat: ['quoc tich', 'nationality'],
    origin: ['que quan', 'place of origin', 'noi dang ky khai sinh'],
    addr: ['thuong tru', 'place of residence', 'residence', 'noi thuong', 'noi cu tru', 'uong vu', 'uong tru'],
    exp: ['gia tri', 'expiry', 'date of exp'],
    num: ['so dinh danh', 'so no', 'so/no', 'so / no', 'so cccd']
  };
  function hasLbl(p, list) { for (var i = 0; i < list.length; i++) if (p.indexOf(list[i]) >= 0) return list[i]; return null; }
  function anyLbl(p) { for (var k in LBL) if (hasLbl(p, LBL[k])) return k; return null; }
  function isUpperWord(w) { return /^[\p{Lu}\p{Ll}]+$/u.test(w) && w === w.toLocaleUpperCase('vi') && w.length >= 1; }
  // Phần chữ sau nhãn (sau dấu ":" hoặc sau từ cuối của nhãn)
  function afterLabel(text, lbl) {
    var i = text.lastIndexOf(':');
    if (i >= 0) return text.slice(i + 1);
    var words = text.split(/\s+/), lw = lbl.split(' '), last = lw[lw.length - 1];
    for (var j = words.length - 1; j >= 0; j--) if (plain(words[j]).indexOf(last) >= 0) return words.slice(j + 1).join(' ');
    return '';
  }
  function digitsIn(text) { // dãy số dài nhất (bỏ khoảng trắng giữa các số)
    var m = String(text || '').match(/\d[\d ]{7,}\d/g) || [];
    var best = '';
    m.forEach(function (x) { x = x.replace(/ /g, ''); if (x.length > best.length) best = x; });
    return best;
  }
  function findDate(text) {
    var m = /(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{4})/.exec(text || '');
    if (!m) return '';
    var v = pad2(+m[1]) + '/' + pad2(+m[2]) + '/' + m[3];
    return parseDMY(v) ? v : '';
  }
  // Sửa tên theo từ điển họ / tên đệm / tên
  function fixName(raw, NAMES) {
    var toks = String(raw || '').normalize('NFC').toLocaleUpperCase('vi').split(/[^\p{Lu}\p{Ll}]+/u).filter(function (w) { return w.length > 0; });
    if (!NAMES || !toks.length) return { name: toks.join(' '), unsure: true };
    var all = NAMES.sur.concat(NAMES.mid, NAMES.given);
    var unsure = toks.length < 2;
    var out = toks.map(function (t, i) {
      var pos = i === 0 ? NAMES.sur : (i === toks.length - 1 ? NAMES.given : NAMES.mid);
      var base = nk(t);
      var cands = pos.concat(all).filter(function (w, k, arr) { return nk(w) === base && arr.indexOf(w) === k; });
      if (!cands.length) {
        // gần đúng: ưu tiên tên đúng vị trí (họ/đệm/tên), chỉ nhận khi duy nhất
        var pickNear = function (list) {
          var bs = [], bd = 99;
          list.map(nk).forEach(function (b) { var d = lev(base, b); if (d < bd) { bd = d; bs = [b]; } else if (d === bd && bs.indexOf(b) < 0) bs.push(b); });
          return bd <= (base.length >= 6 ? 2 : 1) && bs.length === 1 ? bs[0] : null;
        };
        var fk = pickNear(pos) || pickNear(all);
        if (fk) cands = pos.concat(all).filter(function (w) { return nk(w) === fk; });
        unsure = true;
        if (!cands.length) return t;
      }
      if (pos.indexOf(t) >= 0) return t; // đọc đúng một tên có thật, đúng vị trí
      var inPos = cands.some(function (c) { return pos.indexOf(c) >= 0; });
      if (!inPos && cands.indexOf(t) >= 0) return t;
      // chọn dấu: ưu tiên đúng vị trí (họ/đệm/tên), rồi giống dấu đọc được nhiều nhất
      var best = cands[0], bs = -1;
      cands.forEach(function (c) {
        var s = (pos.indexOf(c) >= 0 ? 100 : 0) - pos.indexOf(c) * 0.01;
        for (var k = 0; k < Math.min(c.length, t.length); k++) if (c[k] === t[k]) s += 1;
        if (s > bs) { bs = s; best = c; }
      });
      if (!(i === 0 && NAMES.sur.indexOf(best) >= 0)) unsure = true;
      return best;
    });
    return { name: out.join(' '), unsure: unsure };
  }
  // lines: mảng chuỗi (mỗi dòng chữ đọc được). Trả về các trường + chỉ số dòng số CCCD / ngày sinh
  function parseCardLines(lines, NAMES, U) {
    var L = lines.map(function (t) { return { t: String(t || '').normalize('NFC').trim(), p: plain(t) }; });
    var r = { name: '', nameUnsure: true, dob: '', gender: '', cccd: '', address: '', numIdx: -1, dobIdx: -1, loai: '1 - Thẻ CCCD' };
    var allP = L.map(function (x) { return x.p; }).join(' ');
    if (allP.indexOf('chung minh') >= 0) r.loai = '2 - Thẻ CMND';
    else if (/can cuoc(?! cong dan)/.test(allP) && allP.indexOf('cong dan') < 0) r.loai = '8 - Thẻ Căn Cước';
    // Số CCCD: dòng có dãy 12 số (ưu tiên dòng có nhãn "Số")
    L.forEach(function (x, i) {
      if (hasLbl(x.p, LBL.exp)) return;
      var d = digitsIn(x.t);
      if (d.length >= 9 && d.length <= 13 && (r.numIdx < 0 || (d.length === 12 && r.cccd.length !== 12))) { r.cccd = d; r.numIdx = i; }
    });
    // Ngày sinh
    L.forEach(function (x, i) {
      if (r.dob || hasLbl(x.p, LBL.exp)) return;
      if (hasLbl(x.p, LBL.dob)) {
        var d = findDate(x.t) || (L[i + 1] && !anyLbl(L[i + 1].p) ? findDate(L[i + 1].t) : '');
        if (d) { r.dob = d; r.dobIdx = findDate(x.t) ? i : i + 1; }
      }
    });
    if (!r.dob) L.forEach(function (x, i) { if (!r.dob && !hasLbl(x.p, LBL.exp) && findDate(x.t)) { r.dob = findDate(x.t); r.dobIdx = i; } });
    if (r.dobIdx < 0) L.forEach(function (x, i) { // ngày sinh bị cắt (vd "25/09/7"): vẫn ghi nhớ dòng để đọc lại
      if (r.dobIdx < 0 && !hasLbl(x.p, LBL.exp) && /\d{1,2}\s*[\/.\-]\s*\d{1,2}\s*[\/.\-]\s*\d/.test(x.t)) r.dobIdx = i;
    });
    // Giới tính: "Nam"/"Nữ" trên dòng giới tính (không tính "Việt Nam")
    L.forEach(function (x, i) {
      if (r.gender || !hasLbl(x.p, LBL.sex)) return;
      [x, L[i + 1]].forEach(function (y) {
        if (r.gender || !y) return;
        var w = y.p.split(' ');
        for (var k = 0; k < w.length; k++) {
          if (w[k] === 'nu') { r.gender = 'F - Nữ'; break; }
          if (w[k] === 'nam' && w[k - 1] !== 'viet') { r.gender = 'M - Nam'; break; }
        }
      });
    });
    if (!r.gender && r.dobIdx >= 0) [L[r.dobIdx + 1], L[r.dobIdx + 2]].forEach(function (y) {
      if (!y) return; var w = y.p.split(' ');
      for (var k = 0; k < Math.min(w.length, 6); k++) {
        if (w[k] === 'nu') { r.gender = 'F - Nữ'; break; }
        if (w[k] === 'nam' && w[k - 1] !== 'viet') { r.gender = 'M - Nam'; break; }
      }
    });
    if (!r.gender && /^\d{12}$/.test(r.cccd)) { r.gender = (+r.cccd[3]) % 2 ? 'F - Nữ' : 'M - Nam'; r.genderGuess = true; }
    // Họ tên: sau nhãn "Họ và tên" (cùng dòng hoặc dòng kế), lấy các từ viết hoa
    var pickName = function (txt) {
      var ws = String(txt || '').split(/\s+/).map(function (w) { return w.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''); }).filter(Boolean);
      var up = ws.filter(isUpperWord);
      if (up.length >= 2) return up.join(' ');
      if (ws.length >= 2 && ws.length <= 6 && ws.every(function (w) { return /^\p{Lu}\p{Ll}*$/u.test(w); })) return ws.join(' ');
      return '';
    };
    for (var i = 0; i < L.length && !r.name; i++) {
      var lb = hasLbl(L[i].p, LBL.name);
      if (!lb) continue;
      r.name = pickName(afterLabel(L[i].t, lb));
      for (var j = i + 1; j <= i + 2 && !r.name && j < L.length; j++) if (!anyLbl(L[j].p)) r.name = pickName(L[j].t);
    }
    // dự phòng / đối chiếu: dòng viết hoa có nhiều âm tiết tên người nhất
    var nameScore = function (n) {
      if (!n || !NAMES) return 0;
      var all = NAMES.sur.concat(NAMES.mid, NAMES.given).map(nk), toks = n.split(' ').map(nk).filter(Boolean);
      if (toks.length < 2 || toks.length > 6) return 0;
      var hit = toks.filter(function (t) { return all.indexOf(t) >= 0; }).length;
      var near = toks.filter(function (t) { return all.indexOf(t) < 0 && t.length >= 3 && all.some(function (b) { return lev(t, b) === 1; }); }).length;
      return (hit + near * 0.5) / toks.length + (NAMES.sur.map(nk).indexOf(toks[0]) >= 0 ? 0.5 : 0);
    };
    var bestN = r.name, bestS = nameScore(r.name);
    L.forEach(function (x) {
      if (/cong hoa|xa hoi|viet nam|can cuoc|cong dan|socialist|identity|chung minh|doc lap/.test(x.p)) return;
      var n = pickName(x.t); if (!n || n !== n.toLocaleUpperCase('vi')) return;
      var sc = nameScore(n); if (sc > bestS + 0.2) { bestS = sc; bestN = n; }
    });
    r.name = bestS >= 0.6 ? bestN : (r.name || '');
    if (r.name) { var fx = fixName(r.name, NAMES); r.name = fx.name; r.nameUnsure = fx.unsure; }
    // Địa chỉ thường trú: phần sau nhãn + các dòng tiếp theo cho tới nhãn khác
    for (var a = 0; a < L.length; a++) {
      var al = hasLbl(L[a].p, LBL.addr);
      if (!al) continue;
      var parts = [afterLabel(L[a].t, al)];
      for (var b = a + 1; b < L.length && b <= a + 3; b++) {
        if (anyLbl(L[b].p) || findDate(L[b].t)) break;
        parts.push(L[b].t);
      }
      r.address = parts.map(function (s) { return s.replace(/[^\p{L}\p{N} ,\/\-.]/gu, ' ').replace(/\s+/g, ' ').trim(); }).filter(Boolean).join(', ').replace(/,\s*,/g, ',');
      break;
    }
    if (U) {
      var okAddr = function (s) { var x = parseAddress(s, U); return x.options.length ? x : null; };
      if (!r.address || !okAddr(r.address)) {
        for (var c = L.length - 1; c >= 0; c--) {
          if (L[c].t.indexOf(',') < 0 || hasLbl(L[c].p, LBL.origin)) continue;
          var clean = function (s) { return s.replace(/[^\p{L}\p{N} ,\/\-.]/gu, ' ').replace(/\s+/g, ' ').replace(/[ ,.\-]+$/, '').trim(); };
          var cur = clean(L[c].t), prev = c > 0 && !hasLbl(L[c - 1].p, LBL.origin) && !hasLbl(L[c - 1].p, LBL.sex) ? clean(afterLabel(L[c - 1].t, hasLbl(L[c - 1].p, LBL.addr) || '') || L[c - 1].t) : '';
          if (okAddr(cur)) { r.address = (prev ? prev + ', ' : '') + cur; break; }
        }
      }
    }
    return r;
  }
  function looksClean(s) { return !s || /^[\p{L}\p{N} ,\/\-.]+$/u.test(s) && !/(^|\s)[\p{L}](\s|$)/u.test(s.replace(/\d+[\p{L}]?/gu, '')); }
  // Tạo khách từ kết quả đọc chữ. warn = các ô cần lễ tân xem lại
  function guestFromOCR(r, U, today, extra) {
    today = today || new Date();
    var a = parseAddress(r.address, U);
    var g = {
      id: 'ocr-' + Date.now() + '-' + Math.floor(Math.random() * 1000), src: 'ocr',
      name: r.name, dob: r.dob, gender: r.gender, nat: 'VNM - Viet Nam', loai: r.loai,
      cccd: r.cccd, phone: '', noi: '1 - Thường trú',
      province: a.province, ward: a.ward, wardOptions: a.options, detail: a.detail,
      arrive: fmtDate(today), leave: fmtDate(addDays(today, 1)), room: '', lydo: '1 - Du lịch', note: '',
      rawAddress: r.address, warn: {}
    };
    if (r.nameUnsure) g.warn.name = 'Tên đọc từ ảnh chưa chắc chắn — so với ảnh';
    if (extra && extra.cccdUnsure) g.warn.cccd = 'Số đọc từ ảnh chưa chắc chắn — so với ảnh';
    if (r.genderGuess) g.warn.gender = 'Giới tính suy từ số CCCD — kiểm tra lại';
    if (extra && extra.dobUnsure) g.warn.dob = 'Ngày sinh đọc từ ảnh chưa chắc chắn';
    if (!looksClean(a.detail)) { g.detail = ''; g.warn.detail = 'Địa chỉ chi tiết (thôn, số nhà…) đọc không rõ — nhập theo ảnh'; }
    if (!a.ok && r.address) g.warn.ward = 'Không khớp được địa chỉ — chọn tay';
    else if (a.fuzzy) g.warn.ward = 'Địa chỉ khớp gần đúng — kiểm tra lại';
    g.ocrVals = {}; Object.keys(g.warn).forEach(function (k) { g.ocrVals[k] = g[k]; });
    return g;
  }

  // ---------- Ô nào cần tô đỏ ----------
  function wardBelongs(g, U) {
    if (!g.province || !g.ward) return false;
    var code = g.province.split(' - ')[0];
    return (U.wards[code] || []).some(function (w) { return w[0] === g.ward; });
  }
  function problems(g, U) {
    var p = {};
    if (!g.name || !/^[\p{L} '.-]+$/u.test(g.name)) p.name = 'Họ tên trống hoặc có ký tự lạ';
    if (!parseDMY(g.dob)) p.dob = 'Ngày sinh phải dạng dd/mm/yyyy';
    if (!g.gender) p.gender = 'Chưa có giới tính';
    if (!g.nat) p.nat = 'Chưa có quốc tịch';
    if (!g.loai) p.loai = 'Chưa có loại giấy tờ';
    var ce = g.loai === '2 - Thẻ CMND' ? (/^(\d{9}|\d{12})$/.test(g.cccd || '') ? [] : ['Số CMND phải 9 hoặc 12 chữ số']) : checkCCCD(g.cccd, g.dob, g.gender);
    if (ce.length) p.cccd = ce.join('; ');
    if (!g.noi) p.noi = 'Chưa có nơi cư trú';
    if (!g.province) p.province = 'Chưa xác định tỉnh/thành';
    if (!wardBelongs(g, U)) p.ward = g.wardOptions && g.wardOptions.length > 1 ? 'Xã cũ đã chia cho nhiều xã mới — chọn 1' : 'Chưa xác định phường/xã';
    var a = parseDMY(g.arrive), l = parseDMY(g.leave);
    if (!a) p.arrive = 'Ngày đến dd/mm/yyyy';
    if (!l) p.leave = 'Ngày đi dd/mm/yyyy';
    if (a && l && l < a) p.leave = 'Ngày đi trước ngày đến';
    if (!g.lydo) p.lydo = 'Chưa có lý do cư trú';
    // Cảnh báo từ đọc ảnh: còn hiệu lực khi lễ tân chưa sửa / chưa xác nhận ô đó
    if (g.warn) Object.keys(g.warn).forEach(function (k) {
      if (!p[k] && g.ocrVals && g[k] === g.ocrVals[k]) p[k] = g.warn[k];
    });
    return p;
  }

  // ---------- Xuất Excel: điền vào chính file mẫu ----------
  var COLS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S'];
  var FIELD = [null, 'name', 'dob', 'gender', 'nat', 'loai', null, 'cccd', 'phone', 'noi', 'province', 'ward', 'detail', 'arrive', 'leave', 'room', 'lydo', null, 'note'];
  var TEXT_COL = { B: 1, C: 1, G: 1, H: 1, I: 1, M: 1, N: 1, O: 1, P: 1, R: 1, S: 1 }; // cột định dạng chữ (@) trong mẫu
  var FIRST_ROW = 5;
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  function buildXlsx(JSZip, templateData, guests, U) {
    return JSZip.loadAsync(templateData).then(function (zip) {
      return Promise.all([zip.file('xl/styles.xml').async('string'), zip.file('xl/worksheets/sheet1.xml').async('string')]).then(function (x) {
        var styles = x[0], sheet = x[1];
        // Thêm nền đỏ nhạt + 2 kiểu ô tô đỏ (clone kiểu cột 4 = General, 9 = Text)
        var fillCount = +/<fills count="(\d+)"/.exec(styles)[1];
        styles = styles.replace(/<fills count="\d+">([\s\S]*?)<\/fills>/, function (m, inner) {
          return '<fills count="' + (fillCount + 1) + '">' + inner + '<fill><patternFill patternType="solid"><fgColor rgb="FFFF8080"/><bgColor indexed="64"/></patternFill></fill></fills>';
        });
        var xfs = /<cellXfs count="(\d+)">([\s\S]*?)<\/cellXfs>/.exec(styles);
        var xfList = xfs[2].match(/<xf [^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g);
        var xfCount = xfList.length;
        function redOf(i) { return xfList[i].replace(/fillId="\d+"/, 'fillId="' + fillCount + '"').replace('<xf ', '<xf applyFill="1" '); }
        styles = styles.replace(xfs[0], '<cellXfs count="' + (xfCount + 2) + '">' + xfs[2] + redOf(4) + redOf(9) + '</cellXfs>');
        var S = { gen: 4, txt: 9, genRed: xfCount, txtRed: xfCount + 1 };

        var rows = guests.map(function (g, i) {
          var r = FIRST_ROW + i, p = problems(g, U), cells = '';
          COLS.forEach(function (c, ci) {
            var f = FIELD[ci], red = f && p[f];
            var s = TEXT_COL[c] ? (red ? S.txtRed : S.txt) : (red ? S.genRed : S.gen);
            if (c === 'A') { cells += '<c r="A' + r + '" s="' + s + '"><v>' + (i + 1) + '</v></c>'; return; }
            var v = f ? (g[f] || '') : '';
            cells += v ? '<c r="' + c + r + '" s="' + s + '" t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is></c>'
                       : '<c r="' + c + r + '" s="' + s + '"/>';
          });
          return '<row r="' + r + '" spans="1:19">' + cells + '</row>';
        }).join('');
        // Bỏ các dòng >= 5 có sẵn trong mẫu, chèn dòng dữ liệu
        sheet = sheet.replace(/<row r="(\d+)"[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g, function (m, rn) { return +rn >= FIRST_ROW ? '' : m; });
        sheet = sheet.replace('</sheetData>', rows + '</sheetData>');
        sheet = sheet.replace(/<dimension ref="[^"]*"\/>/, '<dimension ref="A1:S' + Math.max(4, FIRST_ROW - 1 + guests.length) + '"/>');
        zip.file('xl/styles.xml', styles);
        zip.file('xl/worksheets/sheet1.xml', sheet);
        return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      });
    });
  }

  var api = { parseCardLines: parseCardLines, fixName: fixName, guestFromOCR: guestFromOCR, findDate: findDate, digitsIn: digitsIn, nk: nk, parseQR: parseQR, checkCCCD: checkCCCD, parseAddress: parseAddress, guestFromQR: guestFromQR, emptyGuest: emptyGuest, problems: problems, buildXlsx: buildXlsx, parseDMY: parseDMY, fmtDate: fmtDate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Core = api;
})(this);
