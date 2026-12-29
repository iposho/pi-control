import type {ClimateTrends, DeviceStats, EnergySummary, SocketsSummary, VoiceStats, WeeklyReport} from '../../../src/api/client.ts';

const DAY_MS = 24 * 3600_000;
const pad = (value: number) => String(value).padStart(2, '0');
export const localDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const round = (value: number, digits: number) => Number(value.toFixed(digits));

/** Замер занятого места за день. */
export interface DiskSample {
  day: string;
  usedBytes: number;
  totalBytes: number;
}

const daysWord = (count: number) => {
  const tail = count % 100 > 10 && count % 100 < 20 ? 'дней' : count % 10 === 1 ? 'день' : count % 10 >= 2 && count % 10 <= 4 ? 'дня' : 'дней';
  return `${count} ${tail}`;
};

/** Меньше — и рост, и прогноз были бы гаданием по двум точкам. */
export const FORECAST_MIN_DAYS = 4;
/** Рост медленнее этого в день считаем шумом: журналы пишутся и чистятся. */
const NOISE_BYTES_PER_DAY = 20 * 1024 * 1024;

/**
 * Прогноз по прямой через замеры последних недель: сколько прибавляется в день и когда место кончится.
 * daysLeft = null — данных мало или место не убывает.
 */
export function forecastDisk(samples: DiskSample[]): WeeklyReport['disk'] {
  const last = samples.at(-1);
  if (!last) return null;
  const base = {usedBytes: last.usedBytes, totalBytes: last.totalBytes, freeBytes: Math.max(0, last.totalBytes - last.usedBytes)};
  const points = samples.slice(-30).map((sample) => ({x: Date.parse(`${sample.day}T12:00:00`) / DAY_MS, y: sample.usedBytes}));
  const span = points.length > 1 ? points[points.length - 1].x - points[0].x : 0;
  if (points.length < FORECAST_MIN_DAYS || span < FORECAST_MIN_DAYS - 1) {
    return {...base, growthPerDayBytes: null, daysLeft: null, note: `Прогноз появится, когда накопится ${FORECAST_MIN_DAYS} дня замеров: пока их ${points.length}.`};
  }
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  const slope = points.reduce((sum, point) => sum + (point.x - meanX) * (point.y - meanY), 0) / points.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0);
  const growth = Math.round(slope);
  if (growth < NOISE_BYTES_PER_DAY) return {...base, growthPerDayBytes: growth, daysLeft: null, note: 'Место не убывает.'};
  const daysLeft = Math.floor(base.freeBytes / growth);
  return {
    ...base,
    growthPerDayBytes: growth,
    daysLeft,
    note: daysLeft > 730 ? 'При таком росте места хватит больше чем на два года.' : `При таком росте место кончится примерно через ${daysWord(daysLeft)}.`,
  };
}

export interface WeeklyInput {
  /** Последний день недели отчёта, ГГГГ-ММ-ДД. */
  day: string;
  now: Date;
  trends: ClimateTrends | null;
  energy: EnergySummary | null;
  /** Проверки Uptime Kuma за неделю; null — Kuma не подключён или база не прочиталась. */
  services: {name: string; up: number; down: number; intervalSeconds: number}[] | null;
  /** Обрывы связи плат за неделю; null — база не ответила. */
  boards: {name: string; drops: number}[] | null;
  devices?: DeviceStats | null;
  voice?: VoiceStats | null;
  sockets?: SocketsSummary | null;
  disk: DiskSample[];
}

/** Сумма расхода за семь дней, кончающихся `endDay` включительно, и за семь дней до них. */
export function energyWeek(energy: EnergySummary, endDay: string): NonNullable<WeeklyReport['energy']> {
  const end = energy.days.findIndex((item) => item.date === endDay);
  const last = end === -1 ? energy.days.length - 1 : end;
  const sum = (from: number, to: number) => energy.days.slice(Math.max(0, from), Math.max(0, to)).reduce((acc, item) => ({kwh: acc.kwh + (item.kwh ?? 0), cost: acc.cost + (item.cost ?? 0), days: acc.days + (item.kwh === null ? 0 : 1)}), {kwh: 0, cost: 0, days: 0});
  const now = sum(last - 6, last + 1);
  const before = sum(last - 13, last - 6);
  return {
    kwh: round(now.kwh, 2),
    cost: round(now.cost, 0),
    days: now.days,
    // Сравнивать с неполной прошлой неделей нечестно.
    beforeKwh: before.days === 7 ? round(before.kwh, 2) : null,
    currency: energy.tariff.currency,
  };
}

export function buildWeekly(input: WeeklyInput): WeeklyReport {
  const end = new Date(`${input.day}T12:00:00`);
  const services = input.services
    ? input.services
        .map((item) => {
          const total = item.up + item.down;
          return {
            name: item.name,
            downMinutes: Math.round((item.down * item.intervalSeconds) / 60),
            upPercent: total > 0 ? round((item.up / total) * 100, 2) : null,
          };
        })
        .sort((a, b) => b.downMinutes - a.downMinutes || a.name.localeCompare(b.name, 'ru'))
    : null;
  const boards = input.boards ? [...input.boards].sort((a, b) => b.drops - a.drops || a.name.localeCompare(b.name, 'ru')) : null;
  const disk = forecastDisk(input.disk);
  const energy = input.energy ? energyWeek(input.energy, input.day) : null;
  const climate = input.trends
    ? input.trends.rooms.map((room) => ({name: room.name, summary: room.summary, stuffyHours: room.stuffyHours?.now ?? null, metrics: room.metrics}))
    : null;
  const devices = input.devices?.available
    ? {
        tvSeconds: input.devices.totals.tv.seconds,
        secondTvSeconds: input.devices.totals.secondTv.seconds,
        xboxSeconds: input.devices.totals.xbox.seconds,
        kettleHeatingSeconds: input.devices.totals.kettle.heatingSeconds,
        kettleWarmSeconds: input.devices.totals.kettle.warmSeconds,
        kettleBoils: input.devices.totals.kettle.boils,
        lightSeconds: input.devices.totals.lights.reduce((sum, item) => sum + item.seconds, 0),
        switchSeconds: input.devices.totals.switches.reduce((sum, item) => sum + item.seconds, 0),
      }
    : null;
  const voice = input.voice && (input.voice.available || input.voice.totals.attempts > 0)
    ? {
        attempts: input.voice.totals.attempts,
        commands: input.voice.totals.commands,
        successful: input.voice.totals.successful,
        failed: input.voice.totals.failed,
        noText: input.voice.totals.noText,
      }
    : null;
  const anomalies = input.sockets
    ? input.sockets.sockets.flatMap((socket) =>
        socket.anomaly
          ? [{name: socket.name, kind: socket.anomaly.kind, date: socket.anomaly.date, kwh: socket.anomaly.kwh, averageKwh: socket.anomaly.averageKwh}]
          : []
      )
    : null;

  // Заголовок — что на этой неделе заслуживает внимания; спокойная неделя так и называется.
  const news: string[] = [];
  const down = services?.filter((item) => item.downMinutes >= 5) ?? [];
  if (down.length > 0) news.push(`${down[0].name} не отвечал ${duration(down[0].downMinutes)}${down.length > 1 ? ` и ещё ${down.length - 1}` : ''}`);
  const flaky = boards?.filter((item) => item.drops >= 100) ?? [];
  if (flaky.length > 0) news.push(`плата «${flaky[0].name}» теряла связь ${flaky[0].drops} раз`);
  if (disk?.daysLeft !== null && disk?.daysLeft !== undefined && disk.daysLeft < 60) news.push(`места на диске осталось на ${daysWord(disk.daysLeft)}`);
  const stuffy = climate?.filter((room) => (room.stuffyHours ?? 0) >= 20) ?? [];
  if (stuffy.length > 0) news.push(`в комнате «${stuffy[0].name}» было душно ${stuffy[0].stuffyHours} ч`);
  const odd = anomalies?.filter((item) => item.kind === 'high') ?? [];
  if (odd.length > 0) news.push(`розетка «${odd[0].name}» потребила ${odd[0].kwh.toFixed(2).replace('.', ',')} кВт·ч за сутки`);
  const headline = news.length === 0 ? 'Спокойная неделя: службы отвечали, место есть.' : `За неделю: ${news.join('; ')}.`;

  return {
    day: input.day,
    from: localDay(new Date(end.getTime() - 6 * DAY_MS)),
    generatedAt: input.now.toISOString(),
    headline,
    climate,
    energy,
    devices,
    voice,
    anomalies,
    services,
    boards,
    disk,
  };
}

/** «2 ч 15 мин», «40 мин». */
export function duration(minutes: number): string {
  if (minutes < 60) return `${minutes} мин`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} ч` : `${hours} ч ${rest} мин`;
}

/** Воскресенье, после десяти утра: время собрать отчёт за неделю. */
export function isReportTime(now: Date): boolean {
  return now.getDay() === 0 && now.getHours() >= 10;
}
