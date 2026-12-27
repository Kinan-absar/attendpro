// Every opening asks the website for the newest version first. Without a connection, or after 4 seconds, the copy saved
// on the device opens. Runs inside the service worker, before the rules Workbox adds (vite.config.ts).
self.addEventListener('fetch', function (event) {
  var url = new URL(event.request.url);
  if (event.request.mode !== 'navigate' || url.origin !== self.location.origin || url.pathname.indexOf('/api/') === 0 || /\.pdf$/i.test(url.pathname)) return;
  var saved = function () { return caches.match('/index.html', { ignoreSearch: true }); };
  var live = fetch(event.request);
  event.respondWith(
    Promise.race([live, new Promise(function (resolve) { setTimeout(resolve, 4000); })])
      .then(function (answer) { return answer && answer.status < 500 ? answer : saved().then(function (copy) { return copy || live; }); })
      .catch(function () { return saved().then(function (copy) { return copy || Response.error(); }); })
  );
});
