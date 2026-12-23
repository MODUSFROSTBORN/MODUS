const CACHE_NAME = 'planer-1-0-cache-v2';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request))
  );
});

// Показ/обновление закреплённого уведомления «Водный баланс» в шторке
function showWaterNotification(current, goal) {
  const pct = goal > 0 ? Math.min(100, Math.round((current / goal) * 100)) : 0;
  return self.registration.showNotification(`Водный баланс: ${current} / ${goal} мл (${pct}%)`, {
    body: pct >= 100 ? 'Дневная норма выполнена!' : 'Нажми кнопку ниже, чтобы добавить воду',
    icon: './icon.png',
    badge: './icon-192.png',
    tag: 'modus-water-widget',
    renotify: false,
    silent: true,
    requireInteraction: true,
    data: { current, goal },
    actions: [
      { action: 'add_200', title: '+200 мл' },
      { action: 'add_350', title: '+350 мл' }
    ]
  });
}

// Сообщения из приложения (вкл/выкл/обновление виджета)
self.addEventListener('message', event => {
  const msg = event.data;
  if (!msg) return;
  if (msg.type === 'SHOW_WATER_WIDGET') {
    event.waitUntil(showWaterNotification(msg.current, msg.goal));
  } else if (msg.type === 'HIDE_WATER_WIDGET') {
    event.waitUntil(
      self.registration.getNotifications({ tag: 'modus-water-widget' })
        .then(list => list.forEach(n => n.close()))
    );
  } else if (msg.type === 'SHOW_SLEEP_WIDGET') {
    event.waitUntil(showSleepNotification(msg.isSleeping, msg.sleepStart, msg.lastDurationMin));
  } else if (msg.type === 'HIDE_SLEEP_WIDGET') {
    event.waitUntil(
      self.registration.getNotifications({ tag: 'modus-sleep-widget' })
        .then(list => list.forEach(n => n.close()))
    );
  }
});

// Показ/обновление закреплённого уведомления «Трекер сна» в шторке
function showSleepNotification(isSleeping, sleepStart, lastDurationMin) {
  let title = 'Трекер сна';
  let body = 'Нажми кнопку ниже, когда пойдёшь спать';
  let actions = [{ action: 'sleep_start', title: '🌙 Ложусь спать' }];

  if (isSleeping && sleepStart) {
    const d = new Date(sleepStart);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    title = `Трекер сна · Сплю с ${hh}:${mm}`;
    body = 'Доброй ночи! Нажми утром, когда проснёшься';
    actions = [{ action: 'sleep_wake', title: '☀️ Я проснулся' }];
  } else if (lastDurationMin && lastDurationMin > 0) {
    const h = Math.floor(lastDurationMin / 60);
    const m = lastDurationMin % 60;
    title = `Трекер сна · Последний: ${h}ч ${m}м`;
    body = 'Спокойного дня! Вечером отметь отбой';
  }

  return self.registration.showNotification(title, {
    body,
    icon: './icon.png',
    badge: './icon-192.png',
    tag: 'modus-sleep-widget',
    renotify: false,
    silent: true,
    requireInteraction: true,
    data: { isSleeping: Boolean(isSleeping), sleepStart: sleepStart || null, lastDurationMin: lastDurationMin || 0 },
    actions
  });
}

// Обработка нажатий прямо из шторки уведомлений
self.addEventListener('notificationclick', event => {
  const action = event.action;
  const data = event.notification.data || { current: 0, goal: 2000 };

  if (action === 'add_200' || action === 'add_350') {
    const delta = action === 'add_200' ? 200 : 350;
    const nextCurrent = (Number(data.current) || 0) + delta;
    const goal = Number(data.goal) || 2000;

    event.waitUntil(
      Promise.all([
        // Сразу обновляем уведомление в шторке без открытия приложения
        showWaterNotification(nextCurrent, goal),
        // Синхронизируем с открытым окном MODUS (если оно в фоне)
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
          clients.forEach(client => client.postMessage({ type: 'WATER_ADDED_FROM_PUSH', delta }));
        })
      ])
    );
    return;
  }

  if (action === 'sleep_start') {
    const nowIso = new Date().toISOString();
    event.waitUntil(
      Promise.all([
        showSleepNotification(true, nowIso, data.lastDurationMin || 0),
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
          clients.forEach(client => client.postMessage({ type: 'SLEEP_ACTION_FROM_PUSH', action: 'start', ts: nowIso }));
        })
      ])
    );
    return;
  }

  if (action === 'sleep_wake') {
    const nowIso = new Date().toISOString();
    const startMs = data.sleepStart ? new Date(data.sleepStart).getTime() : Date.now();
    const durationMin = Math.max(1, Math.round((Date.now() - startMs) / 60000));
    event.waitUntil(
      Promise.all([
        showSleepNotification(false, null, durationMin),
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
          clients.forEach(client => client.postMessage({ type: 'SLEEP_ACTION_FROM_PUSH', action: 'wake', ts: nowIso, durationMin }));
        })
      ])
    );
    return;
  }

  // Если нажали на само уведомление — открываем приложение
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
      for (const client of clients) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow('./index.html');
    })
  );
});