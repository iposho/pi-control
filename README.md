# Pi Control

Мобильный PWA-пульт управления домашним сервером на Raspberry Pi 4. Прототип: данные подставные, сервер не нужен.

Исходник собран в Google AI Studio: https://ai.studio/apps/abab348c-1a3a-42d8-a04d-ec4b56195198

## Запуск

Нужен Node.js 22 или новее.

```bash
npm install
npm run dev
```

Приложение откроется на порту 3000.

## Команды

| Команда | Что делает |
| --- | --- |
| `npm run dev` | Сервер разработки |
| `npm run build` | Сборка в `dist/` |
| `npm run preview` | Просмотр собранной версии |
| `npm run lint` | Проверка типов (`tsc --noEmit`) |

## Структура

- `src/modules/<id>/` — модули приложения; список в `src/modules/index.ts`.
- `src/api/client.ts` — единственный слой данных. Сейчас внутри подставные данные; у каждого метода указан будущий адрес `/api/v1/...`.
- `src/components/ConfirmAction.tsx` — подтверждение опасных действий.
- `src/context/AppContext.tsx` — настройки, журнал действий, уведомления, навигация.
