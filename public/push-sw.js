// Подключается к service worker приложения: показывает push-уведомления сервера.
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // Пустое или нечитаемое сообщение показывается с названием приложения.
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Pi Control', {
      body: data.body || '',
      tag: data.tag,
      icon: '/pwa-192x192.png',
      // Значок в строке состояния Android берёт только прозрачность: нужен силуэт, иначе выходит белый квадрат.
      badge: '/badge-96.png',
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({type: 'window', includeUncontrolled: true}).then((windows) => {
      const open = windows.find((client) => 'focus' in client);
      return open ? open.focus() : self.clients.openWindow('/');
    })
  );
});
