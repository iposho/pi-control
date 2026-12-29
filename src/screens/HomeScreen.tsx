import React, {useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {api, formatTimeShort, type ClimateHistoryPoint, type ClimateSensor, type SystemStatus, type Weather} from '../api/client';
import {Sparkline} from '../components/Sparkline';
import {useApp} from '../context/AppContext';
import {useApiQuery} from '../hooks/useApiQuery';
import {degrees, durationWords, num, plural, withUnit} from '../utils/format';
import {NORMS, outOfNorm, type Norm} from '../utils/norms';
import {CHANGELOG_ROUTE, markReleasesSeen, unseenReleases, type Release} from '../version';
import {notifyNotificationsChanged} from '../components/NotificationBell';
import {collectAttention, DRY_HUMIDITY, ROOM_WHERE, type AttentionItem} from './attention';
import {buildTiles, weatherLine, type Tile} from './digest';
import {arrangeTiles, DEFAULT_HOME_TILES, FIXED_TILES, moveTile, orderTiles, toggleTile} from './home-tiles';
import {summarizeContainers} from './containers';
import {Reading} from '../components/Reading';

/** Строка «что нового»: появляется один раз после обновления. Мелко и внизу — это не новость дня. */
const WhatsNew: React.FC = () => {
  const {navigateTo} = useApp();
  const [release, setRelease] = useState<Release | null>(() => unseenReleases()[0] ?? null);
  if (!release) return null;

  const dismiss = () => {
    markReleasesSeen();
    setRelease(null);
    notifyNotificationsChanged();
  };

  return (
    <div className="flex flex-wrap items-baseline gap-x-5">
      <p className="text-sm text-ink">
        Вышла{' '}
        <button
          type="button"
          title="Что изменилось"
          onClick={() => {
            dismiss();
            navigateTo(CHANGELOG_ROUTE);
          }}
          className="link min-h-[44px] whitespace-nowrap"
        >
          версия {release.version}
        </button>
      </p>
      <button type="button" onClick={dismiss} className="link-action ml-auto min-h-[44px] text-sm whitespace-nowrap">
        Скрыть
      </button>
    </div>
  );
};

/** Маленький последний снимок: и сам ответ «что дома», и ссылка на раздел «Камера». */
const CameraPreview: React.FC<{camera: HomeData['camera']}> = ({camera}) => {
  const {navigateTo} = useApp();
  if (!camera || camera.snapshotUrl === null || camera.capturedAt === null) return null;
  return (
    <button
      type="button"
      onClick={() => navigateTo('camera')}
      className="home-camera flex max-w-2xl items-center gap-3 text-left"
    >
      <img
        src={camera.snapshotUrl}
        alt={`Камера ${camera.cameraName}`}
        loading="lazy"
        className="aspect-video w-32 shrink-0 bg-wash object-cover sm:w-40"
      />
      <span className="min-w-0 text-sm">
        <span className="link">Камера</span>
        <span className="block text-mute">
          {camera.isStreaming ? 'идёт трансляция' : `снимок в${NBSP}${formatTimeShort(camera.capturedAt)}`}
        </span>
      </span>
    </button>
  );
};

const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const BAD = 'font-bold text-danger';
/** Стоит глянуть, но не авария. */
const WARN = 'font-bold text-warn';
const NBSP = '\u00a0';
/** «Не отвечает» → «не отвечает», но «5,6 Вт» и «Xbox» не трогаем. */
const lowerFirst = (text: string) => (/^[А-ЯЁ][а-яё]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);

/** Всё, что главная знает о доме и сервере. Запросы те же, что у разделов: данные из общей памяти. */
function useHomeData() {
  const statusQuery = useApiQuery('system_status', api.system.getStatus);
  const dockerQuery = useApiQuery('docker_list', api.docker.list);
  const sensorsQuery = useApiQuery('climate_sensors', api.climate.getSensors);
  const servicesQuery = useApiQuery('services', api.services.get);
  const weatherQuery = useApiQuery('daily_weather', api.daily.getWeather);
  const ratesQuery = useApiQuery('daily_rates', api.daily.getRates);
  const tvQuery = useApiQuery('devices_tv', api.devices.getTv);
  const phoneQuery = useApiQuery('devices_phone', api.devices.getPhone);
  const energyQuery = useApiQuery('energy_summary', api.energy.getSummary);
  const mediaQuery = useApiQuery('media_state', api.media.getState);
  const birdfeederQuery = useApiQuery('birdfeeder_state', api.birdfeeder.getState);
  const cameraQuery = useApiQuery('camera_state', api.camera.getState);
  const downloadsQuery = useApiQuery('downloads_list', api.downloads.list);
  const assistantQuery = useApiQuery('assistant_usage', api.assistant.getUsage);

  const containers = dockerQuery.data;
  const services = servicesQuery.data;
  const {settings} = useApp();
  const allTiles = buildTiles({
    containers,
    services,
    rates: ratesQuery.data,
    tv: tvQuery.data,
    phone: phoneQuery.data,
    energy: energyQuery.data,
    media: mediaQuery.data,
    birdfeeder: birdfeederQuery.data,
    camera: cameraQuery.data,
    downloads: downloadsQuery.data,
    assistant: assistantQuery.data,
  });
  const tiles = arrangeTiles(allTiles, settings.homeTiles);
  const attention = collectAttention({
    status: statusQuery.data,
    containers,
    sensors: sensorsQuery.data,
    services: services?.monitors,
  });
  return {
    status: statusQuery.data,
    statusUpdatedAt: statusQuery.updatedAt,
    isRefreshing: statusQuery.isRefreshing,
    sensors: sensorsQuery.data ?? [],
    weather: weatherQuery.data,
    rates: ratesQuery.data,
    containers,
    services,
    tiles,
    allTiles,
    attention,
    camera: cameraQuery.data,
  };
}

type HomeData = ReturnType<typeof useHomeData>;

/** Тревоги — первыми и вывороткой: ради них главную и открывают. */
const Alerts: React.FC<{items: AttentionItem[]}> = ({items}) => {
  const {navigateTo} = useApp();
  if (items.length === 0) return null;
  return (
    <ul aria-label="Требует внимания" className="home-alerts max-w-2xl space-y-2">
      {items.map((item) => {
        const [title, detail] = item.text.split(' — ');
        return (
          <li
            key={item.id}
            className={item.level === 'danger' ? 'bg-accent text-on-accent' : 'border-l-4 border-ink bg-wash text-ink'}
          >
            {/* Фон у строки, а не у кнопки: это сообщение, а не кнопка с краем и тенью. */}
            <button type="button" onClick={() => navigateTo(item.route)} className="block min-h-[44px] w-full px-3.5 py-2.5 text-left">
              <b className="block text-base">{title}</b>
              {detail && <span className="block text-sm opacity-70">{detail}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
};

/** «Сервер работает 8 дней. Процессор 79 %, …» — норма одним предложением, отклонение жирным. */
const ServerSentence: React.FC<{status: SystemStatus | null; data: HomeData; short?: boolean; className?: string}> = ({
  status,
  data,
  short,
  className = 'text-base',
}) => {
  const {navigateTo} = useApp();
  const parts: Array<{label: string; value: number | null; unit: string; norm: Norm}> = status
    ? [
        {label: 'процессор', value: status.cpuLoad, unit: '%', norm: NORMS.cpuLoad},
        {label: 'нагрев', value: status.cpuTemp, unit: '°', norm: NORMS.cpuTemp},
        {label: 'память', value: status.memoryPercent, unit: '%', norm: NORMS.memory},
        {label: 'диск', value: status.diskPercent, unit: '%', norm: NORMS.disk},
      ]
    : [];
  const shown = (short ? parts.slice(2) : parts).filter((part) => part.value !== null);
  const {containers, services} = data;
  const docker = summarizeContainers(containers ?? []);
  const watched = services?.configured ? services.monitors.filter((monitor) => monitor.status !== 'paused') : [];
  const down = watched.filter((monitor) => monitor.status === 'down');

  return (
    <p className={`max-w-2xl ${className}`}>
      {status && !short && (
        <>
          <button type="button" className="link" onClick={() => navigateTo('system')}>
            Сервер
          </button>{' '}
          работает {durationWords(status.uptimeSeconds)}.{' '}
        </>
      )}
      {shown.map((part, index) => (
        <React.Fragment key={part.label}>
          {index === 0 ? cap(part.label) : part.label}{' '}
          <Reading
            text={part.unit === '°' ? degrees(part.value as number) : withUnit(part.value as number, part.unit)}
            bad={outOfNorm(part.value, part.norm)}
            className={!outOfNorm(part.value, part.norm) && index === 0 && !short ? 'font-bold' : undefined}
          />
          {index < shown.length - 1 ? ', ' : '. '}
        </React.Fragment>
      ))}
      {containers && containers.length > 0 && (
        <>
          <button type="button" className="link" onClick={() => navigateTo('docker')}>
            Контейнеры
          </button>{' '}
          {docker.level === null ? (
            docker.text
          ) : (
            <span className={docker.level === 'danger' ? BAD : WARN}>{docker.text}</span>
          )}
          {watched.length > 0 ? ', ' : '.'}
        </>
      )}
      {watched.length > 0 && (
        <>
          <button type="button" className="link" onClick={() => navigateTo('services')}>
            сервисы
          </button>{' '}
          {down.length === 0 ? 'отвечают' : <span className={BAD}>не отвечают: {down.map((monitor) => monitor.name).join(', ')}</span>}.
        </>
      )}
    </p>
  );
};

/** Остальные разделы строками: название слева, состояние справа. */
const Rest: React.FC<{tiles: Tile[]; skip?: string[]}> = ({tiles, skip = []}) => {
  const {navigateTo} = useApp();
  return (
    <ul aria-label="Разделы" className="home-rest max-w-2xl border-t border-ink">
      {tiles
        .filter((tile) => !skip.includes(tile.id))
        .map((tile) => (
          <li key={tile.id} className="border-b border-rule">
            <button
              type="button"
              onClick={() => navigateTo(tile.route)}
              className="flex min-h-[44px] w-full items-baseline justify-between gap-4 py-2 text-left"
            >
              <span className="shrink-0 text-base text-mute">{tile.label}</span>
              <span className="min-w-0 text-right">
                <span className={`block text-base tabular-nums ${tile.level === 'danger' ? BAD : tile.level === 'warn' ? WARN : 'text-ink'}`}>
                  {tile.lines ? tile.lines.join(' · ') : tile.value}
                </span>
                {tile.note && <span className="block truncate text-xs text-mute">{tile.note}</span>}
              </span>
            </button>
          </li>
        ))}
    </ul>
  );
};

const WeatherRow: React.FC<{weather: Weather | null}> = ({weather}) => {
  const {navigateTo} = useApp();
  if (!weather) return null;
  return (
    <button
      type="button"
      onClick={() => navigateTo('daily')}
      className="surface-card flex w-full max-w-2xl items-end justify-between gap-4 pt-3 text-left"
    >
      <span className="figure text-[3.25rem] text-ink">{degrees(weather.current.temperature)}</span>
      <span className="text-right text-sm text-mute">
        {weather.place.name}
        <br />
        {weatherLine(weather)}
      </span>
    </button>
  );
};

/** Вид «Таблицы»: тревоги, погода, комнаты таблицей, сервер одним предложением. */
const HomeTables: React.FC<{data: HomeData}> = ({data}) => {
  const {navigateTo} = useApp();
  return (
    <>
      <Alerts items={data.attention} />
      <WeatherRow weather={data.weather} />
      {data.sensors.length > 0 && (
        <div className="surface-card max-w-2xl">
        <table className="w-full text-base">
          <tbody>
            {data.sensors.map((sensor) => (
              <tr key={sensor.id} className="cursor-pointer border-b border-rule" onClick={() => navigateTo('climate')}>
                <th scope="row" className="py-2.5 text-left font-normal text-mute">
                  <button type="button" onClick={() => navigateTo('climate')}>
                    {sensor.name}
                  </button>
                </th>
                <td className="py-2.5 text-right tabular-nums">
                  {sensor.temperature !== null && <b>{degrees(sensor.temperature, 1)}</b>}
                  {sensor.humidity !== null && (
                    <>
                      {' · '}
                      <Reading text={withUnit(sensor.humidity, '%')} bad={sensor.id !== 'balcony' && sensor.humidity < DRY_HUMIDITY} />
                    </>
                  )}
                  {sensor.co2 !== null && (
                    <>
                      {' · '}
                      <Reading text={withUnit(sensor.co2, 'ppm')} bad={outOfNorm(sensor.co2, NORMS.co2)} />
                    </>
                  )}
                  {outOfNorm(sensor.pm25, NORMS.pm25) && (
                    <>
                      {' · '}
                      PM2.5 <span className={BAD}>{num(sensor.pm25 as number)}</span>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      <ServerSentence status={data.status} data={data} />
      <Rest tiles={data.tiles} skip={['docker', 'services']} />
    </>
  );
};

const CURRENCY_NAME: Record<string, string> = {USD: 'доллар', EUR: 'евро', RUB: 'рубль', GBP: 'фунт'};

/** Одна комната одним предложением: «В квартире 25,1°, влажность 15 % — мало». */
function roomSentence(sensor: ClimateSensor): React.ReactNode {
  const indoor = sensor.id !== 'balcony';
  const bits: React.ReactNode[] = [];
  if (sensor.temperature !== null) bits.push(degrees(sensor.temperature, 1));
  if (indoor && sensor.humidity !== null) {
    const dry = sensor.humidity < DRY_HUMIDITY;
    bits.push(
      <>
        влажность <Reading text={withUnit(sensor.humidity, '%')} bad={dry} />
        {dry ? `${NBSP}— мало` : ''}
      </>
    );
  }
  if (outOfNorm(sensor.co2, NORMS.co2)) {
    bits.push(
      <>
        CO₂ <Reading text={withUnit(sensor.co2 as number, 'ppm')} bad />&nbsp;— пора проветрить
      </>
    );
  }
  if (outOfNorm(sensor.pm25, NORMS.pm25)) {
    bits.push(
      <>
        пыль PM2.5 <span className={BAD}>{num(sensor.pm25 as number)}</span>
        {indoor ? '' : ', окно лучше не открывать'}
      </>
    );
  }
  // Датчик на месте, но показаний нет: говорим об этом, а не обрываем фразу.
  if (bits.length === 0) return `${NBSP}— показаний нет`;
  return bits.map((bit, index) => (
    <React.Fragment key={index}>
      {index > 0 ? ', ' : ' '}
      {bit}
    </React.Fragment>
  ));
}

/** Вид «Текст»: главная — записка от дома. Заголовок сообщает новость, а не называет экран. */
const HomeText: React.FC<{data: HomeData}> = ({data}) => {
  const {navigateTo} = useApp();
  const {attention, sensors, weather, rates, tiles} = data;
  // До трёх новостей — словами; дальше заголовок перестаёт читаться, остальное считаем.
  const news = attention.slice(0, attention.length > 3 ? 2 : 3).map((item) => item.short);
  const more = attention.length - news.length;
  const headline =
    attention.length === 0
      ? 'Дома и на сервере всё в порядке'
      : cap(
          more > 0
            ? `${news.join(', ')} — и ещё ${more}${NBSP}${plural(more, 'замечание', 'замечания', 'замечаний')}`
            : news.length > 1
              ? `${news.slice(0, -1).join(', ')} и ${news[news.length - 1]}`
              : news[0]
        );
  // Пустые состояния («0 готово», «неизвестно») в записке — шум: о них молчим.
  const rest = tiles.filter(
    (tile) =>
      !['docker', 'services', 'rates', 'assistant'].includes(tile.id) &&
      tile.value !== '—' &&
      !/^0\s/.test(tile.value) &&
      tile.value !== 'Неизвестно'
  );

  return (
    <>
      <div className="max-w-2xl">
        <p className="text-sm text-mute">
          {new Date().toLocaleDateString('ru-RU', {weekday: 'long', day: 'numeric', month: 'long'})}
        </p>
        <h2 className="screen-title mt-1">
          {attention.length > 0 ? (
            <button type="button" className="text-left" onClick={() => navigateTo(attention[0].route)}>
              {headline}
            </button>
          ) : (
            headline
          )}
        </h2>
      </div>

      <div className="max-w-2xl space-y-3 text-[1.0625rem] leading-relaxed" style={{textWrap: 'pretty'}}>
        {sensors.length > 0 && (
          <p>
            {sensors.map((sensor) => (
              <React.Fragment key={sensor.id}>
                <button type="button" className="link" onClick={() => navigateTo('climate')}>
                  {cap(ROOM_WHERE[sensor.id] ?? sensor.name)}
                </button>
                {roomSentence(sensor)}.{' '}
              </React.Fragment>
            ))}
          </p>
        )}
        {weather && (
          <p>
            <button type="button" className="link" onClick={() => navigateTo('daily')}>
              На улице
            </button>{' '}
            {degrees(weather.current.temperature)}, {weatherLine(weather)}.
          </p>
        )}
        {/* Размер и шаг строк — как у соседних абзацев записки. */}
        <ServerSentence status={data.status} data={data} className="" />
        {rest.length > 0 && (
          <p>
            {rest.map((tile) => (
              <React.Fragment key={tile.id}>
                <button type="button" className="link" onClick={() => navigateTo(tile.route)}>
                  {tile.label}
                </button>
                {`${NBSP}— `}
                {lowerFirst(tile.value)}.{' '}
              </React.Fragment>
            ))}
          </p>
        )}
        {rates && rates.currencies.length > 0 && (
          <p className="text-mute">
            {cap(
              rates.currencies
                .map(
                  (currency) =>
                    `${CURRENCY_NAME[currency.code] ?? currency.code} ${num(currency.buy, currency.buy < 20 ? 2 : 0)}${NBSP}/${NBSP}${num(currency.sell, currency.sell < 20 ? 2 : 0)}`
                )
                .join(', ')
            )}
            {NBSP}֏.{' '}
            <button type="button" className="link" onClick={() => navigateTo('daily')}>
              Все курсы
            </button>
          </p>
        )}
      </div>

      <button
        type="button"
        onClick={() => navigateTo('assistant')}
        className="block min-h-[52px] w-full max-w-2xl bg-accent px-4 text-base font-bold text-on-accent"
      >
        Спросить помощника
      </button>
    </>
  );
};

/** Не больше сорока точек: на телефоне строчный график шире не бывает. */
function thin<T>(points: T[], limit = 40): T[] {
  if (points.length <= limit) return points;
  const step = points.length / limit;
  const out = Array.from({length: limit}, (_, index) => points[Math.floor(index * step)]);
  out[limit - 1] = points[points.length - 1];
  return out;
}

interface ChartCell {
  id: string;
  label: string;
  value: string;
  bad: boolean;
  values: Array<number | null>;
  norm?: Norm;
  route: string;
}

/** Вид «Графики»: у каждой цифры — её сутки и серая полоса нормы. */
const HomeCharts: React.FC<{data: HomeData}> = ({data}) => {
  const {navigateTo} = useApp();
  const {sensors, status, weather, attention} = data;
  // Порядок запросов постоянный: датчиков всегда три.
  const apartment = useApiQuery('climate_history_apartment', () => api.climate.getHistory('apartment'), {autoRefresh: false});
  const bedroom = useApiQuery('climate_history_bedroom', () => api.climate.getHistory('bedroom'), {autoRefresh: false});
  const balcony = useApiQuery('climate_history_balcony', () => api.climate.getHistory('balcony'), {autoRefresh: false});
  const systemDay = useApiQuery('system_history_day', () => api.system.getHistory('day'), {autoRefresh: false});
  const history: Record<ClimateSensor['id'], ClimateHistoryPoint[]> = {
    apartment: thin(apartment.data ?? []),
    bedroom: thin(bedroom.data ?? []),
    balcony: thin(balcony.data ?? []),
  };
  const system = thin(systemDay.data ?? []);

  const cells: ChartCell[] = [];
  for (const sensor of sensors) {
    const indoor = sensor.id !== 'balcony';
    const series = history[sensor.id] ?? [];
    if (sensor.temperature !== null) {
      cells.push({
        id: `t-${sensor.id}`,
        label: sensor.name,
        value: degrees(sensor.temperature, 1),
        bad: false,
        values: series.map((point) => point.temperature),
        norm: indoor ? NORMS.roomTemperature : undefined,
        route: 'climate',
      });
    }
    if (indoor && sensor.humidity !== null) {
      cells.push({
        id: `h-${sensor.id}`,
        label: `Влажность ${ROOM_WHERE[sensor.id] ?? ''}`.trim(),
        value: withUnit(sensor.humidity, '%'),
        bad: sensor.humidity < DRY_HUMIDITY,
        values: series.map((point) => point.humidity),
        norm: NORMS.humidity,
        route: 'climate',
      });
    }
    if (sensor.co2 !== null) {
      cells.push({
        id: `co2-${sensor.id}`,
        label: 'CO₂, ppm',
        value: num(sensor.co2),
        bad: outOfNorm(sensor.co2, NORMS.co2),
        values: series.map((point) => point.co2),
        norm: NORMS.co2,
        route: 'climate',
      });
    }
    if (sensor.pm25 !== null) {
      cells.push({
        id: `pm-${sensor.id}`,
        label: `PM2.5 ${ROOM_WHERE[sensor.id] ?? ''}`.trim(),
        value: num(sensor.pm25),
        bad: outOfNorm(sensor.pm25, NORMS.pm25),
        values: series.map((point) => point.pm25),
        norm: NORMS.pm25,
        route: 'climate',
      });
    }
  }
  if (status?.cpuLoad != null) {
    cells.push({
      id: 'cpu',
      label: 'Процессор',
      value: withUnit(status.cpuLoad, '%'),
      bad: outOfNorm(status.cpuLoad, NORMS.cpuLoad),
      values: system.map((point) => point.cpu),
      norm: NORMS.cpuLoad,
      route: 'system',
    });
  }
  if (status?.cpuTemp != null) {
    cells.push({
      id: 'temp',
      label: 'Нагрев',
      value: degrees(status.cpuTemp),
      bad: outOfNorm(status.cpuTemp, NORMS.cpuTemp),
      values: system.map((point) => point.temp),
      norm: NORMS.cpuTemp,
      route: 'system',
    });
  }

  return (
    <>
      {attention.length > 0 && (
        <ul aria-label="Требует внимания" className="home-alerts-plain max-w-2xl">
          {attention.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => navigateTo(item.route)}
                className={`min-h-[32px] text-left text-base ${item.level === 'danger' ? BAD : 'font-bold text-ink'}`}
              >
                {item.text}
              </button>
            </li>
          ))}
        </ul>
      )}
      {weather && (
        <p className="max-w-2xl text-sm text-mute">
          <button type="button" className="link" onClick={() => navigateTo('daily')}>
            {weather.place.name}
          </button>
          : {degrees(weather.current.temperature)}, {weatherLine(weather)}.
        </p>
      )}
      {cells.length > 0 && (
        <div className="home-kpi grid max-w-2xl grid-cols-2 gap-x-6 gap-y-4 border-t border-ink pt-3 sm:grid-cols-3">
          {cells.map((cell) => (
            <button key={cell.id} type="button" onClick={() => navigateTo(cell.route)} className="min-w-0 text-left">
              <span className="block truncate text-xs text-mute">{cell.label}</span>
              <span className="mt-0.5 grid grid-cols-[auto_1fr] items-end gap-2">
                <Reading
                  text={cell.value}
                  bad={cell.bad}
                  badClass="text-danger"
                  className="text-[1.4rem] leading-tight font-bold tracking-tight whitespace-nowrap text-ink"
                />
                <Sparkline values={cell.values} norm={cell.norm} label={`${cell.label} за сутки, сейчас ${cell.value}`} />
              </span>
            </button>
          ))}
        </div>
      )}
      <p className="max-w-2xl text-xs text-mute">
        Серая полоса — норма. Точка — сейчас, красная — за пределами нормы. Слева — сутки назад.
      </p>
      <ServerSentence status={status} data={data} short />
      <Rest tiles={data.tiles} skip={['docker', 'services']} />
    </>
  );
};

/** Вид «Минимализм»: только текст в духе lib.ru — тревоги списком и один реестр разделов. */
const HomeMinimal: React.FC<{data: HomeData}> = ({data}) => {
  const {navigateTo} = useApp();

  return (
    <>
      {data.attention.length > 0 && (
        <section aria-label="Требует внимания" className="max-w-2xl">
          <h2 className="section-title text-ink">Требует внимания</h2>
          <ul className="mt-2 space-y-1">
            {data.attention.map((item) => {
              const [title, detail] = item.text.split(' — ');
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => navigateTo(item.route)}
                    className={`min-h-[36px] text-left [overflow-wrap:anywhere] ${
                      item.level === 'danger' ? 'text-danger' : 'text-ink'
                    }`}
                  >
                    <span aria-hidden="true" className="mr-1.5 text-mute">*</span>
                    <span className="underline underline-offset-2">{title}</span>
                    {detail && <span className="text-mute"> — {detail}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <ul aria-label="Разделы" className="max-w-2xl divide-y divide-rule border-t border-dashed border-rule">
        {data.weather && (
          <li>
            <button
              type="button"
              onClick={() => navigateTo('daily')}
              className="flex min-h-[40px] w-full items-baseline justify-between gap-4 py-1.5 text-left"
            >
              <span className="shrink-0 text-mute">{data.weather.place.name}</span>
              <span className="min-w-0 break-words text-right tabular-nums text-ink">
                {degrees(data.weather.current.temperature)} · {weatherLine(data.weather)}
              </span>
            </button>
          </li>
        )}
        {data.sensors.map((sensor) => (
          <li key={`sensor-${sensor.id}`}>
            <button
              type="button"
              onClick={() => navigateTo('climate')}
              className="flex min-h-[40px] w-full items-baseline justify-between gap-4 py-1.5 text-left"
            >
              <span className="shrink-0 text-mute">{sensor.name}</span>
              <span className="min-w-0 break-words text-right tabular-nums text-ink">
                {sensor.temperature !== null && <span>{degrees(sensor.temperature, 1)}</span>}
                {sensor.humidity !== null && (
                  <>
                    {' · '}
                    <Reading
                      text={withUnit(sensor.humidity, '%')}
                      bad={sensor.id !== 'balcony' && sensor.humidity < DRY_HUMIDITY}
                    />
                  </>
                )}
                {sensor.co2 !== null && (
                  <>
                    {' · '}
                    <Reading text={withUnit(sensor.co2, 'ppm')} bad={outOfNorm(sensor.co2, NORMS.co2)} />
                  </>
                )}
                {outOfNorm(sensor.pm25, NORMS.pm25) && (
                  <>
                    {' · '}
                    PM2.5 <span className={BAD}>{num(sensor.pm25 as number)}</span>
                  </>
                )}
              </span>
            </button>
          </li>
        ))}
        {data.status && (
          <li>
            <button
              type="button"
              onClick={() => navigateTo('system')}
              className="flex min-h-[40px] w-full items-baseline justify-between gap-4 py-1.5 text-left"
            >
              <span className="shrink-0 text-mute">Сервер</span>
              <span className="min-w-0 break-words text-right tabular-nums text-ink">
                {durationWords(data.status.uptimeSeconds)}
                {data.status.cpuLoad !== null && (
                  <>
                    {' · '}
                    <Reading
                      text={`CPU ${withUnit(data.status.cpuLoad, '%')}`}
                      bad={outOfNorm(data.status.cpuLoad, NORMS.cpuLoad)}
                    />
                  </>
                )}
                {data.status.cpuTemp !== null && (
                  <>
                    {' · '}
                    <Reading
                      text={degrees(data.status.cpuTemp)}
                      bad={outOfNorm(data.status.cpuTemp, NORMS.cpuTemp)}
                    />
                  </>
                )}
                {data.status.memoryPercent !== null && (
                  <>
                    {' · '}
                    <Reading
                      text={`ОЗУ ${withUnit(data.status.memoryPercent, '%')}`}
                      bad={outOfNorm(data.status.memoryPercent, NORMS.memory)}
                    />
                  </>
                )}
                {data.status.diskPercent !== null && (
                  <>
                    {' · '}
                    <Reading
                      text={`диск ${withUnit(data.status.diskPercent, '%')}`}
                      bad={outOfNorm(data.status.diskPercent, NORMS.disk)}
                    />
                  </>
                )}
              </span>
            </button>
          </li>
        )}
        {data.tiles.map((tile) => (
          <li key={tile.id}>
            <button
              type="button"
              onClick={() => navigateTo(tile.route)}
              className="flex min-h-[40px] w-full items-baseline justify-between gap-4 py-1.5 text-left"
            >
              <span className="shrink-0 text-mute">{tile.label}</span>
              <span className="min-w-0 break-words text-right">
                <span className={`block tabular-nums ${tile.level === 'danger' ? BAD : tile.level === 'warn' ? WARN : 'text-ink'}`}>
                  {tile.lines ? tile.lines.join(' · ') : tile.value}
                </span>
                {tile.note && <span className="block break-words text-xs text-mute">{tile.note}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
};

/** «Настроить блоки»: порядок строк главной и что из них скрыть. Действует на этом устройстве. */
const TilesEditor: React.FC<{tiles: Tile[]}> = ({tiles}) => {
  const {settings, updateSettings} = useApp();
  const [open, setOpen] = useState(false);
  const setup = settings.homeTiles;
  const movable = orderTiles(tiles, setup).filter((tile) => !FIXED_TILES.includes(tile.id));
  const ids = movable.map((tile) => tile.id);
  const save = (next: typeof setup) => updateSettings({homeTiles: next});
  const changed = setup.order.length > 0 || setup.hidden.length > 0;
  const step = 'link-action min-h-[44px] min-w-[36px] text-center disabled:opacity-30';

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="link-action min-h-[44px] text-sm whitespace-nowrap">
        Настроить блоки{setup.hidden.length > 0 ? ` (скрыто ${setup.hidden.length})` : ''}
      </button>
    );
  }
  return (
    <section aria-label="Настройка блоков главной" className="mt-3 w-full max-w-2xl basis-full">
      <h2 className="section-title text-ink">Блоки главной</h2>
      <p className="mt-1 text-sm text-mute">
        Порядок и видимость строк — на этом устройстве. Скрытый раздел остаётся в меню; тревоги показываются всегда.
      </p>
      <ul className="mt-2 border-t border-ink">
        {movable.map((tile, index) => {
          const hidden = setup.hidden.includes(tile.id);
          return (
            <li key={tile.id} className="flex items-center justify-between gap-2 border-b border-rule">
              <span className={`min-w-0 truncate text-base ${hidden ? 'text-mute line-through' : 'text-ink'}`}>{tile.label}</span>
              <span className="flex shrink-0 items-center gap-1 text-sm">
                <button type="button" aria-label={`${tile.label}: наверх`} disabled={index === 0} onClick={() => save(moveTile(setup, ids, tile.id, 'top'))} className={step}>⤒</button>
                <button type="button" aria-label={`${tile.label}: выше`} disabled={index === 0} onClick={() => save(moveTile(setup, ids, tile.id, -1))} className={step}>↑</button>
                <button type="button" aria-label={`${tile.label}: ниже`} disabled={index === movable.length - 1} onClick={() => save(moveTile(setup, ids, tile.id, 1))} className={step}>↓</button>
                <button type="button" aria-pressed={hidden} onClick={() => save(toggleTile(setup, tile.id))} className="link-action min-h-[44px] w-[5.5rem] text-right">
                  {hidden ? 'показать' : 'скрыть'}
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 flex flex-wrap gap-x-5 text-sm">
        <button type="button" onClick={() => setOpen(false)} className="link-action min-h-[44px] font-bold">Готово</button>
        {changed && (
          <button type="button" onClick={() => save(DEFAULT_HOME_TILES)} className="link-action min-h-[44px]">Вернуть как было</button>
        )}
      </div>
    </section>
  );
};

export const HomeScreen: React.FC = () => {
  const {isOnline, lastUpdatedAt, settings, triggerGlobalRefresh} = useApp();
  const data = useHomeData();
  const updatedLabel = formatTimeShort(lastUpdatedAt ?? data.statusUpdatedAt);

  return (
    <div className="home space-y-7">
      {!isOnline && (
        <p className="max-w-2xl text-base">
          <b className="bg-accent px-1 text-on-accent">Нет соединения.</b> Показываю то, что успело загрузиться.
        </p>
      )}
      {settings.layout === 'text' ? (
        <HomeText data={data} />
      ) : settings.layout === 'charts' || settings.layout === 'dashboard' || settings.layout === 'avant' ? (
        <HomeCharts data={data} />
      ) : settings.layout === 'minimal' ? (
        <HomeMinimal data={data} />
      ) : (
        <HomeTables data={data} />
      )}

      <CameraPreview camera={data.camera} />

      {/* Служебный низ: слева — что известно, справа — что с этим сделать. */}
      <div className="home-footer max-w-2xl">
        <WhatsNew />
        <div className="flex flex-wrap items-baseline justify-end gap-x-5">
          <p className="mr-auto text-sm text-mute">Данные на&nbsp;{updatedLabel}</p>
          <button
            type="button"
            onClick={triggerGlobalRefresh}
            className="link-action min-h-[44px] text-sm whitespace-nowrap"
          >
            <RefreshCw className={`mr-1.5 inline-block h-4 w-4 align-[-0.15em] ${data.isRefreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            Обновить
          </button>
          <TilesEditor tiles={data.allTiles} />
        </div>
      </div>
    </div>
  );
};
