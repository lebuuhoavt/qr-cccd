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
  function provKey(part) {
    var k = strip(nk(expand(part)), PROV);
    return PROV_ALIAS[k] || k;
  }
  function parseAddress(addr, U) {
    var res = { province: '', ward: '', detail: '', options: [], ok: false };
    var parts = String(addr || '').normalize('NFC').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!parts.length) return res;
    var n = parts.length;
    var pk = provKey(parts[n - 1]);
    var newProv = null;
    for (var i = 0; i < U.provinces.length; i++) if (U.provinces[i][1] === pk) newProv = U.provinces[i][0];
    var old = U.old[pk];
    var wk = function (p) { return strip(nk(expand(p)), WARD); };
    var dk = function (p) { return strip(nk(expand(p)), DIST); };
    var hit = null, detailEnd = n - 1;

    // 1) Địa chỉ cũ: ..., Xã, Huyện, Tỉnh
    if (old && n >= 3) {
      var dmap = old.d[dk(parts[n - 2])];
      if (dmap && dmap[wk(parts[n - 3])]) { hit = dmap[wk(parts[n - 3])]; detailEnd = n - 3; }
    }
    // 2) Địa chỉ mới: ..., Xã, Tỉnh
    if (!hit && newProv && n >= 2) {
      var code = newProv.split(' - ')[0], key = wk(parts[n - 2]);
      var list = (U.wards[code] || []).filter(function (w) { return w[1] === key; });
      if (list.length) { hit = list.map(function (w) { return w[0]; }); detailEnd = n - 2; }
    }
    // 3) Dò tên xã cũ trong cả tỉnh (thiếu/viết sai huyện)
    if (!hit && old) {
      for (var j = n - 2; j >= Math.max(0, n - 3) && !hit; j--) {
        var found = [], key2 = wk(parts[j]);
        Object.keys(old.d).forEach(function (d) {
          (old.d[d][key2] || []).forEach(function (w) { if (found.indexOf(w) < 0) found.push(w); });
        });
        if (found.length) { hit = found; detailEnd = j; }
      }
    }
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
    var ce = checkCCCD(g.cccd, g.dob, g.gender);
    if (ce.length) p.cccd = ce.join('; ');
    if (!g.noi) p.noi = 'Chưa có nơi cư trú';
    if (!g.province) p.province = 'Chưa xác định tỉnh/thành';
    if (!wardBelongs(g, U)) p.ward = g.wardOptions && g.wardOptions.length > 1 ? 'Xã cũ đã chia cho nhiều xã mới — chọn 1' : 'Chưa xác định phường/xã';
    var a = parseDMY(g.arrive), l = parseDMY(g.leave);
    if (!a) p.arrive = 'Ngày đến dd/mm/yyyy';
    if (!l) p.leave = 'Ngày đi dd/mm/yyyy';
    if (a && l && l < a) p.leave = 'Ngày đi trước ngày đến';
    if (!g.lydo) p.lydo = 'Chưa có lý do cư trú';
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

  var api = { nk: nk, parseQR: parseQR, checkCCCD: checkCCCD, parseAddress: parseAddress, guestFromQR: guestFromQR, emptyGuest: emptyGuest, problems: problems, buildXlsx: buildXlsx, parseDMY: parseDMY, fmtDate: fmtDate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Core = api;
})(this);
