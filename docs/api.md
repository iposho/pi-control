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
| `jobs` | `GET /active`, `GET /running` (всё, что идёт сейчас, включая копию по расписанию), `GET /:id` |
| `backups` | `GET /`, `/settings`, `/schedule`; ★ `POST /run`, `DELETE /local/:name`, `DELETE /remote/:name`, `PUT /settings`, `PUT /schedule` |
| `docker` | `GET /containers`, `GET /containers/:id/logs?lines=100\|500\|2000`, `GET /containers/:id/logs/file`, `GET /images`, `POST /containers/:id/:action` |
| `services` | `GET /` |
| `climate` | `GET /sensors`, `GET /sensors/:id/history?period=day\|week` (сутки — 24 точки по часу, неделя — 56 точек по три часа; по умолчанию `day`, другое значение — 400) |
| `camera` | `GET /state`, `GET /snapshots/:name`, `POST /snapshot`, `POST /stream`, `GET /stream`, `GET /videos`, `POST /video`, `GET /videos/:name`, `DELETE /videos/:name` |
| `birdfeeder` | `GET /state`, `/frame`, `/shots/:id` |
| `media` | `GET /state`, `GET /log`, `POST /volume`, `POST /mute`, `GET /spotify`; ★ `PUT /spotify`, `POST /spotify/test`, `DELETE /spotify` |
| `energy` | `GET /summary`, `GET /sockets` (умные розетки из Home Assistant), `GET /settings`; ★ `PUT /settings` |
| `daily` | `GET /weather`, `GET /places?query=`, `PUT /place`, `GET /rates` |
| `kettle` | `GET /`, `POST /boil`, `POST /warm`, `POST /stop`; ★ `PUT /settings` |
| `devices` | `GET /tv`, `/phone`, `/phone/raw`, `/settings`; ★ `PUT /settings` (адреса, названия и скрытые устройства — [ниже](#устройства-названия-и-скрытые)) |
| `downloads` | `GET /`, `POST /`, `GET /:id/file`, `DELETE /:id`, `GET /tool`; ★ `POST /update-tool` |
| `assistant` | `GET`/`POST /sessions`; `GET`/`PATCH`/`DELETE /sessions/:id`; `POST /sessions/:id/message`, `/decide`; `GET /usage`, `/models`, `/settings`; ★ `POST /models/refresh`, `PUT /settings`, `POST /settings/test` |
| `journal` | `GET /`, `POST /`; ★ `DELETE /` |
| `notifications` | `GET /config`, `/history`, `POST /subscribe`, `/unsubscribe`, `/test` |

Полный адрес складывается из `/api/v1`, раздела и пути: `GET /api/v1/system/status`. `GET /modules` не показывает служебные разделы: `jobs`, `backups`, `journal`, `notifications`. Адресов `birdfeeder` нет, пока не заданы `BIRDFEEDER_URL` и `BIRDFEEDER_TOKEN`.

Трансляция камеры — видеопоток MJPEG. `POST /camera/stream` с телом `{"enabled": true}` включает её на 5 минут; пока она идёт, снимок сделать нельзя.

Видео с камеры: `POST /camera/video` с телом `{"seconds": 5 | 10 | 30}` отвечает сразу, а запись идёт в фоне. Ход (`recording`), последняя ошибка (`lastError`) и список записей читаются по `GET /camera/videos`. Камера одна: во время записи снимок и трансляция отвечают 409, а запись не начнётся, пока идёт трансляция или делается снимок. Файл записи (`GET /camera/videos/:name`) отдаётся только после входа и по частям — заголовок `Range` поддерживается. Записывать и удалять может любой вошедший, как и делать снимок.

`GET /media/log` возвращает `{"lines": [...]}` — последние 50 строк журнала плеера. Доступен любому вошедшему, как журнал контейнера; имя учётной записи, ключи и параметры адресов из строк вырезаются.

Журнал контейнера: `GET /docker/containers/:id/logs` отдаёт последние 100 строк, с `?lines=500` или `?lines=2000` — больше; другое число — 400. `GET /docker/containers/:id/logs/file` отдаёт журнал текстовым файлом: не больше 10 000 последних строк и 5 МБ, на сбор даётся 30 секунд. Если журнал длиннее, в файле остаётся свежий хвост, а первая строка об этом предупреждает. Файлы собираются по одному: второй запрос в это время получит 409. `GET /docker/images` — список образов: имя, метка, размер в байтах, время создания и `inUse` — есть ли контейнер из этого образа (`null`, если Docker этого не сообщил). Образы только читаются; всё это доступно любому вошедшему.

`GET /downloads/tool` возвращает `{"version": "2026.12.12", "canUpdate": true}` — версию yt-dlp и может ли этот пользователь её обновить. ★ `POST /downloads/update-tool` обновляет yt-dlp и отвечает `{"ok": true, "message": "…", "from": "…", "to": "…"}`; запрос идёт до пяти минут. Пока есть загрузка в очереди или в работе, а также пока идёт другое обновление, ответ — 409; загрузки, добавленные во время обновления, ждут его конца. Как выбирается команда обновления, описано в [эксплуатации](operations.md#обновление-yt-dlp).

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

## Резервные копии

`DELETE /backups/local/:name` стирает файл копии с диска сервера, `DELETE /backups/remote/:name` убирает его из облака в корзину Google Drive (там он лежит 30 дней и продолжает занимать место). Имя должно быть именем архива из текущего списка `GET /backups`; пока идёт копирование, запущенное из приложения, сервер отвечает 409.

`GET /backups/settings` отдаёт настройки скрипта копирования, `PUT` принимает их целиком:

```json
{"keepDays": 3, "maxArchiveBytes": 10737418240, "minDriveFreeBytes": 2147483648,
 "dockerVolumes": true, "portainerVolume": false, "supabaseData": true, "supabaseVolumes": false,
 "stopN8n": true, "exclude": ["/home/posho/Видео"]}
```

Границы: `keepDays` 1–30, `maxArchiveBytes` 1–100 ГБ, `minDriveFreeBytes` 0–50 ГБ, в `exclude` до 30 полных путей из букв, цифр, пробела и знаков `. _ - / @ +`. Всё остальное — 400. Настройки действуют со следующей копии.

`GET /backups/schedule` отвечает `{"editable": true, "reason": null, "enabled": true, "time": "08:00", "days": "daily"}`; `days` — `"daily"` или номера дней недели, как в cron (0 — воскресенье). `PUT /backups/schedule` принимает `{"enabled", "time", "days"}`. Если расписание в crontab устроено сложнее, чем умеет приложение, `editable` равен `false`, в `reason` сказано почему, а `PUT` отвечает 409.

## Долгие действия

`POST /system/reboot`, `/system/update`, `/system/clean-disk`, `/system/benchmark` и `/backups/run` возвращают номер задачи. `/system/clean-disk` принимает `{"mode": "quick" | "docker" | "deep"}`; что удаляет каждый вариант, описано в [эксплуатации](operations.md#очистка-диска). Ход и итог читаются по `GET /jobs/:id`. Пока одна задача идёт, вторая не запустится: сервер ответит 409.

## Внешний API

Адреса для сайта и других программ. Живут в корне сайта, вход в приложение не нужен. Ключ передаётся паролем Basic-авторизации (логин любой) или заголовком `X-Api-Key`; он создаётся при первом запуске и хранится в `data/external-api.json`. Всё только на чтение, кроме `POST /api/camera/snapshot`. Заголовков CORS нет: обращаться к API нужно с сервера сайта, а не из браузера.

Каждая группа включается и выключается в настройках, в блоке «Внешний API». Выключенная группа отвечает `404`, как несуществующий адрес.

| Группа | Адрес | Ответ |
|---|---|---|
| Климат | `GET /api/temperature`, `GET /api/weather` | В том же виде, что отдавал Telegram-бот; готовый ответ хранится 30 секунд |
| Климат | `GET /api/weather/history?hours=24` | `{success, hours, records, meta}`: замеры на балконе, новые первыми; `room_temperature`, `room_humidity`, `co2` — ближайший комнатный замер в пределах 30 минут |
| Климат | `GET /api/temperature/chart?zone=flat&hours=24` | `{success, data, flat, balcony}` для Chart.js; `zone` — `flat` или `balcony`; `hours` в обоих адресах — до 720 |
| Телевизор | `GET /api/tv` | Как `GET /api/v1/devices/tv` |
| Камера | `GET /api/camera/status` | Как `GET /api/v1/camera/state` |
| Снимки камеры (выключены) | `POST /api/camera/snapshot` | Делает снимок: `{success, data: {filename, timestamp, url}}`; камера занята — `409` |
| Снимки камеры (выключены) | `GET /snapshots/<имя>.jpg`, `GET /snapshots/latest.jpg` | Файл снимка, `latest.jpg` — самый свежий |
| Нагрузка | `GET /api/performance/status`, `GET /api/performance/chart` | Как `GET /api/v1/system/status` и `/history` |
| Телефон (выключен) | `GET /api/phone/status` | Ответ самого телефона в обёртке `{success, data}`. Адрес берётся из настроек, а если он не задан — из таблицы `device_status` |
| Телефон (выключен) | `GET /api/phone/info` | Как `GET /api/v1/devices/phone` |
| Чайник (выключен) | `GET /api/kettle` | `{online, status, temperature, lifted}`; включить снаружи нельзя. Home Assistant не подключён — `404` |
| Розетки (выключены) | `GET /api/sockets` | Как `GET /api/v1/energy/sockets` |
| Статистика устройств | `GET /api/devices/stats?days=7` | Время работы телевизоров, Xbox и чайника, включения света и розеток по дням; `days` — от 1 до 90 |
| Сводка дома | `GET /api/home/summary?days=7` | Климат, энергия, розетки и устройства одним ответом; сбой одного раздела виден в `errors` |
| — | `GET /ping` | `pong`, ключ не нужен |

Примеры запросов и ответов по каждому адресу есть в приложении: «Справка», раздел «API». Они записаны в `src/screens/help-topics.ts`. Коротко:

```bash
curl -H "X-Api-Key: $KEY" https://pi.example.com/api/kettle
# {"online": true, "status": "standby", "temperature": 66, "lifted": false}

curl -u "site:$KEY" "https://pi.example.com/api/weather/history?hours=1"
# {"success": true, "hours": 1, "records": [{"id": 57254, "created_at": "…", "ds18_temperature": 2.47,
#   "humidity": 52.33, "pressure": 674.98, "pm2_5": 111, "room_temperature": 20.9, "co2": 738, …}, …],
#  "meta": {"total": 12, "generated_at": "…"}}

curl -X POST -H "X-Api-Key: $KEY" https://pi.example.com/api/camera/snapshot
# {"success": true, "data": {"filename": "snapshot_20261224_120000.jpg",
#   "timestamp": "2026-12-24T12:00:00.000Z", "url": "/snapshots/snapshot_20261224_120000.jpg"}}
```

Ошибки: без ключа — `401` и `{"error": {"code": "UNAUTHORIZED", "message": "Нужен ключ внешнего API"}}`; выключенная группа и несуществующий адрес — `404` с кодом `NOT_FOUND`. Адреса в виде бота (климат, снимок, `/api/phone/status`) при сбое отвечают `{"success": false, "error": "…"}`: занятая камера — `409`, сбой чтения климата — `500`.

В `/api/weather` у датчика пыли `pms5003` свежее показание помечено `"status": "no_data"`, а не `"online"`: так отвечал бот, и сайт к этому привык. Устаревшее показание — `"stale"`.

Управление — за входом: `GET /api/v1/external` (группы и что включено), `PUT /api/v1/external` (`{"enabled": {"phone": true}}`), `GET /api/v1/external/key` и `POST /api/v1/external/key` (показать и заменить ключ) — последние три только для суперпользователя.

## Уведомления: прочитано и удаление

`GET /api/v1/notifications/history` отдаёт записи с `id` и `read`. `POST /api/v1/notifications/history/read` и `POST /api/v1/notifications/history/delete` принимают `{"ids": [...]}`; без `ids` действуют на все записи.


## Итоги дня по климату

`GET /api/v1/climate/digest?day=2026-12-24` — отчёт за сутки: по каждому датчику предложение из вечерней сводки, минимум, среднее и максимум показателей, число часов выше нормы и история по часам. Без `day` — последние 24 часа. Будущий день — 404, неверная дата — 400.

Пуш с вечерней сводкой ведёт на экран этого отчёта: `/#/digest?day=…`.

## Тенденции климата

`GET /api/v1/climate/trends` — последние семь дней против семи дней до них: по каждому датчику средние температуры, влажности, CO₂ и пыли, разница, число часов выше нормы и время суток, когда обычно душнее всего. Ответ держится час.

Расход электричества по месяцам отдаёт `GET /api/v1/energy/summary` в поле `months`.

## Платы ESP32

`GET /api/v1/boards` — платы с датчиками: на связи ли, когда писала в последний раз, сигнал Wi-Fi, время работы, прошивка, свободная память, число обрывов связи за сутки и жалобы самой платы.

Таблица телеметрии закрыта для ключа, с которым приложение читает показания, поэтому сервер спрашивает базу напрямую: `docker exec supabase-db psql`. Правила доступа к таблице при этом не меняются.

## Домашняя сеть и скорость интернета

| Адрес | Что делает |
|---|---|
| `GET /api/v1/system/neighbors` | Устройства, которые сервер видел в сети: имя, адрес, пометка «новое». Аппаратный адрес наружу не отдаётся — вместо него необратимая метка `id` |
| `PUT /api/v1/system/neighbors/:id` | Дать устройству имя: `{"label": "Телефон"}`. Только суперпользователь |
| `GET /api/v1/system/speed` | Замеры скорости интернета и расписание |
| `POST /api/v1/system/speed` | Измерить сейчас (до двух минут, около 100 МБ трафика) |
| `PUT /api/v1/system/speed` | Включить или выключить замеры по расписанию: `{"enabled": false}`. Только суперпользователь |

Сеть не сканируется: список берётся из таблицы соседей ядра. Новым считается устройство без имени, появившееся в последние три дня. Замеры идут раз в шесть часов через `speedtest-cli`; история — в `data/speed.json`, учёт устройств — в `data/lan-devices.json`.

## Достать файл из резервной копии

Только суперпользователь и только для копий, лежащих на сервере.

| Адрес | Что делает |
|---|---|
| `GET /api/v1/backups/local/:name/index` | Прочитано ли оглавление копии |
| `POST /api/v1/backups/local/:name/index` | Прочитать оглавление — долгое действие, минута-две |
| `GET /api/v1/backups/local/:name/files?dir=home/&q=…` | Содержимое папки или поиск по именам, до ста строк |
| `POST /api/v1/backups/local/:name/restore` | Достать файл или папку: `{"path": "home/user/file"}` — долгое действие |

Найденное распаковывается в `~/restored/<имя копии>/`. Рабочие файлы не заменяются. Имя для `tar` берётся из оглавления, а не из запроса: достать можно только то, что в копии есть.

## Обновления контейнеров

| Адрес | Что делает |
|---|---|
| `GET /api/v1/docker/updates` | Последняя проверка: по каждому контейнеру `state` (`available`, `current`, `local`, `unknown`), что стоит, что вышло, ссылка на релизы, `canUpdate` |
| `POST /api/v1/docker/updates/check` | Спросить реестры сейчас; ответ сразу, `checking: true`, результат — тем же `GET` через минуту |
| `POST /api/v1/docker/updates/:container` | Обновить один контейнер — долгое действие, только суперпользователь |

Обновляются только контейнеры, запущенные через compose. Новый образ не поднялся — прежний возвращается под ту же метку, а действие кончается ошибкой с объяснением. Прежний образ хранится под меткой `pi-control-rollback/<контейнер>:previous`.

## Итоги недели

| Адрес | Что делает |
|---|---|
| `GET /api/v1/weekly` | За какие воскресенья есть сохранённые отчёты |
| `GET /api/v1/weekly/report` | Отчёт за последние семь дней, на сейчас (до минуты, потом десять минут хранится) |
| `GET /api/v1/weekly/report?day=2026-12-27` | Сохранённый отчёт |

Раздел отчёта равен `null`, если его источник не ответил. `disk.daysLeft` равен `null`, пока замеров меньше четырёх дней или место не убывает.

## Заметки к событиям и выгрузка показаний

| Адрес | Что делает |
|---|---|
| `GET /api/v1/journal/notes` | Все заметки: ключ `j:<id записи журнала>` или `n:<id уведомления>` |
| `PUT /api/v1/journal/notes` | `{"key": "j:…", "text": "менял датчик"}`; пустой текст удаляет заметку |
| `GET /api/v1/climate/sensors/:id/export?period=day\|week\|month` | Показания датчика файлом CSV: разделитель `;`, десятичная запятая |

## Тихие часы

`POST /api/v1/notifications/subscribe` принимает третье поле — `quiet`: `{"from": "23:00", "to": "08:00"}` или `null`. Время — по часам сервера, промежуток может переходить через полночь. В тихие часы подписка получает только срочное (`highCpuTemp`, `containerStopped`, `serverLifecycle`); остальное остаётся в истории, а после — приходит одно уведомление со счётом.

## История плат и прошивка

| Адрес | Что делает |
| --- | --- |
| `GET /api/v1/boards/history` | По каждой плате — дни за две недели: `day`, `drops`, `signalDbm`, `messages` |
| `GET /api/v1/boards/firmware` | `{available, canFlash}` — настроена ли прошивка и можно ли вам |
| `POST /api/v1/boards/:id/firmware` | Тело — файл `.bin` (`application/octet-stream`, до 4 МБ). Только главный администратор. Долгое действие: `{jobId}` |

Прошивка идёт через шлюз ESP32 на этом же сервере: файл кладётся в его папку раздачи, плате уходит команда `{"action":"ota","url":…}` по MQTT. Нужна переменная `ESP32_GATEWAY_ENV_FILE` — путь к `.env` шлюза, откуда берётся вход в брокер; `ESP32_GATEWAY_URL` — адрес шлюза для плат, по умолчанию `http://<адрес сервера в домашней сети>:3000`. Задача ждёт до четырёх минут, что плата перезапустится с другой сборкой.

## Кормушка: лента и дни

`GET /api/v1/birdfeeder/state` дополнен полями `today` (снимки с птицами за сегодня, новые первыми) и `byDay` (визиты по дням за две недели).

## Ссылка на снимок камеры

| Адрес | Что делает |
| --- | --- |
| `POST /api/v1/camera/share` | Ссылка на последний снимок: `{path: "/s/<ключ>", expiresAt, capturedAt}` |
| `GET /api/v1/camera/shares` | Действующие ссылки |
| `DELETE /api/v1/camera/shares` | Отозвать все |
| `GET /s/<ключ>` | Сам снимок. Вход не нужен; через час или после отзыва — 404 |

Ссылки живут в памяти сервера: перезапуск гасит их все. Одновременно — не больше двадцати.

## Перенос настроек

`GET /api/v1/transfer/export` — только главный администратор. Ответ: `{app, format, createdAt, withSecrets, files, skipped}`, где `files` — содержимое файлов из папки данных. С `?secrets=1` в выгрузку попадают и файлы с ключами (`assistant.json`, `spotify.json`, `external-api.json`, `push.json`, `machine-key`); без него они перечислены в `skipped`.

На новом сервере, при остановленном приложении:

```bash
node server/import-settings.ts pi-control-settings.json
```

Существующие файлы не перезаписываются без `--force`; незнакомые имена не пишутся вовсе. `.env` переносится отдельно.

## Статистика устройств и сводка дома

`GET /api/v1/stats/devices?days=7` — `{available, days, generatedAt, lastSampleAt, since, totals, daily}`. Раз в минуту сервер запоминает состояние телевизоров и Xbox из Home Assistant, режим чайника, лампы и видимые переключатели (технические сущности `xiaomi*`, `raspberry*` и `*_child_lock` пропускаются). Для каждой единицы копятся секунды включённого состояния и число включений, для чайника — нагрев, поддержание тепла и число кипячений. `days` — от 1 до 90, по умолчанию 7; пустые дни тоже присутствуют в `daily`, с нулями. История хранится в `data/device-stats.json`; после перерыва связи больше пяти минут время не досчитывается, чтобы не приписать устройству лишние часы.

`GET /api/v1/stats/home?days=7` — `{generatedAt, days, climate, energy, sockets, devices: {media, kettle, stats}, errors}`. Собирает климат, энергию, розетки, медиа, чайник и статистику в один ответ; сбой одного источника не роняет остальные, а попадает строкой в `errors`.

`GET /api/v1/stats/voice?days=7` — `{available, days, generatedAt, lastEventAt, since, totals, daily, topPhrases, topResponses, recentFailed, recent}`. Сервер раз в минуту читает `docker logs --timestamps` контейнера голосового спутника (`VOICE_LOG_CONTAINER`, по умолчанию `linux-voice-assistant-linux-voice-assistant-1`) и разбирает события `linux_voice_assistant.pipeline.standard`: распознанный текст, ответ и ошибки STT/интентов. В `totals` — попытки, команды, успешные, неудачные и осечки STT (`noText`), в `topPhrases` — частые фразы и сколько раз они не распознались, в `recentFailed` — последние неудачные попытки с текстом и ответом. История хранится в `data/voice-stats.json` до 90 дней.

Внешний API отдаёт те же данные по адресам `GET /api/devices/stats?days=7`, `GET /api/home/summary?days=7` и `GET /api/voice/stats?days=7` (группы «Статистика устройств», «Сводка дома» и «Голосовой ассистент», включены по умолчанию).

## Умные розетки

`GET /api/v1/energy/sockets` — `{available, currency, sockets}`: по каждой розетке из Home Assistant мощность, напряжение, ток, расход за сегодня, за месяц и за последние семь дней (`week`), средний суточный расход за прошлую неделю (`averageKwh`) и заметное отклонение вчерашнего дня (`anomaly`: `{kind: 'high' | 'low', date, kwh, averageKwh, ratio}`). Аномалия считается при хотя бы трёх полных днях истории и среднем расходе от 0,15 кВт·ч в сутки: рост от +50 % или падение от −50 %. По розетке холодильника (`gostinaia_rozetka`) это превращается в уведомление «Холодильник». Розетка находится сама: `switch.<имя>_socket` класса `outlet` и датчики `sensor.<имя>_power`, `_voltage`, `_current`, `_total_energy`; подписывается названием комнаты. Нужны те же `HA_URL` и `HA_TOKEN`, что и для телевизора.

Расход — прибавка счётчика самой розетки, история копится с первого запуска в `data/energy-sockets.json`. Прибавка после перерыва больше часа не учитывается: неизвестно, на какой день и тариф она пришлась. `available: false` — Home Assistant не подключён или не отвечает.

## Чайник

`GET /api/v1/kettle` — `{online, status, temperature, lifted, settings, canEdit}`. `POST /api/v1/kettle/boil` греет до `boilTemperature`, `/warm` — до `warmTemperature` и держит тепло `warmMinutes` минут, `/stop` выключает. Снятый с базы или не выходящий на связь чайник не включается (409). `PUT /api/v1/kettle/settings` — `{boilTemperature: 40–99, warmTemperature: 40–90, warmMinutes: 60–1440}`, только суперпользователь.

Уведомление «вода готова» приходит по событиям чайника «вскипел» и «начал держать тепло», с задержкой до минуты; выключается на устройстве в настройках уведомлений.

## Устройства: названия и скрытые

`GET /devices/settings` отвечает `{"tvUrl", "tvFound", "phoneUrl", "names", "hidden", "canEdit"}`. `names` — свои названия устройств, `hidden` — устройства, убранные с экрана «Устройства». Устройств четыре: `tv`, `xbox`, `secondTv`, `phone`.

★ `PUT /devices/settings` принимает любые из полей `tvUrl`, `phoneUrl`, `names`, `hidden`:

```bash
curl -b cookies.txt -X PUT -H 'x-pi-control: 1' -H 'content-type: application/json' \
  -d '{"names": {"tv": "Гостиная"}, "hidden": ["xbox"]}' \
  http://127.0.0.1:5060/api/v1/devices/settings
```

`names` дополняет сохранённые названия, а не заменяет их: неназванные устройства остаются как были. Название — до 40 знаков; пустая строка возвращает название по умолчанию. `hidden` заменяет список целиком. Неизвестное устройство или слишком длинное название — 400. Скрытое устройство по-прежнему опрашивается и отдаётся по `GET /devices/tv` и `/devices/phone`: скрывается только карточка. Свои названия показывает только экран «Устройства».
