// Ưu tiên mạng (luôn lấy bản mới), mất mạng thì dùng bản đã lưu
var CACHE = 'qrcccd-v24';
self.addEventListener('install', function (e) { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  // bỏ qua bộ nhớ đệm HTTP (GitHub Pages giữ tệp 10 phút) để luôn nhận bản mới ngay
  var same = new URL(e.request.url).origin === location.origin;
  var req = same ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : e.request;
  e.respondWith(fetch(req).then(function (r) {
    var copy = r.clone(); caches.open(CACHE).then(function (c) { c.put(e.request, copy); }); return r;
  }).catch(function () { return caches.match(e.request); }));
});
