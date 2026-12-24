import React, {useEffect, useRef, useState} from 'react';
import {
  Cpu,
  Download,
  HardDrive,
  Power,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  api,
  ApiError,
  formatDateTime,
  formatTimeShort,
  type JobInfo,
  type OpenPort,
  type ProcessLoad,
  type ProcessesInfo,
  type SystemStatus,
  type SystemHistoryRange,
} from '../../api/client';
import {ConfirmAction} from '../../components/ConfirmAction';
import {
  ErrorState,
  ScreenSkeleton,
  SkeletonBlock,
  WidgetSkeleton,
} from '../../components/States';
import {useApp} from '../../context/AppContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import {Sparkline} from '../../components/Sparkline';
import {degrees, durationWords, formatBytes, formatWhen, num, plural, withUnit} from '../../utils/format';
import {NORMS, outOfNorm} from '../../utils/norms';
import type {AppModule} from '../../types/module';
import {chartColors} from '../../utils/chart';

/** Docker отдаёт размеры по-английски («14.52GB»); на экране — запятая, пробел и русская единица. */
const DOCKER_UNITS: Record<string, string> = {B: 'Б', kB: 'КБ', KB: 'КБ', MB: 'МБ', GB: 'ГБ', TB: 'ТБ'};
const dockerSize = (raw: string) =>
  raw.replace(/([\d.]+)\s*(B|kB|KB|MB|GB|TB)\b/g, (_, value: string, unit: string) => `${value.replace('.', ',')}\u00a0${DOCKER_UNITS[unit]}`);

const NBSP = '\u00a0';

/** Число из ответа сервера: целые как есть, дробные с одним знаком после запятой. */
function auto(value: number): string {
  return num(value, Number.isInteger(value) ? 0 : 1);
}

const HISTORY_RANGES: [SystemHistoryRange, string][] = [
  ['hour', 'за час'],
  ['day', 'за сутки'],
  ['week', 'за неделю'],
];

type PendingSystemAction = 'reboot' | 'update' | 'clean' | 'cleanDocker' | 'cleanDeep' | 'benchmark' | 'backup' | null;

function getMetricLevel(value: number, warn: number, danger: number) {
  if (value >= danger) {
    return {
      text: 'text-danger ',
      bar: 'bg-danger',
      label: 'Высокая',
    };
  }
  if (value >= warn) {
    return {
      text: 'text-warn ',
      bar: 'bg-warn',
      label: 'Повышена',
    };
  }
  return {
    text: 'text-mute',
    bar: 'bg-ink',
    label: 'Норма',
  };
}

// Опрос идёт раз в 2 секунды: 150 неудач подряд — это 5 минут без связи.
const MAX_POLL_FAILURES = 150;

const SystemWidget: React.FC = () => {
  const {data, loading, error, isStale, updatedAt, refetch} = useApiQuery(
    'system_status',
    api.system.getStatus
  );

  if (loading) return <WidgetSkeleton />;
  if (error || !data) {
    return (
      <ErrorState
        compact
        message={error ?? 'Нет данных о системе'}
        onRetry={() => void refetch()}
      />
    );
  }

  const cpuState =
    data.cpuLoad !== null ? getMetricLevel(data.cpuLoad, 70, 85) : null;
  const tempState =
    data.cpuTemp !== null ? getMetricLevel(data.cpuTemp, 65, 75) : null;
  const headerStatus = tempState ?? cpuState;

  return (
    <div className="surface-card flex h-full flex-col justify-between gap-4">
      <div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex items-center text-ink">
              <Cpu className="h-[18px] w-[18px]" />
            </div>
            <span className="text-base font-bold text-ink">
              Система
            </span>
          </div>
          {headerStatus && (
            <span className={`text-xs font-medium ${headerStatus.text}`}>
              {headerStatus.label}
            </span>
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-4">
          <div>
            <p className="text-xs text-mute">Процессор</p>
            <p className="mt-0.5 text-[28px] font-bold leading-none tracking-tight text-ink tabular-nums">
              {data.cpuLoad !== null ? (
                <>
                  {num(data.cpuLoad)}
                  <span className="text-base font-medium text-faint">{NBSP}%</span>
                </>
              ) : (
                <span className="text-faint">—</span>
              )}
            </p>
            {data.cpuLoad !== null && cpuState && (
              <div className="mt-2 h-1.5 w-full overflow-hidden bg-wash">
                <div
                  className={`h-full transition-all duration-300 ${cpuState.bar}`}
                  style={{width: `${Math.min(100, Math.max(0, data.cpuLoad))}%`}}
                />
              </div>
            )}
          </div>

          <div>
            <p className="text-xs text-mute">Температура</p>
            <p className="mt-0.5 text-[28px] font-bold leading-none tracking-tight text-ink tabular-nums">
              {data.cpuTemp !== null ? (
                <>
                  {num(data.cpuTemp, 1)}
                  <span className="text-base font-medium text-faint">{NBSP}°C</span>
                </>
              ) : (
                <span className="text-faint">—</span>
              )}
            </p>
            {data.cpuTemp !== null && tempState && (
              <div className="mt-2 h-1.5 w-full overflow-hidden bg-wash">
                <div
                  className={`h-full transition-all duration-300 ${tempState.bar}`}
                  style={{
                    width: `${Math.min(100, Math.max(0, Math.round((data.cpuTemp / 85) * 100)))}%`,
                  }}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-rule pt-3 text-xs text-mute tabular-nums">
        <span>Память {data.memoryPercent !== null ? withUnit(data.memoryPercent, '%') : '—'}</span>
        <span aria-hidden="true">·</span>
        <span>Диск {data.diskPercent !== null ? withUnit(data.diskPercent, '%') : '—'}</span>
        <span aria-hidden="true">·</span>
        <span className="font-mono-data">{data.ipAddress}</span>
        {isStale && updatedAt && (
          <>
            <span aria-hidden="true">·</span>
            <span className="text-warn">
              кэш {formatTimeShort(updatedAt)}
            </span>
          </>
        )}
      </div>
    </div>
  );
};

// Шкала полоски нагрева: 85 °C — предел, после которого процессор сам сбрасывает частоту.
const TEMP_SCALE = 85;

interface Metric {
  key: 'cpu' | 'heat' | 'memory' | 'disk';
  label: string;
  /** Число жирно. null — сервер не прислал значение. */
  main: string | null;
  /** Единица или «из 7,6 ГБ» — обычным начертанием. */
  rest: string;
  /** Заполнение полоски, 0–100. */
  percent: number;
  /** За порогом: только тогда полоска и число красные. */
  bad: boolean;
  /** Где на полоске порог, 0–100. */
  tick: number;
  /** Порог словами — для подписи под засечкой и для экранных читалок. */
  threshold: string;
  /** Показывать ли подпись под засечкой. */
  captioned: boolean;
  /** Пояснение к плохому значению: кто виноват. */
  note?: string;
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

/** Процесс и его контейнер одной строкой; одинаковые имена не повторяются. */
function processTitle(item: ProcessLoad): string {
  return item.container && item.container !== item.name ? `${item.name} (${item.container})` : item.name;
}

/** Рядом с тревожной цифрой — виновник: «больше всех: n8n, 61 %». */
function culpritLine(top: ProcessLoad | undefined): string | undefined {
  // Виновник — тот, кто заметен. «94 %, больше всех: X, 6 %» ничего не объясняет: нагрузка размазана по многим.
  if (!top || top.cpuPercent < 15) return top ? 'нагрузка разошлась по многим процессам' : undefined;
  return `больше всех: ${processTitle(top)}, ${withUnit(top.cpuPercent, '%')}`;
}

function buildMetrics(s: SystemStatus, cpuCulprit?: ProcessLoad): Metric[] {
  return [
    {
      key: 'cpu',
      label: 'Процессор',
      main: s.cpuLoad !== null ? num(s.cpuLoad) : null,
      rest: `${NBSP}%`,
      percent: clampPercent(s.cpuLoad ?? 0),
      bad: outOfNorm(s.cpuLoad, NORMS.cpuLoad),
      tick: NORMS.cpuLoad.hi,
      threshold: `тревога с ${withUnit(NORMS.cpuLoad.hi, '%')}`,
      captioned: true,
      note: outOfNorm(s.cpuLoad, NORMS.cpuLoad) ? culpritLine(cpuCulprit) : undefined,
    },
    {
      key: 'heat',
      label: 'Нагрев',
      main: s.cpuTemp !== null ? num(s.cpuTemp, 1) : null,
      rest: `${NBSP}°C`,
      percent: clampPercent(((s.cpuTemp ?? 0) / TEMP_SCALE) * 100),
      bad: outOfNorm(s.cpuTemp, NORMS.cpuTemp),
      tick: (NORMS.cpuTemp.hi / TEMP_SCALE) * 100,
      threshold: `тревога с ${degrees(NORMS.cpuTemp.hi)}`,
      captioned: true,
    },
    {
      key: 'memory',
      label: 'Память',
      main: s.memoryUsedGb !== null ? num(s.memoryUsedGb, 1) : null,
      rest: s.memoryTotalGb !== null ? ` из ${withUnit(s.memoryTotalGb, 'ГБ', 1)}` : `${NBSP}ГБ`,
      percent: clampPercent(s.memoryPercent ?? 0),
      bad: outOfNorm(s.memoryPercent, NORMS.memory),
      tick: NORMS.memory.hi,
      threshold: `тревога с ${withUnit(NORMS.memory.hi, '%')}`,
      captioned: false,
    },
    {
      key: 'disk',
      label: 'Диск',
      main: s.diskUsedGb !== null ? num(s.diskUsedGb) : null,
      rest: s.diskTotalGb !== null ? ` из ${withUnit(s.diskTotalGb, 'ГБ')}` : `${NBSP}ГБ`,
      percent: clampPercent(s.diskPercent ?? 0),
      bad: outOfNorm(s.diskPercent, NORMS.disk),
      tick: NORMS.disk.hi,
      threshold: `тревога с ${withUnit(NORMS.disk.hi, '%')}`,
      captioned: false,
    },
  ];
}

/** Полоска заполнения. Красная только за порогом; с засечкой порога — в раскладке «Графики». */
const MetricBar: React.FC<{metric: Metric; withTick?: boolean; thick?: boolean}> = ({metric, withTick, thick}) => (
  <div className="relative" role="img" aria-label={`${metric.label}: полоска заполнена на ${num(metric.percent)}${NBSP}%, ${metric.threshold}`}>
    <div className={`w-full overflow-hidden bg-wash ${thick ? 'h-1.5' : 'h-1'}`}>
      <div
        className={`h-full ${metric.bad ? 'bg-danger' : 'bg-ink'}`}
        style={{width: `${metric.percent}%`}}
      />
    </div>
    {withTick && (
      <span
        aria-hidden="true"
        className="absolute -top-1 h-3.5 w-px bg-ink"
        style={{left: `${metric.tick}%`}}
      />
    )}
  </div>
);

/** Строка таблицы: серая подпись слева, значение справа, под ними тонкая полоска. */
const MetricRow: React.FC<{metric: Metric; bullet?: boolean}> = ({metric, bullet}) => (
  <div className={bullet ? '' : 'py-3'}>
    <div className="flex items-baseline justify-between gap-4 text-base">
      <span className="text-mute">{metric.label}</span>
      {metric.main !== null ? (
        <span className={`whitespace-nowrap tabular-nums ${metric.bad ? 'text-danger' : 'text-ink'}`}>
          <span className="font-bold">{metric.main}</span>
          {metric.rest}
        </span>
      ) : (
        <span className="text-faint">нет данных</span>
      )}
    </div>
    {metric.main !== null && (
      <div className="mt-2">
        <MetricBar metric={metric} withTick={bullet} thick={bullet} />
        {/* Подпись заканчивается у засечки, поэтому не вылезает за правый край. */}
        {bullet && metric.captioned && (
          <p className="mt-1.5 text-right text-xs whitespace-nowrap text-mute" style={{width: `${metric.tick}%`}}>
            {metric.threshold}
          </p>
        )}
        {bullet && metric.note && <p className="mt-1.5 text-sm break-words text-danger">{metric.note}</p>}
      </div>
    )}
  </div>
);

const GREY_LINE = 'mt-3 text-sm text-mute';

/** «Что нагружает сервер»: пять самых прожорливых процессов; сортировка переключается. */
const TopProcesses: React.FC<{data: ProcessesInfo | null; loading: boolean; error: string | null}> = ({
  data,
  loading,
  error,
}) => {
  const [order, setOrder] = useState<'cpu' | 'memory'>('cpu');
  const rows = (order === 'cpu' ? data?.byCpu : data?.byMemory) ?? [];
  return (
    <div className="surface-card">
      <h2 className="section-title text-ink">Что нагружает сервер</h2>
      {!data ? (
        <p className={GREY_LINE}>{loading ? 'Замеряем…' : error ?? 'Не удалось узнать, попробуйте обновить экран.'}</p>
      ) : (
        <>
          <div className="mt-2 flex gap-1" role="group" aria-label="По чему упорядочить">
            {(
              [
                ['cpu', 'по процессору'],
                ['memory', 'по памяти'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={order === key}
                onClick={() => setOrder(key)}
                className={`min-h-[40px] px-2.5 text-sm ${order === key ? 'bg-accent font-bold text-on-accent' : 'link-action'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {rows.length === 0 ? (
            <p className={GREY_LINE}>Сейчас сервер ничем не занят.</p>
          ) : (
            <table className="mt-2 w-full max-w-xl table-fixed text-sm">
              <thead className="text-xs text-mute">
                <tr>
                  <th className="py-1.5 text-left font-normal">Процесс</th>
                  <th className="w-24 py-1.5 text-right font-normal">Процессор</th>
                  <th className="w-20 py-1.5 text-right font-normal">Память</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule border-t border-rule">
                {rows.map((row, index) => (
                  <tr key={`${row.name}-${index}`}>
                    <td className="py-2.5 pr-3 break-words text-ink">
                      {row.name}
                      {row.container && row.container !== row.name && (
                        <span className="block text-xs text-mute">контейнер {row.container}</span>
                      )}
                      {row.count > 1 && (
                        <span className="block text-xs text-mute">
                          {row.count}{'\u00a0'}{plural(row.count, 'процесс', 'процесса', 'процессов')} вместе
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 text-right align-top whitespace-nowrap tabular-nums text-ink">
                      {withUnit(row.cpuPercent, '%', row.cpuPercent < 10 ? 1 : 0)}
                    </td>
                    <td className="py-2.5 text-right align-top whitespace-nowrap tabular-nums text-ink">
                      {formatBytes(row.memoryMb * 1024 ** 2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
};

// Системные службы принадлежат root, и их имён серверу не видно: подсказываем по номеру порта.
const KNOWN_PORTS: Record<number, string> = {
  22: 'SSH',
  53: 'DNS',
  80: 'веб-сервер',
  443: 'веб-сервер',
  631: 'печать',
  1900: 'поиск устройств (SSDP)',
  5353: 'поиск устройств (mDNS)',
};

function portOwner(port: OpenPort): string | null {
  if (port.container) return `контейнер ${port.container}`;
  return port.process ?? KNOWN_PORTS[port.port] ?? null;
}

const PortsTable: React.FC<{ports: OpenPort[]; scope: string}> = ({ports, scope}) => (
  <table className="mt-2 w-full table-fixed text-sm">
    <thead className="text-xs text-mute">
      <tr>
        <th className="w-24 py-1.5 text-left font-normal">Порт</th>
        <th className="py-1.5 text-left font-normal">Кто слушает</th>
        <th className="w-28 py-1.5 text-right font-normal">Откуда доступен</th>
      </tr>
    </thead>
    <tbody className="divide-y divide-rule border-t border-rule">
      {ports.map((port) => {
        const owner = portOwner(port);
        return (
          <tr key={`${port.protocol}-${port.port}`}>
            <td className="py-2.5 align-top whitespace-nowrap text-ink">
              <span className="font-mono-data text-[13px]">{port.port}</span>
              {port.protocol === 'udp' && <span className="ml-1 text-xs text-mute">UDP</span>}
            </td>
            <td className={`py-2.5 pr-2 align-top break-words ${owner ? 'text-ink' : 'text-mute'}`}>
              {owner ?? 'системная служба'}
            </td>
            <td className="py-2.5 text-right align-top text-mute">{scope}</td>
          </tr>
        );
      })}
    </tbody>
  </table>
);

/** «Открытые порты»: сначала то, что видно всей сети; внутренние порты свёрнуты. */
const OpenPorts: React.FC = () => {
  const query = useApiQuery('system_ports', api.system.getPorts);
  const [showLocal, setShowLocal] = useState(false);
  const all = query.data ?? [];
  const network = all.filter((port) => port.scope === 'network');
  // Безымянные UDP-порты — временные, их десятки: им хватит одной строки с номерами.
  const isNoise = (port: OpenPort) => port.protocol === 'udp' && portOwner(port) === null;
  const listed = network.filter((port) => !isNoise(port));
  const noise = network.filter(isNoise);
  const local = all.filter((port) => port.scope === 'local');
  return (
    <div className="surface-card min-w-0">
      <h2 className="section-title text-ink">Открытые порты</h2>
      {!query.data ? (
        <p className={GREY_LINE}>{query.loading ? 'Смотрим, кто слушает…' : query.error ?? 'Не удалось получить список портов.'}</p>
      ) : all.length === 0 ? (
        <p className={GREY_LINE}>Сервер не сообщил об открытых портах.</p>
      ) : (
        <>
          {listed.length > 0 ? (
            <PortsTable ports={listed} scope="вся сеть" />
          ) : (
            <p className={GREY_LINE}>Из сети сервер недоступен ни по одному порту.</p>
          )}
          {noise.length > 0 && (
            <p className="mt-3 text-xs break-words text-mute">
              Ещё {noise.length}{NBSP}{plural(noise.length, 'временный порт', 'временных порта', 'временных портов')} UDP
              без известного владельца:{' '}
              <span className="font-mono-data">{noise.map((port) => port.port).join(', ')}</span>
            </p>
          )}
          {local.length > 0 &&
            (showLocal ? (
              <div className="mt-4">
                <PortsTable ports={local} scope="только этот компьютер" />
              </div>
            ) : (
              <button type="button" onClick={() => setShowLocal(true)} className="link-action mt-3 min-h-[40px] text-left text-sm">
                ещё {local.length} только для этого компьютера
              </button>
            ))}
        </>
      )}
    </div>
  );
};

/** «Устройства в сети»: кого сервер недавно видел рядом; сеть при этом не сканируется. */
const Neighbors: React.FC = () => {
  const query = useApiQuery('system_neighbors', api.system.getNeighbors);
  const devices = query.data ?? [];
  return (
    <div className="surface-card min-w-0">
      <h2 className="section-title text-ink">Устройства в сети</h2>
      {!query.data ? (
        <p className={GREY_LINE}>{query.loading ? 'Смотрим, кто рядом…' : query.error ?? 'Не удалось получить список устройств.'}</p>
      ) : devices.length === 0 ? (
        <p className={GREY_LINE}>Сервер пока ни с кем в сети не общался.</p>
      ) : (
        <table className="mt-2 w-full table-fixed text-sm">
          <thead className="text-xs text-mute">
            <tr>
              <th className="py-1.5 text-left font-normal">Имя или адрес</th>
              <th className="w-28 py-1.5 text-right font-normal">Состояние</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule border-t border-rule">
            {devices.map((device) => (
              <tr key={device.address}>
                <td className="py-2.5 pr-2 break-words text-ink">
                  {device.name ?? (device.isGateway ? 'роутер' : null)}
                  <span className={`font-mono-data text-[13px] ${device.name || device.isGateway ? 'block text-mute' : ''}`}>
                    {device.address}
                  </span>
                </td>
                <td className="py-2.5 text-right align-top text-mute">
                  {device.state === 'reachable' ? 'на связи' : 'был недавно'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
};

const TOO_FEW_POINTS = 'Замеры только начались. График появится через несколько минут.';

/** Раскладка «Графики»: сутки процессора и нагрева строчными графиками вместо общего графика. */
const DaySparklines: React.FC = () => {
  const dayQuery = useApiQuery('system_history_day', () => api.system.getHistory('day'));
  const history = dayQuery.data ?? [];

  const blocks = [
    {
      title: 'Процессор за сутки',
      values: history.map((point) => point.cpu),
      norm: NORMS.cpuLoad,
      format: (value: number) => withUnit(value, '%'),
      limit: `тревога с ${withUnit(NORMS.cpuLoad.hi, '%')}`,
    },
    {
      title: 'Нагрев за сутки',
      values: history.map((point) => point.temp),
      norm: NORMS.cpuTemp,
      format: (value: number) => withUnit(value, '°C', 1),
      limit: `тревога с ${degrees(NORMS.cpuTemp.hi)}`,
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-x-10 gap-y-10 lg:grid-cols-2">
      {blocks.map((block) => {
        const measured = block.values.filter((value): value is number => value !== null);
        const now = measured[measured.length - 1];
        return (
          <div key={block.title} className="surface-card">
            <h2 className="section-title text-ink">{block.title}</h2>
            <div className="mt-4 max-w-xl">
              {dayQuery.loading ? (
                <SkeletonBlock className="h-20 w-full" />
              ) : dayQuery.error ? (
                <p className="text-sm text-mute">
                  {dayQuery.error}{' '}
                  <button type="button" className="link-action" onClick={() => void dayQuery.refetch()}>
                    Повторить
                  </button>
                </p>
              ) : measured.length < 3 ? (
                <p className="text-sm text-mute">{TOO_FEW_POINTS}</p>
              ) : (
                <>
                  <Sparkline
                    values={block.values}
                    norm={block.norm}
                    min={0}
                    max={100}
                    width={320}
                    height={70}
                    label={`${block.title}: минимум ${block.format(Math.min(...measured))}, сейчас ${block.format(now)}, ${block.limit}`}
                  />
                  <div className="mt-1.5 flex items-baseline justify-between gap-4 text-xs text-mute tabular-nums">
                    <span>минимум {block.format(Math.min(...measured))}</span>
                    <span className={outOfNorm(now, block.norm) ? 'font-bold text-danger' : ''}>
                      сейчас {block.format(now)}
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};

const SystemScreen: React.FC = () => {
  const {settings, resolvedTheme, logAction, updateActionLog, showToast, handleApiError} = useApp();
  const statusQuery = useApiQuery('system_status', api.system.getStatus);
  const [historyRange, setHistoryRange] = useState<SystemHistoryRange>('hour');
  const historyQuery = useApiQuery(`system_history_${historyRange}`, () => api.system.getHistory(historyRange));
  const disksQuery = useApiQuery('system_disks', api.system.getDisks);
  const networkQuery = useApiQuery('system_network', api.system.getNetwork);
  const processesQuery = useApiQuery('system_processes', api.system.getProcesses);
  const benchQuery = useApiQuery('system_benchmarks', api.system.getBenchmarks);
  const backupsQuery = useApiQuery('backups', api.backups.get);
  const inventoryQuery = useApiQuery('system_inventory', api.system.getInventory, {
    autoRefresh: false,
  });

  const [pendingAction, setPendingAction] = useState<PendingSystemAction>(null);
  const [startingJob, setStartingJob] = useState(false);
  const [activeJob, setActiveJob] = useState<JobInfo | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const pollTimerRef = useRef<number | null>(null);
  const pollFailuresRef = useRef(0);
  const mountedRef = useRef(true);

  const [jobTitle, setJobTitle] = useState<string | null>(null);
  const [resumeJob, setResumeJob] = useState<Awaited<ReturnType<typeof api.jobs.getActive>>>(null);
  const resumedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    // Задача на сервере не зависит от страницы: при возвращении экран находит её и снова показывает ход.
    api.jobs
      .getActive()
      .then((job) => mountedRef.current && job && setResumeJob(job))
      .catch(() => {});
    return () => {
      mountedRef.current = false;
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
      }
    };
  }, []);

  if (statusQuery.loading) return <ScreenSkeleton />;
  if (statusQuery.error || !statusQuery.data) {
    return (
      <ErrorState
        message={statusQuery.error ?? 'Не удалось загрузить показатели системы'}
        onRetry={() => {
          void statusQuery.refetch();
          void historyQuery.refetch();
        }}
      />
    );
  }

  const s = statusQuery.data;
  const chartsLayout = settings.layout === 'charts';
  const metrics = buildMetrics(s, processesQuery.data?.byCpu[0]);
  const cpuMetric = metrics[0];

  const isDark = resolvedTheme === 'dark';
  const chart = chartColors(isDark);
  const gridColor = chart.grid;
  const axisColor = chart.axis;

  const history = historyQuery.data ?? [];
  const hasCpuSeries = history.some((p) => p.cpu !== null);
  const hasTempSeries = history.some((p) => p.temp !== null);
  // По одной-двум точкам линию не проведёшь: вместо графика честно говорим, что замеры только начались.
  const hasChartData = history.filter((p) => p.cpu !== null || p.temp !== null).length >= 3;
  const chartTooEarly = !historyQuery.loading && !historyQuery.error && !hasChartData;

  const confirmConfig: Record<
    Exclude<PendingSystemAction, null>,
    {
      title: string;
      description: string;
      confirmLabel: string;
      danger: boolean;
      requireHold: boolean;
      logTitle: string;
      run: () => Promise<{jobId: string}>;
    }
  > = {
    reboot: {
      title: 'Перезагрузить Raspberry Pi?',
      description:
        'Сервер и все запущенные Docker-контейнеры станут недоступны примерно на 1–2 минуты. Несохранённые сессии будут прерваны.',
      confirmLabel: 'Перезагрузить',
      danger: true,
      requireHold: true,
      logTitle: 'Перезагрузка сервера',
      run: api.system.reboot,
    },
    update: {
      title: 'Обновить пакеты системы?',
      description:
        'Будет выполнено обновление пакетов Raspberry Pi OS (apt upgrade). Во время установки возможна повышенная нагрузка на CPU и диск.',
      confirmLabel: 'Обновить систему',
      danger: false,
      requireHold: false,
      logTitle: 'Обновление системы',
      run: api.system.update,
    },
    clean: {
      title: 'Быстрая очистка?',
      description:
        'Удалит кэш пакетов apt и системные журналы старше 14 дней. Безопасно: всё это система создаёт заново сама.',
      confirmLabel: 'Очистить',
      danger: false,
      requireHold: false,
      logTitle: 'Быстрая очистка диска',
      run: () => api.system.cleanDisk('quick'),
    },
    cleanDocker: {
      title: 'Очистить Docker?',
      description:
        'Удалит слои образов без имени и кэш сборки. Контейнеры, их образы и тома с данными не пострадают; следующая сборка образов пройдёт дольше.',
      confirmLabel: 'Очистить Docker',
      danger: false,
      requireHold: false,
      logTitle: 'Очистка Docker',
      run: () => api.system.cleanDisk('docker'),
    },
    benchmark: {
      title: 'Запустить замер производительности?',
      description:
        'Около минуты сервер будет под нагрузкой: процессор, память, запись и чтение 64 МБ на диск, загрузка 10 МБ из интернета. Другие задачи в это время не запускаются.',
      confirmLabel: 'Запустить замер',
      danger: false,
      requireHold: false,
      logTitle: 'Замер производительности',
      run: api.system.runBenchmark,
    },
    backup: {
      title: 'Сделать резервную копию сейчас?',
      description:
        'Запустится тот же скрипт, что и каждое утро: архив домашней папки, базы и томов Docker, затем отправка в облако. Займёт 15–20 минут; n8n на время копирования своего тома останавливается. Другие задачи в это время не запускаются.',
      confirmLabel: 'Сделать копию',
      danger: false,
      requireHold: false,
      logTitle: 'Резервное копирование',
      run: api.backups.run,
    },
    cleanDeep: {
      title: 'Глубокая очистка?',
      description:
        'Кроме быстрой очистки и кэша Docker удалит ненужные пакеты, журналы старше 7 дней и все образы Docker, которыми не пользуется ни один контейнер, — их придётся скачивать заново. Тома и личные файлы не пострадают.',
      confirmLabel: 'Очистить всё лишнее',
      danger: true,
      requireHold: true,
      logTitle: 'Глубокая очистка диска',
      run: () => api.system.cleanDisk('deep'),
    },
  };

  const openActionSheet = (action: Exclude<PendingSystemAction, null>) => {
    setPendingAction(action);
    setActiveJob(null);
    setSheetOpen(true);
  };

  const startPollingJob = (jobId: string, logId: string, logTitle: string) => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
    }

    const pollOnce = async () => {
      try {
        const info = await api.jobs.get(jobId);
        pollFailuresRef.current = 0;
        if (mountedRef.current) {
          setActiveJob(info);
        }

        if (info.status === 'done') {
          if (pollTimerRef.current !== null) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          updateActionLog(logId, {status: 'success', result: info.message});
          showToast({
            title: logTitle,
            description: info.message,
            variant: 'success',
          });
          if (mountedRef.current) {
            void statusQuery.refetch();
            void historyQuery.refetch();
          }
        } else if (info.status === 'failed') {
          if (pollTimerRef.current !== null) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          updateActionLog(logId, {status: 'error', result: info.message});
          showToast({
            title: `${logTitle}: ошибка`,
            description: info.message,
            variant: 'error',
          });
        } else {
          updateActionLog(logId, {status: 'running', result: info.message});
        }
      } catch (err) {
        // Во время перезагрузки и обновления сервер какое-то время не отвечает:
        // сбой сети или сервера — не провал задачи, опрос продолжается.
        const transient =
          err instanceof ApiError &&
          (err.code === 'OFFLINE' || err.code === 'NETWORK' || err.code === 'SERVER');
        pollFailuresRef.current = transient ? pollFailuresRef.current + 1 : MAX_POLL_FAILURES;
        if (pollFailuresRef.current < MAX_POLL_FAILURES) {
          if (mountedRef.current) {
            setActiveJob((prev) =>
              prev ? {...prev, message: 'Сервер не отвечает, жду восстановления связи...'} : prev
            );
          }
          return;
        }
        if (pollTimerRef.current !== null) {
          window.clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        const msg = transient
          ? 'Сервер не отвечает слишком долго. Итог задачи неизвестен.'
          : handleApiError(err);
        updateActionLog(logId, {status: 'error', result: msg});
        if (mountedRef.current) {
          setActiveJob((prev) =>
            prev
              ? {...prev, status: 'failed', message: msg, finishedAt: new Date().toISOString()}
              : null
          );
        }
        if (!(err instanceof ApiError && err.code === 'FORBIDDEN')) {
          showToast({
            title: 'Ошибка проверки статуса задачи',
            description: msg,
            variant: 'error',
          });
        }
      }
    };

    pollFailuresRef.current = 0;
    void pollOnce();
    pollTimerRef.current = window.setInterval(() => {
      void pollOnce();
    }, 2000);
  };

  if (resumeJob && !resumedRef.current && pollTimerRef.current === null) {
    resumedRef.current = true;
    const title = {
      reboot: 'Перезагрузка',
      update: 'Обновление системы',
      clean: 'Очистка диска',
      benchmark: 'Замер производительности',
      backup: 'Резервное копирование',
    }[resumeJob.kind];
    window.setTimeout(() => {
      if (!mountedRef.current) return;
      setPendingAction(resumeJob.kind);
      setJobTitle(title);
      setActiveJob(resumeJob);
      const logId = logAction({action: title, module: 'Система', status: 'running', result: resumeJob.message});
      startPollingJob(resumeJob.id, logId, title);
    }, 0);
  }

  const handleConfirm = async () => {
    if (!pendingAction) return;
    const cfg = confirmConfig[pendingAction];
    setStartingJob(true);
    try {
      const {jobId} = await cfg.run();
      const initialJob: JobInfo = {
        id: jobId,
        status: 'queued',
        message: 'Команда поставлена в очередь...',
        startedAt: new Date().toISOString(),
        finishedAt: null,
      };
      setActiveJob(initialJob);
      setJobTitle(cfg.logTitle);
      const logId = logAction({
        action: cfg.logTitle,
        module: 'Система',
        status: 'running',
        result: initialJob.message,
      });
      startPollingJob(jobId, logId, cfg.logTitle);
    } catch (err) {
      const msg = handleApiError(err);
      logAction({
        action: cfg.logTitle,
        module: 'Система',
        status: 'error',
        result: msg,
      });
      if (!(err instanceof ApiError && err.code === 'FORBIDDEN')) {
        showToast({
          title: 'Не удалось запустить команду',
          description: msg,
          variant: 'error',
        });
      }
      setSheetOpen(false);
    } finally {
      setStartingJob(false);
    }
  };

  const activeConfig = pendingAction ? confirmConfig[pendingAction] : null;
  const diskFreeGb =
    s.diskTotalGb !== null && s.diskUsedGb !== null
      ? Math.max(0, s.diskTotalGb - s.diskUsedGb)
      : null;

  return (
    <div className="space-y-10">
      {activeJob && (activeJob.status === 'queued' || activeJob.status === 'running') && !sheetOpen && (
        <button
          type="button"
          onClick={() => setSheetOpen(true)}
          className="surface-card flex min-h-[52px] w-full items-center gap-3 py-3 text-left"
        >
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-ink" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-ink">
              Выполняется: {jobTitle ?? 'задача'}
            </span>
            <span className="block truncate text-xs text-mute">
              {activeJob.message}
            </span>
          </span>
          <span className="shrink-0 text-xs font-medium text-link">Показать</span>
        </button>
      )}
      {/* Основные показатели. В «Графиках» все четыре — полоски с засечкой порога,
          иначе процессор — главная цифра, остальное — строки таблицы. Норма не подписывается. */}
      {chartsLayout ? (
        <div className="max-w-xl space-y-6">
          {metrics.map((metric) => (
            <MetricRow key={metric.key} metric={metric} bullet />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-x-10 gap-y-6 lg:grid-cols-2">
          <div>
            <p className="text-sm text-mute">Процессор</p>
            {cpuMetric.main !== null ? (
              <>
                <p className={`figure mt-2 ${cpuMetric.bad ? 'text-danger' : 'text-ink'}`}>
                  {cpuMetric.main}
                  <span className="figure-unit">%</span>
                </p>
                {cpuMetric.bad && <p className="mt-1 text-sm font-bold text-danger">высокая нагрузка</p>}
                {cpuMetric.note && <p className="mt-0.5 text-sm break-words text-danger">{cpuMetric.note}</p>}
                <div className="mt-3">
                  <MetricBar metric={cpuMetric} thick />
                </div>
              </>
            ) : (
              <p className="mt-2 text-base text-faint">нет данных</p>
            )}
          </div>
          <div className="divide-y divide-rule border-t border-rule lg:border-t-0">
            {metrics
              .filter((metric) => metric.key !== 'cpu')
              .map((metric) => (
                <MetricRow key={metric.key} metric={metric} />
              ))}
          </div>
        </div>
      )}

      {chartsLayout && <DaySparklines />}

      {/* График CPU и температуры: в «Графиках» его заменяют строчные графики выше */}
      {!chartsLayout && (
      <div className="surface-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="section-title text-ink">Нагрузка и нагрев</h2>
            <div className="mt-2 flex gap-1" role="group" aria-label="За какое время">
              {HISTORY_RANGES.map(([range, label]) => (
                <button
                  key={range}
                  type="button"
                  aria-pressed={historyRange === range}
                  onClick={() => setHistoryRange(range)}
                  className={`min-h-[40px] px-2.5 text-sm ${historyRange === range ? 'bg-accent font-bold text-on-accent' : 'link-action'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {hasChartData && (
            <div className="flex items-center gap-4 text-xs text-mute">
              {hasCpuSeries && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-4 bg-ink" />
                  процессор, %
                </span>
              )}
              {hasTempSeries && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-4 bg-faint" />
                  нагрев, °C
                </span>
              )}
            </div>
          )}
        </div>

        <div className={chartTooEarly ? 'mt-4' : 'mt-4 h-52 w-full'}>
          {historyQuery.loading ? (
            <SkeletonBlock className="h-full w-full" />
          ) : historyQuery.error ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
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
          ) : !hasChartData ? (
            <p className="text-sm text-mute">{TOO_FEW_POINTS}</p>
          ) : (
            <div
              className="h-full w-full"
              role="img"
              aria-label={`Загрузка процессора в процентах и нагрев в градусах ${HISTORY_RANGES.find(([range]) => range === historyRange)?.[1] ?? ''}`}
            >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={history}
                margin={{top: 8, right: 6, left: -20, bottom: 0}}
              >
                <CartesianGrid stroke={gridColor} vertical={false} />
                <XAxis
                  dataKey="time"
                  tick={{fill: axisColor, fontSize: 12}}
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                  minTickGap={28}
                />
                <YAxis
                  domain={[0, 100]}
                  tick={{fill: axisColor, fontSize: 12}}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--paper)',
                    border: '1px solid var(--ink)',
                    borderRadius: 0,
                    fontSize: 13,
                    color: 'var(--ink)',
                  }}
                  formatter={(value: unknown, name: unknown) => {
                    const label = name === 'cpu' ? 'Процессор' : 'Нагрев';
                    if (typeof value !== 'number') return ['—', label];
                    return [name === 'cpu' ? withUnit(value, '%') : withUnit(value, '°C', 1), label];
                  }}
                />
                {hasCpuSeries && (
                  <Area
                    type="monotone"
                    dataKey="cpu"
                    stroke={chart.ink}
                    strokeWidth={2}
                    fill="none"
                    connectNulls
                    isAnimationActive={false}
                  />
                )}
                {hasTempSeries && (
                  <Area
                    type="monotone"
                    dataKey="temp"
                    stroke={chart.second}
                    strokeWidth={2}
                    fill="none"
                    connectNulls
                    isAnimationActive={false}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>
      )}

      <TopProcesses data={processesQuery.data} loading={processesQuery.loading} error={processesQuery.error} />

      <div className="grid grid-cols-1 gap-x-10 gap-y-10 lg:grid-cols-2">
        {/* Сведения о сервере */}
        <div className="surface-card">
          <h2 className="section-title text-ink">Сервер</h2>

          {s.uptimeSeconds !== null && (
            <p className="mt-3 text-base text-ink">
              Работает без перезагрузки {durationWords(s.uptimeSeconds)}.
            </p>
          )}

          <dl className="mt-3 divide-y divide-rule text-sm">
            {[
              {label: 'Адрес', value: s.ipAddress, mono: true},
              {label: 'Имя', value: s.hostname, mono: true},
              {label: 'Ядро', value: s.kernelVersion, mono: true},
              {label: 'Версия приложения', value: `v${s.appVersion}`, mono: true},
              {label: 'Приложение работает', value: durationWords(s.appUptimeSeconds), mono: false},
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between gap-4 py-3">
                <dt className="text-mute">{row.label}</dt>
                <dd
                  className={`truncate text-right font-medium text-ink  ${
                    row.mono ? 'font-mono-data text-[13px]' : ''
                  }`}
                >
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        {/* Обслуживание и долгие команды */}
        <div className="surface-card flex flex-col justify-between">
          <div>
            <h2 className="section-title text-ink">
              Обслуживание
            </h2>
            <p className="mt-1 text-sm text-mute">
              Каждая команда сначала спросит подтверждение, а потом запишется в журнал.
            </p>
          </div>

          <div className="mt-5 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => openActionSheet('update')}
              className="flex min-h-[52px] w-full items-center justify-between rounded-ui bg-wash px-4 py-3 text-left transition-colors hover:bg-wash-2"
            >
              <span className="flex items-center gap-3">
                <Download className="h-[18px] w-[18px] text-ink" />
                <span className="text-sm font-medium text-ink">
                  Обновить систему
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => openActionSheet('clean')}
              className="flex min-h-[52px] w-full items-center justify-between rounded-ui bg-wash px-4 py-3 text-left transition-colors hover:bg-wash-2"
            >
              <span className="flex items-center gap-3">
                <Trash2 className="h-[18px] w-[18px] text-ink" />
                <span className="text-sm font-medium text-ink">
                  Быстрая очистка
                </span>
              </span>
              {diskFreeGb !== null && (
                <span className="text-xs text-mute tabular-nums">
                  Свободно {withUnit(diskFreeGb, 'ГБ', 1)}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => openActionSheet('cleanDocker')}
              className="flex min-h-[52px] w-full items-center justify-between rounded-ui bg-wash px-4 py-3 text-left transition-colors hover:bg-wash-2"
            >
              <span className="flex items-center gap-3">
                <Trash2 className="h-[18px] w-[18px] text-ink" />
                <span className="text-sm font-medium text-ink">
                  Очистить Docker
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => openActionSheet('cleanDeep')}
              className="flex min-h-[52px] w-full items-center justify-between rounded-ui bg-wash px-4 py-3 text-left transition-colors hover:bg-wash-2"
            >
              <span className="flex items-center gap-3">
                <Trash2 className="h-[18px] w-[18px] text-ink" />
                <span className="text-sm font-medium text-ink">
                  Глубокая очистка
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => openActionSheet('reboot')}
              className="btn flex min-h-[52px] w-full items-center justify-between rounded-ui bg-paper px-4 py-3 text-left"
            >
              <span className="flex items-center gap-3">
                <Power className="h-[18px] w-[18px] text-danger" />
                <span className="text-sm font-bold text-danger">
                  Перезагрузить
                </span>
              </span>
              <span className="text-xs text-mute">нужно удержать 2 секунды</span>
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-x-10 gap-y-10 lg:grid-cols-3">
        {/* Диски */}
        <div className="surface-card">
          <h2 className="section-title text-ink">Диски</h2>
          <div className="mt-3 space-y-3">
            {(disksQuery.data?.volumes ?? []).map((volume) => (
              <div key={volume.mount}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate font-mono-data text-[13px] text-ink">
                    {volume.mount}
                  </span>
                  <span className="shrink-0 text-mute tabular-nums">
                    {auto(volume.usedGb)} из {withUnit(volume.totalGb, 'ГБ', Number.isInteger(volume.totalGb) ? 0 : 1)}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden bg-wash-2">
                  <div
                    className={`h-full ${volume.percent >= 90 ? 'bg-danger' : volume.percent >= 75 ? 'bg-warn' : 'bg-ink'}`}
                    style={{width: `${volume.percent}%`}}
                  />
                </div>
              </div>
            ))}
          </div>
          {(disksQuery.data?.docker.length ?? 0) > 0 && (
            <dl className="mt-4 divide-y divide-rule text-sm">
              {disksQuery.data!.docker.map((item) => (
                <div key={item.title} className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="text-mute">Docker: {item.title.toLowerCase()}</dt>
                  <dd className="text-right font-medium tabular-nums text-ink">
                    {dockerSize(item.size)}
                    {item.reclaimable !== '0B' && (
                      <span className="ml-1.5 text-xs font-normal text-mute">
                        освободится {dockerSize(item.reclaimable)}
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>

        {/* Сеть */}
        <div className="surface-card">
          <h2 className="section-title text-ink">Сеть</h2>
          <dl className="mt-2 divide-y divide-rule text-sm">
            {(networkQuery.data?.interfaces ?? []).map((net) => (
              <div key={net.name} className="py-2.5">
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="font-medium text-ink">
                    {net.name}
                    {net.isDefault && (
                      <span className="ml-1.5 text-xs font-normal text-mute">
                        основной
                      </span>
                    )}
                  </dt>
                  <dd className="font-mono-data text-[13px] text-ink">
                    {net.address}
                  </dd>
                </div>
                <p className="mt-0.5 text-xs text-mute tabular-nums">
                  {net.downKbs !== null && net.upKbs !== null
                    ? `↓ ${auto(net.downKbs)}${NBSP}КБ/с · ↑ ${auto(net.upKbs)}${NBSP}КБ/с · `
                    : ''}
                  всего ↓ {net.receivedGb !== null ? auto(net.receivedGb) : '—'}{NBSP}ГБ · ↑{' '}
                  {net.sentGb !== null ? auto(net.sentGb) : '—'}{NBSP}ГБ
                  {net.wifiSignalDbm !== null
                    ? ` · сигнал ${net.wifiSignalDbm < 0 ? '−' : ''}${auto(Math.abs(net.wifiSignalDbm))}${NBSP}дБм`
                    : ''}
                </p>
              </div>
            ))}
            <div className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="text-mute">До роутера</dt>
              <dd className="text-right font-medium tabular-nums text-ink">
                {networkQuery.data?.gatewayPingMs != null ? `${auto(networkQuery.data.gatewayPingMs)}${NBSP}мс` : 'нет ответа'}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="text-mute">До интернета</dt>
              <dd className="text-right font-medium tabular-nums text-ink">
                {networkQuery.data?.internetPingMs != null ? `${auto(networkQuery.data.internetPingMs)}${NBSP}мс` : 'нет ответа'}
              </dd>
            </div>
          </dl>
        </div>

        {/* Замер производительности */}
        <div className="surface-card flex flex-col">
          <h2 className="section-title text-ink">Производительность</h2>
          {benchQuery.data && benchQuery.data.length > 0 ? (
            <>
              <dl className="mt-2 divide-y divide-rule text-sm">
                {[
                  ['Процессор, одно ядро', `${auto(benchQuery.data[0].cpuMbs)}${NBSP}МБ/с`],
                  ['Память', `${auto(benchQuery.data[0].memoryMbs)}${NBSP}МБ/с`],
                  ['Диск, запись', benchQuery.data[0].diskWriteMbs !== null ? `${auto(benchQuery.data[0].diskWriteMbs)}${NBSP}МБ/с` : '—'],
                  ['Диск, чтение', benchQuery.data[0].diskReadMbs !== null ? `${auto(benchQuery.data[0].diskReadMbs)}${NBSP}МБ/с` : '—'],
                  ['Интернет, загрузка', benchQuery.data[0].downloadMbit !== null ? `${auto(benchQuery.data[0].downloadMbit)}${NBSP}Мбит/с` : '—'],
                  ['Задержка', benchQuery.data[0].pingMs !== null ? `${auto(benchQuery.data[0].pingMs)}${NBSP}мс` : '—'],
                ].map(([label, value]) => (
                  <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
                    <dt className="text-mute">{label}</dt>
                    <dd className="text-right font-medium tabular-nums text-ink">{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-xs text-mute">
                Замер от {formatDateTime(benchQuery.data[0].at)}
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm text-mute">Замеров ещё не было.</p>
          )}
          <button
            type="button"
            onClick={() => openActionSheet('benchmark')}
            className="mt-4 min-h-[44px] rounded-ui bg-wash px-4 text-sm font-medium text-ink transition-colors hover:bg-wash-2"
          >
            Запустить замер
          </button>
        </div>

        {/* Резервные копии */}
        {backupsQuery.data && (
          <div className="surface-card flex flex-col">
            <h2 className="section-title text-ink">Резервные копии</h2>
            {backupsQuery.data.local.length > 0 ? (
              <p className="mt-2 text-sm text-ink">
                Последняя — {formatWhen(backupsQuery.data.local[0].at)},{' '}
                {formatBytes(backupsQuery.data.local[0].sizeBytes)}
              </p>
            ) : (
              <p className="mt-2 text-sm text-mute">На сервере копий нет.</p>
            )}
            <dl className="mt-2 divide-y divide-rule text-sm">
              {(
                [
                  ['На сервере', `${backupsQuery.data.local.length}${NBSP}шт.`],
                  ['В облаке', backupsQuery.data.remote ? `${backupsQuery.data.remote.length}${NBSP}шт.` : 'нет данных'],
                  [
                    'Свежая в облаке',
                    backupsQuery.data.remote?.[0] ? formatWhen(backupsQuery.data.remote[0].at) : '—',
                  ],
                  [
                    'Свободно в облаке',
                    backupsQuery.data.quota
                      ? `${formatBytes(backupsQuery.data.quota.freeBytes)} из ${formatBytes(backupsQuery.data.quota.totalBytes)}`
                      : '—',
                  ],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="text-mute">{label}</dt>
                  <dd className="text-right font-medium tabular-nums text-ink">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-xs text-mute">
              Копия делается сама каждое утро. Восстановление из копии в приложении не предусмотрено.
            </p>
            {backupsQuery.data.canRun && (
              <button
                type="button"
                onClick={() => openActionSheet('backup')}
                className="mt-4 min-h-[44px] rounded-ui bg-wash px-4 text-sm font-medium text-ink transition-colors hover:bg-wash-2"
              >
                Сделать копию сейчас
              </button>
            )}
          </div>
        )}
      </div>

      {/* Порты и соседи по сети — продолжение раздела «Сеть» */}
      <div className="grid grid-cols-1 gap-x-10 gap-y-10 lg:grid-cols-2">
        <OpenPorts />
        <Neighbors />
      </div>

      {/* Оборудование и программы */}
      {inventoryQuery.data && inventoryQuery.data.length > 0 && (
        <div className="surface-card">
          <h2 className="section-title text-ink">Оборудование и программы</h2>
          <div className="mt-2 grid grid-cols-1 gap-x-8 lg:grid-cols-3">
            {inventoryQuery.data.map((section) => (
              <div key={section.title} className="mt-3">
                <h3 className="text-sm font-bold text-ink">
                  {section.title}
                </h3>
                <dl className="mt-1 divide-y divide-rule text-sm">
                  {section.items.map((row, index) => (
                    <div
                      key={`${row.label}-${index}`}
                      className="flex items-baseline justify-between gap-4 py-2.5"
                    >
                      <dt className="shrink-0 text-mute">{row.label}</dt>
                      <dd className="text-right font-medium break-words text-ink">
                        {row.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeConfig && (
        <ConfirmAction
          open={sheetOpen}
          title={activeJob ? (jobTitle ?? activeConfig.logTitle) : activeConfig.title}
          description={activeConfig.description}
          confirmLabel={activeConfig.confirmLabel}
          danger={activeConfig.danger}
          requireHold={activeConfig.requireHold}
          loading={startingJob}
          job={activeJob}
          onConfirm={handleConfirm}
          onClose={() => setSheetOpen(false)}
        />
      )}
    </div>
  );
};

export const systemModule: AppModule = {
  id: 'system',
  title: 'Система',
  icon: Cpu,
  Widget: SystemWidget,
  Screen: SystemScreen,
};
