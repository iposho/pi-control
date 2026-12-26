import {AxisTick, axisWidth} from '../../components/AxisTick';
import {Segmented} from '../../components/Segmented';
import React, {useEffect, useMemo, useState} from 'react';
import {RefreshCw, Thermometer} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  api,
  formatTimeShort,
  type AirQualityLevel,
  type ClimateHistoryPeriod,
  type ClimateHistoryPoint,
  type ClimateSensor,
} from '../../api/client';
import {
  EmptyState,
  ErrorState,
  ScreenSkeleton,
  SkeletonBlock,
  WidgetSkeleton,
} from '../../components/States';
import {useApp} from '../../context/AppContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';
import {Sparkline} from '../../components/Sparkline';
import {chartColors} from '../../utils/chart';
import {degrees, num, withUnit} from '../../utils/format';
import {NORMS, outOfNorm, type Norm} from '../../utils/norms';

type MetricKey = 'temperature' | 'humidity' | 'pressure' | 'co2' | 'pm25' | 'pm10';

interface Metric {
  key: MetricKey;
  /** Название в таблице и в заголовке графика. */
  label: string;
  /** То же в середине предложения: «Показать: влажность». */
  inline: string;
  unit: string;
  /** Сколько знаков после запятой показывать. */
  digits: number;
}

const ALL_METRICS: Metric[] = [
  {key: 'temperature', label: 'Температура', inline: 'температуру', unit: '°C', digits: 1},
  {key: 'humidity', label: 'Влажность', inline: 'влажность', unit: '%', digits: 0},
  {key: 'pressure', label: 'Давление', inline: 'давление', unit: 'мм рт. ст.', digits: 0},
  {key: 'co2', label: 'CO₂', inline: 'CO₂', unit: 'ppm', digits: 0},
  {key: 'pm25', label: 'Пыль PM2.5', inline: 'пыль PM2.5', unit: 'мкг/м³', digits: 0},
  {key: 'pm10', label: 'Пыль PM10', inline: 'пыль PM10', unit: 'мкг/м³', digits: 0},
];

const HISTORY_PERIODS: [ClimateHistoryPeriod, string][] = [
  ['day', 'за сутки'],
  ['week', 'за неделю'],
];

/** «за сутки» или «за неделю» — для заголовков и подписей графиков. */
function periodWords(period: ClimateHistoryPeriod): string {
  return period === 'week' ? 'за неделю' : 'за сутки';
}

/** Ключ кеша истории: сутки хранятся под прежним ключом, общим с главной. */
function historyKey(id: ClimateSensor['id'], period: ClimateHistoryPeriod): string {
  return period === 'day' ? `climate_history_${id}` : `climate_history_week_${id}`;
}

/** Выбор периода истории — так же, как на экране «Система». */
const PeriodSwitch: React.FC<{value: ClimateHistoryPeriod; onChange: (period: ClimateHistoryPeriod) => void}> = ({
  value,
  onChange,
}) => (
  <div className="mt-3">
    <Segmented label="За какое время" options={HISTORY_PERIODS.map(([period, label]) => ({value: period, label}))} value={value} onChange={onChange} />
  </div>
);

const SENSOR_IDS: ClimateSensor['id'][] = ['apartment', 'bedroom', 'balcony'];

/** Где стоит датчик — для фраз «сухо в квартире». */
const WHERE: Record<ClimateSensor['id'], string> = {
  apartment: 'в\u00a0квартире',
  bedroom: 'в\u00a0спальне',
  balcony: 'на\u00a0балконе',
};

/**
 * Норма показателя для конкретного датчика. Балкон — улица: комнатные температура и влажность
 * к нему не относятся, иначе он был бы красным всю зиму. У давления нормы нет.
 */
function normFor(sensor: Pick<ClimateSensor, 'id'>, key: MetricKey): Norm | null {
  const outdoors = sensor.id === 'balcony';
  switch (key) {
    case 'temperature':
      return outdoors ? null : NORMS.roomTemperature;
    case 'humidity':
      return outdoors ? null : NORMS.humidity;
    case 'co2':
      return NORMS.co2;
    case 'pm25':
      return NORMS.pm25;
    case 'pm10':
      return NORMS.pm10;
    case 'pressure':
      return null;
  }
}

function isBad(sensor: ClimateSensor, key: MetricKey): boolean {
  const norm = normFor(sensor, key);
  return norm !== null && outOfNorm(sensor[key], norm);
}

/** Датчик на связи измеряет хоть что-то; если пусто всё — он молчит. */
function isSilent(sensor: ClimateSensor): boolean {
  return ALL_METRICS.every((metric) => sensor[metric.key] === null);
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** «сухо», «сухо и душно», «сухо, душно и жарко». */
function joinWords(words: string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} и ${words[words.length - 1]}`;
}

interface ClimateIssue {
  /** Слово для вердикта по одной комнате: «сухо», «плохой воздух». */
  word: string;
  /** Слово для вердикта по всем комнатам: «пыль на балконе». */
  short: string;
  /** Причина с числом, без точки и с маленькой буквы. */
  reason: string;
  /** Что сделать. */
  advice: string;
}

/** Что не так в одной комнате. Смотрит не только на оценку сервера, но и на влажность и температуру. */
function sensorIssues(sensor: ClimateSensor): ClimateIssue[] {
  const issues: ClimateIssue[] = [];
  const outdoors = sensor.id === 'balcony';
  const comfortT = `${NORMS.roomTemperature.lo}–${NORMS.roomTemperature.hi}`;
  const comfortH = `${NORMS.humidity.lo}–${NORMS.humidity.hi}`;

  if (sensor.temperature !== null && isBad(sensor, 'temperature')) {
    const hot = sensor.temperature > NORMS.roomTemperature.hi;
    issues.push({
      word: hot ? 'жарко' : 'прохладно',
      short: hot ? 'жарко' : 'прохладно',
      reason: `температура ${withUnit(sensor.temperature, '°C', 1)} при комфортных ${comfortT}`,
      advice: hot ? 'Проветрите или убавьте отопление.' : 'Прибавьте отопление.',
    });
  }

  if (sensor.humidity !== null && isBad(sensor, 'humidity')) {
    const dry = sensor.humidity < NORMS.humidity.lo;
    issues.push({
      word: dry ? 'сухо' : 'влажно',
      short: dry ? 'сухо' : 'влажно',
      reason: `влажность ${withUnit(sensor.humidity, '%')} при комфортных ${comfortH}`,
      advice: dry ? 'Включите увлажнитель.' : 'Проветрите или включите осушитель.',
    });
  }

  const stuffy = sensor.co2 !== null && isBad(sensor, 'co2');
  if (stuffy && sensor.co2 !== null) {
    issues.push({
      word: 'душно',
      short: 'душно',
      reason: `CO₂ ${withUnit(sensor.co2, 'ppm')} при норме до ${NORMS.co2.hi}`,
      advice: 'Проветрите.',
    });
  }

  const dustAdvice = outdoors ? 'Проветривайте недолго.' : 'Включите очиститель воздуха.';
  let dusty = false;
  if (sensor.pm25 !== null && isBad(sensor, 'pm25')) {
    dusty = true;
    issues.push({
      word: 'плохой воздух',
      short: 'пыль',
      reason: `мелкой пыли PM2.5 ${withUnit(sensor.pm25, 'мкг/м³')} при норме до ${NORMS.pm25.hi}`,
      advice: dustAdvice,
    });
  } else if (sensor.pm10 !== null && isBad(sensor, 'pm10')) {
    dusty = true;
    issues.push({
      word: 'плохой воздух',
      short: 'пыль',
      reason: `пыли PM10 ${withUnit(sensor.pm10, 'мкг/м³', 1)} при норме до ${NORMS.pm10.hi}`,
      advice: dustAdvice,
    });
  }

  // Сервер может считать воздух плохим по своим признакам — тогда верим ему на слово.
  if (sensor.airQuality === 'poor' && !stuffy && !dusty) {
    issues.push({
      word: 'плохой воздух',
      short: 'плохой воздух',
      reason: sensor.airQualityLabel
        ? `датчик оценивает воздух как «${sensor.airQualityLabel.toLowerCase()}»`
        : 'датчик сообщает о плохом воздухе',
      advice: 'Проветрите.',
    });
  }

  return issues;
}

interface ClimateVerdict {
  /** Главная фраза экрана: «Сухо», «Сухо в квартире, пыль на балконе». */
  title: string;
  /** Одно-два предложения: причина с числами и совет. */
  text: string;
  bad: boolean;
}

/**
 * Вердикт словами. Для одного датчика — «Сухо и душно», для нескольких — с названиями комнат.
 * Норма называется спокойно: «Всё в порядке».
 */
function climateVerdict(all: ClimateSensor[]): ClimateVerdict {
  // Замолчавший датчик ничего не измеряет — это не «всё в порядке».
  const sensors = all.filter((sensor) => !isSilent(sensor));
  if (sensors.length === 0) {
    return {title: 'Показаний нет', text: all.length === 1 ? 'Датчик молчит.' : 'Датчики молчат.', bad: false};
  }
  const single = all.length === 1;
  const rooms = sensors
    .map((sensor) => ({sensor, issues: sensorIssues(sensor)}))
    .filter((room) => room.issues.length > 0);

  if (rooms.length === 0) {
    return {
      title: 'Всё в порядке',
      text: single
        ? 'Всё, что измеряет этот датчик, в норме.'
        : sensors.length < all.length
          ? `Показатели в норме. ${capitalize(joinWords(all.filter(isSilent).map((sensor) => WHERE[sensor.id])))} показаний нет.`
          : 'Во всех комнатах показатели в норме.',
      bad: false,
    };
  }

  const advice = [...new Set(rooms.flatMap((room) => room.issues.map((issue) => issue.advice)))].join(' ');

  if (single) {
    const issues = rooms[0].issues;
    return {
      title: capitalize(joinWords([...new Set(issues.map((issue) => issue.word))])),
      text: `${issues.map((issue) => `${capitalize(issue.reason)}.`).join(' ')} ${advice}`,
      bad: true,
    };
  }

  // Комнаты с одинаковой бедой называются вместе: «сухо в квартире и в спальне».
  const groups = new Map<string, {shorts: string[]; where: string[]}>();
  for (const room of rooms) {
    const shorts = [...new Set(room.issues.map((issue) => issue.short))];
    const key = shorts.join('|');
    const group = groups.get(key) ?? {shorts, where: []};
    group.where.push(WHERE[room.sensor.id]);
    groups.set(key, group);
  }

  return {
    title: capitalize(
      [...groups.values()].map((group) => `${joinWords(group.shorts)} ${joinWords(group.where)}`).join(', ')
    ),
    // По комнатам: что не так и что сделать — рядом. Общий хвост из советов для разных комнат противоречил сам себе.
    text: rooms
      .map(
        (room) =>
          `${capitalize(WHERE[room.sensor.id])}: ${room.issues.map((issue) => issue.reason).join(', ')}. ${[
            ...new Set(room.issues.map((issue) => issue.advice)),
          ].join(' ')}`
      )
      .join('\n'),
    bad: true,
  };
}

/** «Давление и пыль этот датчик не измеряет.» Пусто, если измеряет всё. */
function missingSentence(sensor: ClimateSensor): string | null {
  if (isSilent(sensor)) return null;
  const missing = ALL_METRICS.filter((metric) => sensor[metric.key] === null);
  if (missing.length === 0) return null;
  const noDust = sensor.pm25 === null && sensor.pm10 === null;
  const names: string[] = [];
  for (const metric of missing) {
    if (noDust && (metric.key === 'pm25' || metric.key === 'pm10')) {
      if (!names.includes('пыль')) names.push('пыль');
    } else {
      names.push(metric.inline);
    }
  }
  return `${capitalize(joinWords(names))} этот датчик не измеряет.`;
}

function airQualityTone(level: AirQualityLevel) {
  switch (level) {
    case 'good':
      return {
        text: 'text-mute',
        summary: 'Воздух чистый, проветривание не требуется',
      };
    case 'moderate':
      return {
        text: 'text-warn ',
        summary: 'Умеренное качество — рекомендуется проветрить',
      };
    case 'poor':
      return {
        text: 'text-danger ',
        summary: 'Повышенная концентрация — нужно проветривание',
      };
  }
}

const ClimateWidget: React.FC = () => {
  const {data, loading, error, isStale, updatedAt, refetch} = useApiQuery(
    'climate_sensors',
    api.climate.getSensors
  );

  if (loading) return <WidgetSkeleton />;
  if (error || !data) {
    return (
      <ErrorState
        compact
        message={error ?? 'Нет данных с датчиков климата'}
        onRetry={() => void refetch()}
      />
    );
  }
  if (data.length === 0) {
    return (
      <EmptyState
        title="Датчики не найдены"
        description="Подключите датчики климата для отображения показателей."
      />
    );
  }

  const primary = data[0];
  const ratedSensors = data.filter((s) => s.airQuality !== null);
  const worstQuality: AirQualityLevel | null = ratedSensors.some(
    (s) => s.airQuality === 'poor'
  )
    ? 'poor'
    : ratedSensors.some((s) => s.airQuality === 'moderate')
      ? 'moderate'
      : ratedSensors.length > 0
        ? 'good'
        : null;

  const worstLabel =
    worstQuality === 'poor'
      ? 'Нужен воздух'
      : worstQuality === 'moderate'
        ? 'Внимание'
        : worstQuality === 'good'
          ? 'Норма'
          : null;
  const worstTone = worstQuality ? airQualityTone(worstQuality) : null;

  return (
    <div className="surface-card flex h-full flex-col justify-between gap-4">
      <div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex items-center text-ink">
              <Thermometer className="h-[18px] w-[18px]" />
            </div>
            <span className="text-base font-bold text-ink">
              Климат
            </span>
          </div>
          {worstTone && worstLabel && (
            <span className={`text-xs font-medium ${worstTone.text}`}>{worstLabel}</span>
          )}
        </div>

        <div className="mt-4 flex items-baseline justify-between gap-2">
          <div>
            <p className="text-xs text-mute">{primary.name}</p>
            <p className="mt-0.5 text-[28px] font-bold leading-none tracking-tight text-ink tabular-nums">
              {primary.temperature !== null ? (
                <>
                  {num(primary.temperature, 1)}
                  <span className="ml-0.5 text-base font-medium text-faint">{'\u00a0'}°C</span>
                </>
              ) : (
                <span className="text-faint">—</span>
              )}
            </p>
          </div>

          <div className="text-right tabular-nums">
            <p className="text-xs text-mute">CO₂</p>
            <p className="mt-0.5 text-lg font-bold text-ink">
              {primary.co2 !== null ? (
                <>
                  {num(primary.co2)}
                  <span className="text-xs font-normal text-faint">{'\u00a0'}ppm</span>
                </>
              ) : (
                <span className="text-faint">—</span>
              )}
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-1.5 border-t border-rule pt-3 text-xs tabular-nums">
        {data.map((sensor) => {
          const sTone = sensor.airQuality ? airQualityTone(sensor.airQuality) : null;
          const thirdMetric =
            sensor.co2 !== null
              ? withUnit(sensor.co2, 'ppm')
              : sensor.pm25 !== null
                ? `PM2.5 ${num(sensor.pm25)}`
                : null;

          return (
            <div key={sensor.id} className="flex items-center justify-between gap-2">
              <span className="text-mute">{sensor.name}</span>
              <span className="flex items-center gap-2 text-mute">
                <span className="font-medium text-ink">
                  {sensor.temperature !== null ? degrees(sensor.temperature, 1) : '—'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{sensor.humidity !== null ? withUnit(sensor.humidity, '%') : '—'}</span>
                {thirdMetric && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className={sTone ? sTone.text : ''}>{thirdMetric}</span>
                  </>
                )}
              </span>
            </div>
          );
        })}
        {isStale && updatedAt && (
          <p className="pt-1 text-[11px] text-warn">
            Данные из кэша ({formatTimeShort(updatedAt)})
          </p>
        )}
      </div>
    </div>
  );
};

/** Вердикт словами — он на экране вместо главной цифры. */
const VerdictBlock: React.FC<{verdict: ClimateVerdict}> = ({verdict}) => {
  // Длинная фраза по нескольким комнатам набирается мельче, иначе на телефоне выходит четыре строки.
  const size = verdict.title.length > 16 ? 'text-[1.75rem] leading-[1.1] tracking-tight' : 'figure';
  return (
    <div>
      <p className={`${size} break-words ${verdict.bad ? 'font-bold text-ink' : 'font-normal text-mute'}`}>
        {verdict.title}
      </p>
      <p className="mt-3 max-w-xl text-base whitespace-pre-line text-ink">{verdict.text}</p>
    </div>
  );
};

/** Число жирно, единица обычным начертанием: «25,1 °C». */
const Value: React.FC<{value: number; unit: string; digits: number; bad?: boolean}> = ({value, unit, digits, bad}) => (
  <span className="whitespace-nowrap tabular-nums text-ink">
    <span className={`font-bold ${bad ? 'text-danger' : ''}`}>{num(value, digits).replace(/^-/, '−')}</span>
    <span className="text-mute">{`\u00a0${unit}`}</span>
  </span>
);

interface TemperatureSeries {
  id: ClimateSensor['id'];
  name: string;
  values: Array<number | null>;
  times: string[];
  /** Температура сейчас — она подписана у правого конца линии. */
  current: number | null;
  bad: boolean;
}

// Вторая и третья линии серые, третья ещё и пунктиром: различать их помогают подписи у концов.
const LINE_STYLES: {stroke: string; width: number; dash?: string}[] = [
  {stroke: 'var(--ink)', width: 2},
  {stroke: 'var(--faint)', width: 1.5},
  {stroke: 'var(--faint)', width: 1.5, dash: '4 3'},
];

/**
 * Температура во всех комнатах на одной шкале. Легенды нет: каждая линия подписана
 * прямо у правого конца, серая полоса — комфортный диапазон.
 */
const TemperatureChart: React.FC<{series: TemperatureSeries[]; period: ClimateHistoryPeriod}> = ({series, period}) => {
  const W = 360;
  const H = 196;
  const left = 28;
  const right = 232;
  const top = 16;
  const bottom = 164;
  const comfort = NORMS.roomTemperature;

  const all = series.flatMap((line) => line.values.filter((value): value is number => value !== null));
  const dataMin = Math.min(...all, comfort.lo);
  const dataMax = Math.max(...all, comfort.hi);
  // Шаг шкалы подбирается так, чтобы делений было не больше пяти.
  const step = [1, 2, 5, 10, 20].find((candidate) => (dataMax - dataMin) / candidate <= 4) ?? 20;
  const low = Math.floor((dataMin - 0.5) / step) * step;
  const high = Math.ceil((dataMax + 0.5) / step) * step;
  const ticks: number[] = [];
  for (let tick = low; tick <= high; tick += step) ticks.push(tick);

  const y = (value: number) => bottom - ((value - low) / (high - low)) * (bottom - top);
  const x = (index: number, count: number) => left + (index * (right - left)) / Math.max(1, count - 1);

  const lines = series.map((line, order) => {
    const points = line.values
      .map((value, index) => ({value, index}))
      .filter((point): point is {value: number; index: number} => point.value !== null);
    const last = points[points.length - 1];
    return {
      ...line,
      style: LINE_STYLES[Math.min(order, LINE_STYLES.length - 1)],
      path: points.map((point) => `${x(point.index, line.values.length).toFixed(1)},${y(point.value).toFixed(1)}`).join(' '),
      endX: x(last.index, line.values.length),
      endY: y(last.value),
      shown: line.current ?? last.value,
    };
  });

  // Подписи не должны наезжать друг на друга: раздвигаем их по вертикали.
  const gap = 15;
  const labels = [...lines].sort((a, b) => a.endY - b.endY).map((line) => ({line, y: line.endY}));
  for (let i = 1; i < labels.length; i++) {
    labels[i].y = Math.max(labels[i].y, labels[i - 1].y + gap);
  }
  if (labels.length > 0 && labels[labels.length - 1].y > bottom) {
    labels[labels.length - 1].y = bottom;
    for (let i = labels.length - 2; i >= 0; i--) {
      labels[i].y = Math.min(labels[i].y, labels[i + 1].y - gap);
    }
  }

  const longest = series.reduce((a, b) => (b.times.length > a.times.length ? b : a), series[0]);
  const timeMarks =
    longest.times.length >= 3
      ? [
          {text: longest.times[0], at: left, anchor: 'start' as const},
          {text: longest.times[Math.floor((longest.times.length - 1) / 2)], at: (left + right) / 2, anchor: 'middle' as const},
          {text: longest.times[longest.times.length - 1], at: right, anchor: 'end' as const},
        ]
      : [];

  const summary = lines.map((line) => `${line.name} ${degrees(line.shown, 1)}`).join(', ');

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="block h-auto w-full max-w-2xl"
      role="img"
      aria-label={`Температура ${periodWords(period)} по комнатам. Сейчас: ${summary}. Комфортный диапазон ${comfort.lo}–${comfort.hi}°.`}
    >
      <rect
        x={left}
        y={y(comfort.hi)}
        width={right - left}
        height={y(comfort.lo) - y(comfort.hi)}
        style={{fill: 'var(--wash-2)'}}
      />
      <text x={left + 3} y={y(comfort.hi) - 4} fontSize={10} style={{fill: 'var(--mute)'}}>
        комфорт {comfort.lo}–{comfort.hi}
      </text>

      {ticks.map((tick) => (
        <g key={tick}>
          <line x1={left} x2={right} y1={y(tick)} y2={y(tick)} strokeWidth={1} style={{stroke: 'var(--rule)'}} />
          <text x={left - 5} y={y(tick) + 3.5} fontSize={11} textAnchor="end" style={{fill: 'var(--mute)'}}>
            {degrees(tick).replace('°', '')}
          </text>
        </g>
      ))}

      {timeMarks.map((mark) => (
        <text key={mark.anchor} x={mark.at} y={H - 12} fontSize={11} textAnchor={mark.anchor} style={{fill: 'var(--mute)'}}>
          {mark.text}
        </text>
      ))}

      {lines.map((line) => (
        <polyline
          key={line.id}
          points={line.path}
          fill="none"
          strokeWidth={line.style.width}
          strokeDasharray={line.style.dash}
          strokeLinejoin="round"
          style={{stroke: line.style.stroke}}
        />
      ))}

      {labels.map(({line, y: labelY}) => (
        <g key={line.id}>
          {Math.abs(labelY - line.endY) > 3 && (
            <line
              x1={line.endX + 5}
              y1={line.endY}
              x2={right + 7}
              y2={labelY}
              strokeWidth={1}
              style={{stroke: 'var(--rule)'}}
            />
          )}
          <circle
            cx={line.endX}
            cy={line.endY}
            r={3}
            style={{fill: line.bad ? 'var(--danger)' : line.style.stroke}}
          />
          <text x={right + 10} y={labelY + 4} fontSize={12} style={{fill: 'var(--ink)'}}>
            <tspan fontWeight={700} style={{fill: line.bad ? 'var(--danger)' : 'var(--ink)'}}>
              {degrees(line.shown, 1)}
            </tspan>
            <tspan dx={4}>{line.name}</tspan>
          </text>
        </g>
      ))}
    </svg>
  );
};

/** Пока датчика нет в списке, его историю не запрашиваем: хук вызывается всегда, а запрос — нет. */
function useSensorHistory(id: ClimateSensor['id'], present: boolean, period: ClimateHistoryPeriod) {
  return useApiQuery<ClimateHistoryPoint[]>(
    present ? historyKey(id, period) : `climate_history_absent_${id}`,
    () => (present ? api.climate.getHistory(id, period) : Promise.resolve([])),
    {autoRefresh: false}
  );
}

/**
 * Раскладка «Графики»: вкладок нет, все комнаты видны сразу, у каждого числа свой график.
 * Комнаты, которые чего-то не измеряют, в соответствующем блоке просто отсутствуют.
 */
const ClimateCharts: React.FC<{sensors: ClimateSensor[]}> = ({sensors}) => {
  const has = (id: ClimateSensor['id']) => sensors.some((sensor) => sensor.id === id);
  const [period, setPeriod] = useState<ClimateHistoryPeriod>('day');
  const apartment = useSensorHistory('apartment', has('apartment'), period);
  const bedroom = useSensorHistory('bedroom', has('bedroom'), period);
  const balcony = useSensorHistory('balcony', has('balcony'), period);
  const queries = {apartment, bedroom, balcony};

  const histories = SENSOR_IDS.filter(has).map((id) => queries[id]);
  const loading = histories.some((query) => query.loading);
  const failed = histories.length > 0 && histories.every((query) => query.error !== null);
  const historyOf = (sensor: ClimateSensor, key: MetricKey) =>
    (queries[sensor.id].data ?? []).map((point) => point[key]);

  const temperatureSeries: TemperatureSeries[] = sensors
    .map((sensor) => ({
      id: sensor.id,
      name: sensor.name,
      values: historyOf(sensor, 'temperature'),
      times: (queries[sensor.id].data ?? []).map((point) => point.time),
      current: sensor.temperature,
      bad: isBad(sensor, 'temperature'),
    }))
    .filter((line) => line.values.filter((value) => value !== null).length >= 2);

  const humid = sensors.filter((sensor) => sensor.humidity !== null);

  // Всё, кроме температуры и влажности: строка на каждую пару «показатель — комната».
  const rows = ALL_METRICS.filter((metric) => metric.key !== 'temperature' && metric.key !== 'humidity').flatMap(
    (metric) =>
      sensors
        .filter((sensor) => sensor[metric.key] !== null)
        .map((sensor) => ({metric, sensor, value: sensor[metric.key] as number}))
  );

  return (
    <div className="space-y-10">
      <VerdictBlock verdict={climateVerdict(sensors)} />

      <div className="surface-card">
        <h2 className="section-title text-ink">Температура {periodWords(period)}, °C</h2>
        {/* Один выбор на весь экран: все графики ниже показывают тот же период. */}
        <PeriodSwitch value={period} onChange={setPeriod} />
        <div className="mt-4">
          {loading ? (
            <SkeletonBlock className="h-48 w-full" />
          ) : failed ? (
            <p className="text-sm text-mute">
              Не удалось загрузить историю.{' '}
              <button
                type="button"
                className="link-action"
                onClick={() => histories.forEach((query) => void query.refetch())}
              >
                Повторить
              </button>
            </p>
          ) : temperatureSeries.length === 0 ? (
            <p className="text-sm text-mute">Замеры только начались. График появится через несколько минут.</p>
          ) : (
            <TemperatureChart series={temperatureSeries} period={period} />
          )}
        </div>
      </div>

      {humid.length > 0 && (
        <div className="surface-card">
          <h2 className="section-title text-ink">Влажность {periodWords(period)}, %</h2>
          <div className="mt-4 grid max-w-2xl grid-cols-3 gap-x-5">
            {humid.map((sensor) => {
              const norm = normFor(sensor, 'humidity');
              const bad = isBad(sensor, 'humidity');
              return (
                <div key={sensor.id} className="min-w-0">
                  <p className="truncate text-xs text-mute">{sensor.name}</p>
                  {loading ? (
                    <SkeletonBlock className="mt-1 h-12 w-full" />
                  ) : (
                    <Sparkline
                      className="mt-1"
                      values={historyOf(sensor, 'humidity')}
                      norm={norm ?? undefined}
                      min={0}
                      max={100}
                      height={56}
                      label={`Влажность ${periodWords(period)}, ${sensor.name}: сейчас ${withUnit(sensor.humidity as number, '%')}${
                        norm ? `, комфортно ${norm.lo}–${norm.hi}` : ''
                      }`}
                    />
                  )}
                  <p className="mt-1 text-base">
                    <Value value={sensor.humidity as number} unit="%" digits={0} bad={bad} />
                  </p>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-xs text-mute">
            Шкала у всех от 0 до 100. Серая полоса — комфортные {NORMS.humidity.lo}–{NORMS.humidity.hi}
            {'\u00a0'}%.
          </p>
        </div>
      )}

      {rows.length > 0 && (
        <div className="surface-card">
          <h2 className="section-title text-ink">Воздух и давление {periodWords(period)}</h2>
          <div className="mt-2 max-w-2xl divide-y divide-rule">
            {rows.map(({metric, sensor, value}) => {
              const norm = normFor(sensor, metric.key);
              return (
                <div
                  key={`${metric.key}-${sensor.id}`}
                  className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_auto] items-center gap-x-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm text-mute">{metric.label}</p>
                    <p className="truncate text-xs text-faint">{sensor.name}</p>
                  </div>
                  {loading ? (
                    <SkeletonBlock className="h-7 w-full" />
                  ) : (
                    <Sparkline
                      values={historyOf(sensor, metric.key)}
                      norm={norm ?? undefined}
                      width={140}
                      height={30}
                      label={`${metric.label} ${periodWords(period)}, ${sensor.name}: сейчас ${withUnit(value, metric.unit, metric.digits)}${
                        norm && norm.hi !== null ? `, норма до ${norm.hi}` : ''
                      }`}
                    />
                  )}
                  <p className="text-right text-sm">
                    <Value value={value} unit={metric.unit} digits={metric.digits} bad={isBad(sensor, metric.key)} />
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

/** График одного показателя одной комнаты. С нормой — серая полоса на том отрезке шкалы, который виден. */
const HistoryChart: React.FC<{sensor: ClimateSensor; metric: Metric; period: ClimateHistoryPeriod; norm?: Norm | null}> = ({sensor, metric, period, norm}) => {
  const {resolvedTheme} = useApp();
  const historyQuery = useApiQuery(historyKey(sensor.id, period), () => api.climate.getHistory(sensor.id, period), {autoRefresh: false});
  const isDark = resolvedTheme === 'dark';
  const chart = chartColors(isDark);
  const gridColor = chart.grid;
  const axisColor = chart.axis;
  const history = historyQuery.data ?? [];
  // За неделю на оси — дни: отметка стоит на полуночи и подписана днём недели.
  // Смотрим на сами данные, а не на выбор: пока неделя грузится, на экране ещё сутки.
  const weekTicks = history.filter((point) => point.time.endsWith(' 00:00')).map((point) => point.time);
  const weekAxis = weekTicks.length > 0;
  const hasSelectedSeries = history.some((point) => point[metric.key] !== null);
  const values = history.map((point) => point[metric.key]).filter((value): value is number => value !== null);
  const min = Math.min(...values);
  const max = Math.max(...values);
  // Полоса нужна, только если линия из нормы выходила; тогда шкала тянется до ближней границы, чтобы её было видно.
  const below = norm?.lo != null && min < norm.lo;
  const above = norm?.hi != null && max > norm.hi;
  const band = below || above;
  const reach = (max - min || 1) * 0.3;
  const domain: [number | 'auto', number | 'auto'] = [
    above && min > (norm?.hi as number) - reach ? Math.floor((norm?.hi as number) - reach) : 'auto',
    below && max < (norm?.lo as number) + reach ? Math.ceil((norm?.lo as number) + reach) : 'auto',
  ];
  const normWords = norm ? [norm.lo !== null ? `от ${norm.lo}` : '', norm.hi !== null ? `до ${norm.hi}` : ''].filter(Boolean).join(' ') : '';
  const now = sensor[metric.key];
  const scaleLabel = (value: number) => num(value, Number.isInteger(value) ? 0 : 1).replace(/^-/, '−');
  return (
    <>
    <div className={`mt-4 w-full ${historyQuery.loading || historyQuery.error || hasSelectedSeries ? 'h-56' : ''}`}>
      {historyQuery.loading ? (
        <SkeletonBlock className="h-full w-full" />
      ) : historyQuery.error ? (
        <div className="flex h-full flex-col items-center justify-center gap-2">
          <p className="text-xs text-mute">
            {historyQuery.error}
          </p>
          <button
            type="button"
            onClick={() => void historyQuery.refetch()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-ui bg-wash px-3.5 text-xs font-medium text-ink"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Повторить
          </button>
        </div>
      ) : !hasSelectedSeries ? (
        <p className="text-sm text-mute">{period === 'week' ? 'За неделю' : 'За сутки'} замеров этого показателя нет.</p>
      ) : (
        <div
          className="h-full w-full"
          role="img"
          aria-label={`${metric.label} ${periodWords(period)}, ${sensor.name}.${now !== null ? ` Сейчас ${withUnit(now, metric.unit, metric.digits)}.` : ''}`}
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={history}
              margin={{top: 8, right: 1, left: 0, bottom: 0}}
            >
              {band && (
                    <ReferenceArea y1={norm?.lo ?? 0} y2={norm?.hi ?? 1e6} fill={isDark ? '#ffffff' : '#000000'} fillOpacity={0.09} stroke="none" ifOverflow="hidden" />
                  )}
                  <CartesianGrid stroke={gridColor} vertical={false} />
              <XAxis
                dataKey="time"
                tick={{fill: axisColor, fontSize: 12}}
                axisLine={false}
                tickLine={false}
                {...(weekAxis
                  ? {ticks: weekTicks, interval: 0, tickFormatter: (value: string) => value.split(' ')[0]}
                  : {interval: 4})}
              />
              <YAxis
                width={axisWidth([scaleLabel(Math.floor(min) - 0.5), scaleLabel(Math.ceil(max) + 0.5)].map((label) => (max - min >= 20 ? label.replace(/,\d$/, '') : label)))}
                interval={0}
                tick={<AxisTick fill={axisColor} format={scaleLabel} />}
                axisLine={false}
                tickLine={false}
                domain={domain}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'var(--paper)',
                  border: '1px solid var(--ink)',
                  borderRadius: 0,
                  fontSize: 13,
                  color: 'var(--ink)',
                }}
                formatter={(value: unknown) => [
                  typeof value === 'number'
                    ? withUnit(value, metric.unit, metric.digits)
                    : '—',
                  metric.label,
                ]}
              />
              <Area
                type="monotone"
                dataKey={metric.key}
                stroke={chart.ink}
                strokeWidth={2.2}
                fill="none"
                connectNulls
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
    {norm && hasSelectedSeries && !historyQuery.loading && (
      <p className="mt-1 text-sm text-mute">{band ? `Серая полоса — норма, ${normWords}\u00a0${metric.unit}.` : `Всё это время в норме, ${normWords}\u00a0${metric.unit}.`}</p>
    )}
    </>
  );
};

/** Раскладка «Таблицы»: одна комната за раз, вердикт, таблица и график. */
const ClimateTables: React.FC<{sensors: ClimateSensor[]}> = ({sensors}) => {
  const [selectedId, setSelectedId] = useState<ClimateSensor['id']>('apartment');
  const [selectedMetric, setSelectedMetric] = useState<MetricKey>('temperature');

  const [period, setPeriod] = useState<ClimateHistoryPeriod>('day');

  const activeSensor = useMemo(
    () => sensors.find((s) => s.id === selectedId) ?? sensors[0],
    [sensors, selectedId]
  );

  const availableMetrics = useMemo(
    () => ALL_METRICS.filter((m) => activeSensor[m.key] !== null),
    [activeSensor]
  );

  useEffect(() => {
    if (
      availableMetrics.length > 0 &&
      !availableMetrics.some((m) => m.key === selectedMetric)
    ) {
      setSelectedMetric(availableMetrics[0].key);
    }
  }, [availableMetrics, selectedMetric]);

  const activeMetricMeta =
    availableMetrics.find((m) => m.key === selectedMetric) ?? availableMetrics[0] ?? null;
  const otherMetrics = availableMetrics.filter((m) => m.key !== activeMetricMeta?.key);

  const missing = missingSentence(activeSensor);

  return (
    <div className="space-y-10">
      {/* Переключатель датчиков */}
      <Segmented wide label="Датчик" options={sensors.map((sensor) => ({value: sensor.id, label: sensor.name}))} value={activeSensor.id} onChange={setSelectedId} />

      {/* Вердикт словами и таблица того, что датчик действительно измеряет */}
      <div>
        <VerdictBlock verdict={climateVerdict([activeSensor])} />

        <dl className="mt-6 max-w-xl divide-y divide-rule border-t border-rule text-base">
          {availableMetrics.map((metric) => (
            <div key={metric.key} className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="text-mute">{metric.label}</dt>
              <dd className="text-right">
                <Value
                  value={activeSensor[metric.key] as number}
                  unit={metric.unit}
                  digits={metric.digits}
                  bad={isBad(activeSensor, metric.key)}
                />
              </dd>
            </div>
          ))}
        </dl>
        {missing && <p className="mt-3 text-sm text-mute">{missing}</p>}
      </div>

      {/* График за период: заголовок говорит, что показано, остальные показатели — ссылками под ним */}
      {activeMetricMeta && (
        <div className="surface-card">
          <h2 className="section-title text-ink">
            {activeMetricMeta.label} {periodWords(period)}, {activeMetricMeta.unit}
          </h2>
          <PeriodSwitch value={period} onChange={setPeriod} />
          {otherMetrics.length > 0 && (
            <p className="mt-1 text-sm text-mute">
              Показать:{' '}
              {otherMetrics.map((m, index) => (
                <React.Fragment key={m.key}>
                  {index > 0 && ', '}
                  <button
                    type="button"
                    onClick={() => setSelectedMetric(m.key)}
                    className="link-action py-2 text-sm"
                  >
                    {m.inline}
                  </button>
                </React.Fragment>
              ))}
            </p>
          )}

          <HistoryChart sensor={activeSensor} metric={activeMetricMeta} period={period} />
        </div>
      )}

      {/* Сравнение всех датчиков */}
      <div className="surface-card">
        <h2 className="section-title text-ink">
          Все датчики
        </h2>
        <div className="mt-3 divide-y divide-rule">
          {sensors.map((sensor) => {
            const selected = sensor.id === activeSensor.id;
            const verdict = climateVerdict([sensor]);
            const secondaryParts: string[] = [];
            if (sensor.humidity !== null) secondaryParts.push(withUnit(sensor.humidity, '%'));
            if (sensor.pressure !== null) secondaryParts.push(withUnit(sensor.pressure, 'мм рт. ст.'));
            if (sensor.co2 !== null) secondaryParts.push(withUnit(sensor.co2, 'ppm'));
            if (sensor.pm25 !== null) secondaryParts.push(`PM2.5 ${num(sensor.pm25)}`);

            return (
              <button
                key={sensor.id}
                type="button"
                onClick={() => setSelectedId(sensor.id)}
                aria-pressed={selected}
                className="flex min-h-[58px] w-full items-center justify-between gap-3 py-3 text-left transition-opacity hover:opacity-90"
              >
                <div className="min-w-0">
                  <p className={`text-sm text-ink ${selected ? 'font-bold' : ''}`}>
                    {sensor.name}
                  </p>
                  {/* Норма не пишется: под названием стоит только то, что не в порядке. */}
                  {verdict.bad && (
                    <p className="mt-0.5 text-xs text-danger">{verdict.title}</p>
                  )}
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <p className="text-base text-ink">
                    {sensor.temperature !== null ? (
                      <Value
                        value={sensor.temperature}
                        unit="°C"
                        digits={1}
                        bad={isBad(sensor, 'temperature')}
                      />
                    ) : (
                      '—'
                    )}
                  </p>
                  {secondaryParts.length > 0 && (
                    <p className="text-xs text-mute">{secondaryParts.join(' · ')}</p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/** Показание одной комнаты, чей график раскрыт. */
interface OpenChart {
  sensor: ClimateSensor['id'];
  metric: MetricKey;
}

/**
 * Комната абзацем: «В квартире 17,0°, а комфортно от 20. Влажность 27 % при норме от 30.»
 * Каждое число — кнопка: по нажатию под абзацем открывается его график.
 */
const RoomText: React.FC<{sensor: ClimateSensor; open: OpenChart | null; onOpen: (next: OpenChart | null) => void}> = ({sensor, open, onOpen}) => {
  const {navigateTo} = useApp();
  const [period, setPeriod] = useState<ClimateHistoryPeriod>('day');
  const where = capitalize(WHERE[sensor.id]);

  if (isSilent(sensor)) {
    return (
      <p className="max-w-xl text-base text-ink">
        <b>{where}</b> датчик молчит. Что с ним, видно на экране{' '}
        <button type="button" className="link" onClick={() => navigateTo('boards')}>
          «Датчики»
        </button>
        .
      </p>
    );
  }

  const known = ALL_METRICS.filter((metric) => sensor[metric.key] !== null);
  const shown = open?.sensor === sensor.id ? known.find((metric) => metric.key === open.metric) : undefined;
  const others = known.filter((metric) => metric.key !== 'temperature');
  const bad = others.filter((metric) => isBad(sensor, metric.key));
  const good = others.filter((metric) => !isBad(sensor, metric.key) && normFor(sensor, metric.key) !== null);
  // У давления нормы нет, у балкона — ещё и у влажности: называем их, но не судим.
  const plain = others.filter((metric) => normFor(sensor, metric.key) === null);
  const issues = sensorIssues(sensor);
  const advice = [...new Set(issues.map((issue) => issue.advice))].join(' ');
  // Сервер может забраковать воздух сам, без вышедшего за норму числа: тогда причина — его словами.
  const byServer = issues.length > 0 && !known.some((metric) => isBad(sensor, metric.key));

  const value = (metric: Metric) => {
    const number = sensor[metric.key] as number;
    const active = shown?.key === metric.key;
    return (
      <button
        type="button"
        aria-expanded={active}
        aria-label={`${metric.label} ${WHERE[sensor.id]}: ${withUnit(number, metric.unit, metric.digits)}, график`}
        onClick={() => onOpen(active ? null : {sensor: sensor.id, metric: metric.key})}
        className={`link-action -my-2 whitespace-nowrap py-2 tabular-nums ${isBad(sensor, metric.key) ? 'font-bold !text-danger' : active ? 'font-bold' : ''}`}
      >
        {metric.key === 'temperature' ? degrees(number, 1) : withUnit(number, metric.unit.replace(' рт. ст.', ''), metric.digits)}
      </button>
    );
  };
  const limit = (metric: Metric) => {
    const norm = normFor(sensor, metric.key) as Norm;
    return norm.lo !== null && (sensor[metric.key] as number) < norm.lo ? `от\u00a0${norm.lo}` : `до\u00a0${norm.hi}`;
  };
  const list = (metrics: Metric[], start: boolean) =>
    metrics.map((metric, index) => (
      <React.Fragment key={metric.key}>
        {index > 0 && (index === metrics.length - 1 ? ' и ' : ', ')}
        {start && index === 0 ? metric.label : inSentence(metric)} {value(metric)}
      </React.Fragment>
    ));
  const temperature = ALL_METRICS[0];
  const cold = sensor.temperature !== null;

  return (
    <div>
      <p className="max-w-xl text-base text-ink">
        <b>{where}</b>{' '}
        {cold ? value(temperature) : 'температуры нет'}
        {cold && normFor(sensor, 'temperature') && (isBad(sensor, 'temperature') ? `, а комфортно ${limit(temperature)}` : ', комфортно')}
        {'. '}
        {bad.map((metric) => (
          <React.Fragment key={metric.key}>
            {metric.label} {value(metric)} при норме {limit(metric)}.{' '}
          </React.Fragment>
        ))}
        {byServer && `${issues.map((issue) => `${capitalize(issue.reason)}.`).join(' ')} `}
        {good.length > 0 && <>В норме {list(good, false)}. </>}
        {plain.length > 0 && <>{list(plain, true)}. </>}
        {advice}
      </p>
      {shown && (
        <div className="mt-4">
          <h3 className="text-base font-bold text-ink">
            {shown.label} {WHERE[sensor.id]} {periodWords(period)}, {shown.unit}
          </h3>
          <HistoryChart sensor={sensor} metric={shown} period={period} norm={normFor(sensor, shown.key)} />
          <p className="text-sm">
            <button type="button" className="link-action min-h-[44px]" onClick={() => setPeriod(period === 'day' ? 'week' : 'day')}>
              {period === 'day' ? 'Показать за неделю' : 'Показать за сутки'}
            </button>
          </p>
        </div>
      )}
    </div>
  );
};

/** Название показателя в середине предложения: «влажность», но «CO₂». */
function inSentence(metric: Metric): string {
  return metric.key === 'co2' ? metric.label : metric.label.charAt(0).toLowerCase() + metric.label.slice(1);
}

/**
 * Раскладка «Текст»: переключателя комнат нет, дом читается сверху вниз.
 * Норма и совет стоят в том же абзаце, что и число, поэтому нет ни таблицы, ни общего списка.
 */
const ClimateText: React.FC<{sensors: ClimateSensor[]}> = ({sensors}) => {
  // Сразу раскрыт график того, что не в порядке; если всё в порядке — температура первой комнаты на связи.
  const [open, setOpen] = useState<OpenChart | null>(() => {
    const alive = sensors.filter((sensor) => !isSilent(sensor));
    const troubled = alive.find((sensor) => ALL_METRICS.some((metric) => isBad(sensor, metric.key))) ?? alive[0];
    if (!troubled) return null;
    const metric = ALL_METRICS.find((item) => isBad(troubled, item.key)) ?? ALL_METRICS.find((item) => troubled[item.key] !== null);
    return metric ? {sensor: troubled.id, metric: metric.key} : null;
  });
  return (
    <div className="space-y-5">
      <h2 className="max-w-2xl text-[1.75rem] font-bold leading-[1.1] tracking-tight text-ink">{climateVerdict(sensors).title}</h2>
      {sensors.map((sensor) => (
        <RoomText key={sensor.id} sensor={sensor} open={open} onOpen={setOpen} />
      ))}
    </div>
  );
};

/** «Скачать показания»: датчик и период; файл отдаёт сервер, приложение только даёт ссылку. */
const ExportBlock: React.FC<{sensors: {id: string; name: string}[]; folded?: boolean}> = ({sensors, folded}) => {
  const [open, setOpen] = useState(!folded);
  const [sensor, setSensor] = useState(sensors[0]?.id ?? '');
  const [period, setPeriod] = useState('week');
  const field = 'mt-1 block min-h-[44px] rounded-ui border border-rule bg-paper px-2 text-sm text-ink';
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="link-action min-h-[44px] text-sm">
        Скачать показания
      </button>
    );
  }
  return (
    <section className="mt-6">
      <h2 className="section-title text-ink">Скачать показания</h2>
      <p className="mt-1 max-w-xl text-sm text-mute">
        Таблица CSV: открывается в Excel и Google Таблицах. Сутки&nbsp;— по часу, неделя и четыре недели&nbsp;— по три часа.
      </p>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <label className="text-sm text-mute">
          Датчик
          <select value={sensor} onChange={(event) => setSensor(event.target.value)} className={field}>
            {sensors.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        <label className="text-sm text-mute">
          Период
          <select value={period} onChange={(event) => setPeriod(event.target.value)} className={field}>
            <option value="day">Сутки</option>
            <option value="week">Неделя</option>
            <option value="month">Четыре недели</option>
          </select>
        </label>
        <a
          href={`/api/v1/climate/sensors/${encodeURIComponent(sensor)}/export?period=${period}`}
          download
          className="btn inline-flex min-h-[44px] items-center rounded-ui bg-wash px-4 text-sm font-medium text-ink"
        >
          Скачать CSV
        </a>
      </div>
    </section>
  );
};

const ClimateScreen: React.FC = () => {
  const {settings, navigateTo} = useApp();
  const sensorsQuery = useApiQuery('climate_sensors', api.climate.getSensors);

  if (sensorsQuery.loading) return <ScreenSkeleton />;
  if (sensorsQuery.error || !sensorsQuery.data) {
    return (
      <ErrorState
        message={sensorsQuery.error ?? 'Не удалось загрузить показания датчиков'}
        onRetry={() => void sensorsQuery.refetch()}
      />
    );
  }
  if (sensorsQuery.data.length === 0) {
    return (
      <EmptyState
        title="Нет активных датчиков"
        description="Добавьте датчики климата в конфигурацию Raspberry Pi."
      />
    );
  }

  const Body = settings.layout === 'charts' ? ClimateCharts : settings.layout === 'text' ? ClimateText : ClimateTables;
  return (
    <>
      <Body sensors={sensorsQuery.data} />
      <nav aria-label="Отчёты" className="mt-8 flex flex-wrap gap-x-6 border-t border-rule pt-3 text-sm">
        <button type="button" onClick={() => navigateTo('digest')} className="link min-h-[44px]">Итоги дня</button>
        <button type="button" onClick={() => navigateTo('trends')} className="link min-h-[44px]">Тенденции за неделю</button>
        <button type="button" onClick={() => navigateTo('boards')} className="link min-h-[44px]">Состояние датчиков</button>
      </nav>
      <ExportBlock key={settings.layout} folded={settings.layout === 'text'} sensors={sensorsQuery.data} />
    </>
  );
};

export const climateModule: AppModule = {
  id: 'climate',
  title: 'Климат',
  icon: Thermometer,
  Widget: ClimateWidget,
  Screen: ClimateScreen,
};
