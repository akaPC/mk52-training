var CACHE = 'mk52-v1.20.3';
var ASSETS = ['/', '/index.html'];

self.addEventListener('install', function(e) {
  e.waitUntil(caches.open(CACHE).then(function(c) { return c.addAll(ASSETS); }));
  self.skipWaiting();
});

self.addEventListener('activate', function(e) {
  e.waitUntil(
    caches.keys().then(function(keys) {
      return Promise.all(keys.filter(function(k) { return k !== CACHE; }).map(function(k) { return caches.delete(k); }));
    }).then(function() { return self.clients.claim(); })
  );
});

// Network-first for HTML so fresh code is always picked up; cache fallback when offline.
self.addEventListener('fetch', function(e) {
  var req = e.request;
  var accept = req.headers.get('accept') || '';
  var isHTML = req.mode === 'navigate' || accept.indexOf('text/html') !== -1 || req.url.endsWith('/index.html') || req.url.endsWith('/');
  if (isHTML) {
    e.respondWith(
      fetch(req).then(function(res) {
        var copy = res.clone();
        caches.open(CACHE).then(function(c) { c.put(req, copy); });
        return res;
      }).catch(function() { return caches.match(req); })
    );
  } else {
    e.respondWith(
      fetch(req).catch(function() { return caches.match(req); })
    );
  }
});
