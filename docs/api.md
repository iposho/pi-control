# API

Все адреса начинаются с `/api/v1`. Ответы и тела запросов — JSON.

## Вход

| Адрес | Что делает |
| --- | --- |
| `POST /auth/login` | Тело `{email, password}`. Ставит cookie с токеном |
| `POST /auth/refresh` | Продлевает вход |
| `POST /auth/logout` | Завершает вход |
| `GET /health` | Проверка, что сервер жив. Входа не требует |
| `GET /me` | Кто вошёл и с какой ролью |
| `GET /modules` | Список включённых разделов |

После пяти неудачных попыток входа адрес блокируется на 15 минут.

Запрос можно подписать и заголовком `Authorization: Bearer <токен Supabase>`. При входе по cookie каждый изменяющий запрос должен нести заголовок `x-pi-control: 1`, который ставит `src/api/client.ts`; без него сервер отвечает 403.

## Роли

- **Администратор** — читает всё и выполняет обычные действия.
- **Суперпользователь** — дополнительно меняет настройки и запускает опасные действия. Такие адреса ниже помечены ★.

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
| `system` | `GET /status`, `/history?range=hour\|day\|week`, `/inventory`, `/disks`, `/network`, `/benchmarks`; `POST /benchmark`; ★ `POST /reboot`, `/update`, `/clean-disk` |
| `jobs` | `GET /active`, `GET /:id` |
| `backups` | `GET /`; ★ `POST /run` |
| `docker` | `GET /containers`, `GET /containers/:id/logs`, `POST /containers/:id/:action` |
| `services` | `GET /` |
| `climate` | `GET /sensors`, `GET /sensors/:id/history` |
| `camera` | `GET /state`, `GET /snapshots/:name`, `POST /snapshot`, `POST /stream`, `GET /stream` |
| `birdfeeder` | `GET /state`, `/frame`, `/shots/:id` |
| `media` | `GET /state`, `POST /volume`, `POST /mute`, `GET /spotify`; ★ `PUT /spotify`, `POST /spotify/test`, `DELETE /spotify` |
| `energy` | `GET /summary`, `GET /settings`; ★ `PUT /settings` |
| `daily` | `GET /weather`, `GET /places?query=`, `PUT /place`, `GET /rates` |
| `devices` | `GET /tv`, `/phone`, `/settings`; ★ `PUT /settings` |
| `downloads` | `GET /`, `POST /`, `GET /:id/file`, `DELETE /:id` |
| `assistant` | `GET`/`POST /sessions`; `GET`/`PATCH`/`DELETE /sessions/:id`; `POST /sessions/:id/message`, `/decide`; `GET /usage`, `/models`, `/settings`; ★ `POST /models/refresh`, `PUT /settings`, `POST /settings/test` |
| `journal` | `GET /`, `POST /`; ★ `DELETE /` |
| `notifications` | `GET /config`, `/history`, `POST /subscribe`, `/unsubscribe`, `/test` |

Полный адрес складывается из `/api/v1`, раздела и пути: `GET /api/v1/system/status`. Точные поля запросов и ответов описаны типами в `src/api/client.ts`.

## Пример

```bash
curl -c cookies.txt -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"..."}' \
  http://127.0.0.1:5060/api/v1/auth/login
curl -b cookies.txt http://127.0.0.1:5060/api/v1/system/status
curl -b cookies.txt -X POST -H 'x-pi-control: 1' http://127.0.0.1:5060/api/v1/system/benchmark
```

## Долгие действия

`POST /system/reboot`, `/system/update`, `/system/clean-disk`, `/system/benchmark` и `/backups/run` возвращают номер задачи. Ход и итог читаются по `GET /jobs/:id`. Пока одна задача идёт, вторая не запустится: сервер ответит 409.
