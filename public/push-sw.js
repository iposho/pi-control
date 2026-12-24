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
      data: {url: data.url},
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Адрес приходит с сервера; открываем только адреса самого приложения.
  const raw = (event.notification.data && event.notification.data.url) || '/#/log?tab=notifications';
  const target = new URL(raw, self.location.origin);
  const url = target.origin === self.location.origin ? target.href : self.location.origin + '/';
  event.waitUntil(
    self.clients.matchAll({type: 'window', includeUncontrolled: true}).then(async (windows) => {
      const open = windows.find((client) => 'focus' in client);
      if (!open) return self.clients.openWindow(url);
      await open.focus();
      // Окно уже открыто: просим приложение перейти само, без перезагрузки страницы.
      open.postMessage({type: 'open-url', url});
      return undefined;
    })
  );
});
