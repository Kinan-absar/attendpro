self.addEventListener('push', function (event) {
  var payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch (e) {
      try {
        payload = { title: 'TeamFlow Alert', body: event.data.text() };
      } catch (e2) {
        payload = {};
      }
    }
  }

  var title = (payload && payload.title) || 'TeamFlow Alert';
  var options = {
    body: (payload && payload.body) || 'You have a new update in TeamFlow.',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: (payload && payload.tag) || 'teamflow-request',
    renotify: true,
    data: {
      url: (payload && payload.url) || '/#/requests',
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var rawUrl = (event.notification.data && event.notification.data.url) || '/#/requests';
  var relativePath = '/#/requests';
  try {
    var parsed = new URL(rawUrl, self.location.origin);
    var pathPart = parsed.pathname || '/';
    var searchPart = parsed.search || '';
    var hashPart = parsed.hash || '';
    relativePath = (pathPart === '/' ? '' : pathPart) + searchPart + (hashPart || '#/requests');
    if (!relativePath.startsWith('/')) {
      relativePath = '/' + relativePath;
    }
  } catch (e) {
    relativePath = '/#/requests';
  }
  var targetUrl = self.location.origin + relativePath;
  var targetHash = '';
  try {
    targetHash = new URL(targetUrl).hash || '#/requests';
  } catch (e2) {
    targetHash = '#/requests';
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        var client = clientList[i];
        if (client && 'focus' in client) {
          try {
            if (typeof client.postMessage === 'function') {
              client.postMessage({
                type: 'TEAMFLOW_NAVIGATE',
                hash: targetHash,
                url: targetUrl,
              });
              return client.focus();
            }
          } catch (e3) {
            // Fall through to navigate/focus
          }
          if (typeof client.navigate === 'function') {
            return client.navigate(targetUrl)
              .then(function (navigatedClient) {
                return (navigatedClient || client).focus();
              })
              .catch(function () {
                return client.focus();
              });
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
