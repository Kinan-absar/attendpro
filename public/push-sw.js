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
  var targetUrl;
  try {
    targetUrl = new URL(rawUrl, self.location.origin).href;
  } catch (e) {
    targetUrl = self.location.origin + '/#/requests';
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (var i = 0; i < clientList.length; i++) {
        var client = clientList[i];
        if (client && 'focus' in client) {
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
