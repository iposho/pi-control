# API

Все адреса начинаются с `/api/v1`. Ответы и тела запросов — JSON.

## Вход

| Адрес | Что делает |
| --- | --- |
| `POST /auth/login` | Тело `{email, password}`. Ставит cookie с токеном |
| `POST /auth/refresh` | Продлевает вход; приложение делает это само, когда получает 401 |
| `POST /auth/logout` | Завершает вход |
| `GET /health` | Проверка, что сервер жив. Входа не требует |
| `GET /me` | Кто вошёл и с какой ролью |
| `GET /modules` | Список включённых разделов |

После пяти неудачных попыток входа адрес блокируется на 15 минут.

Запрос можно подписать и заголовком `Authorization: Bearer <токен Supabase>`. При входе по cookie каждый изменяющий запрос должен нести заголовок `x-pi-control: 1`, который ставит `src/api/http.ts`; без него сервер отвечает 403.

## Роли

- **Администратор** — читает всё и выполняет обычные действия.
- **Суперпользователь** — дополнительно меняет настройки и запускает опасные действия. Такие адреса ниже помечены ★.

Ещё три правила проверяются внутри действия: контейнеры, от которых зависит вход в приложение, нельзя остановить, а перезапустить может только суперпользователь; предложения помощника, кроме запуска, остановки и перезапуска контейнеров, подтверждает только он; чужую загрузку удаляет тоже только он.

## Ошибки

```json
{"error": {"code": "FORBIDDEN", "message": "Недостаточно прав"}}
```

| Код | Статус | Когда |
| --- | --- | --- |
| `UNAUTHORIZED` | 401 | Нет входа или он истёк |
| `FORBIDDEN` | 403 | Роль не позволяет |
| `BAD_REQUEST` | 400, 409 | Неверные данные или действие сейчас невозможно |
| `NOT_FOUND` | 404 | Нет такого адреса или записи |
| `RATE_LIMITED` | 429 | Слишком много попыток |
| `SERVER` | 500, 502 | Сбой сервера или внешней службы |

## Адреса по разделам

| Раздел | Адреса |
| --- | --- |
| `system` | `GET /status`, `/history?range=hour\|day\|week`, `/inventory`, `/disks`, `/network`, `/processes` (кто нагружает процессор и память — только имена), `/ports` (открытые порты), `/neighbors` (устройства в домашней сети), `/benchmarks`; `POST /benchmark`; ★ `POST /reboot`, `/update`, `/clean-disk` |
| `jobs` | `GET /active`, `GET /:id` |
| `backups` | `GET /`; ★ `POST /run` |
| `docker` | `GET /containers`, `GET /containers/:id/logs`, `POST /containers/:id/:action` |
| `services` | `GET /` |
| `climate` | `GET /sensors`, `GET /sensors/:id/history` |
| `camera` | `GET /state`, `GET /snapshots/:name`, `POST /snapshot`, `POST /stream`, `GET /stream`, `GET /videos`, `POST /video`, `GET /videos/:name`, `DELETE /videos/:name` |
| `birdfeeder` | `GET /state`, `/frame`, `/shots/:id` |
| `media` | `GET /state`, `GET /log`, `POST /volume`, `POST /mute`, `GET /spotify`; ★ `PUT /spotify`, `POST /spotify/test`, `DELETE /spotify` |
| `energy` | `GET /summary`, `GET /settings`; ★ `PUT /settings` |
| `daily` | `GET /weather`, `GET /places?query=`, `PUT /place`, `GET /rates` |
| `devices` | `GET /tv`, `/phone`, `/settings`; ★ `PUT /settings` |
| `downloads` | `GET /`, `POST /`, `GET /:id/file`, `DELETE /:id` |
| `assistant` | `GET`/`POST /sessions`; `GET`/`PATCH`/`DELETE /sessions/:id`; `POST /sessions/:id/message`, `/decide`; `GET /usage`, `/models`, `/settings`; ★ `POST /models/refresh`, `PUT /settings`, `POST /settings/test` |
| `journal` | `GET /`, `POST /`; ★ `DELETE /` |
| `notifications` | `GET /config`, `/history`, `POST /subscribe`, `/unsubscribe`, `/test` |

Полный адрес складывается из `/api/v1`, раздела и пути: `GET /api/v1/system/status`. `GET /modules` не показывает служебные разделы: `jobs`, `backups`, `journal`, `notifications`. Адресов `birdfeeder` нет, пока не заданы `BIRDFEEDER_URL` и `BIRDFEEDER_TOKEN`.

Трансляция камеры — видеопоток MJPEG. `POST /camera/stream` с телом `{"enabled": true}` включает её на 5 минут; пока она идёт, снимок сделать нельзя.

Видео с камеры: `POST /camera/video` с телом `{"seconds": 5 | 10 | 30}` отвечает сразу, а запись идёт в фоне. Ход (`recording`), последняя ошибка (`lastError`) и список записей читаются по `GET /camera/videos`. Камера одна: во время записи снимок и трансляция отвечают 409, а запись не начнётся, пока идёт трансляция или делается снимок. Файл записи (`GET /camera/videos/:name`) отдаётся только после входа и по частям — заголовок `Range` поддерживается. Записывать и удалять может любой вошедший, как и делать снимок.

`GET /media/log` возвращает `{"lines": [...]}` — последние 50 строк журнала плеера. Доступен любому вошедшему, как журнал контейнера; имя учётной записи, ключи и параметры адресов из строк вырезаются.

Точные поля запросов и ответов описаны типами в `src/api/client.ts`.

## Адреса для скриптов

Программам на самом сервере (cron-скриптам) вход не нужен. Они обращаются к `/api/v1/hooks/…` с заголовком `X-Machine-Key`. Ключ сервер создаёт сам при первом запуске и кладёт в `data/machine-key`; прочитать файл может только владелец. Через туннель эти адреса недоступны и отвечают 404.

| Адрес | Что делает |
|---|---|
| `POST /hooks/notifications/script` | Отчёт скрипта: `job_name`, `status`, `message`. Уходит уведомлением «Отчёты системных скриптов» и остаётся в истории |
| `GET /hooks/climate/air` | Последние показания балконного датчика, в том числе `pm25` и `pm10` |

```bash
curl -s -X POST http://127.0.0.1:5060/api/v1/hooks/notifications/script -H "X-Machine-Key: $(cat data/machine-key)" -H 'Content-Type: application/json' -d '{"job_name":"backup","status":"completed","message":"Готово"}'
```

## Пример

```bash
curl -c cookies.txt -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"..."}' \
  http://127.0.0.1:5060/api/v1/auth/login
curl -b cookies.txt http://127.0.0.1:5060/api/v1/system/status
curl -b cookies.txt -X POST -H 'x-pi-control: 1' http://127.0.0.1:5060/api/v1/system/benchmark
```

## Долгие действия

`POST /system/reboot`, `/system/update`, `/system/clean-disk`, `/system/benchmark` и `/backups/run` возвращают номер задачи. `/system/clean-disk` принимает `{"mode": "quick" | "docker" | "deep"}`; что удаляет каждый вариант, описано в [эксплуатации](operations.md#очистка-диска). Ход и итог читаются по `GET /jobs/:id`. Пока одна задача идёт, вторая не запустится: сервер ответит 409.
