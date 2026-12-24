import React, {useEffect, useMemo, useState} from 'react';
import {RefreshCw, Thermometer} from 'lucide-react';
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
  formatTimeShort,
  type AirQualityLevel,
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
import {chartColors} from '../../utils/chart';

type MetricKey = 'temperature' | 'humidity' | 'pressure' | 'co2' | 'pm25' | 'pm10';

const ALL_METRICS: {
  key: MetricKey;
  label: string;
  shortLabel: string;
  unit: string;
}[] = [
  {key: 'temperature', label: 'Температура', shortLabel: 'Температура', unit: '°C'},
  {key: 'humidity', label: 'Влажность', shortLabel: 'Влажность', unit: '%'},
  {key: 'pressure', label: 'Давление', shortLabel: 'Давление', unit: 'мм рт. ст.'},
  {key: 'co2', label: 'CO₂', shortLabel: 'CO₂', unit: 'ppm'},
  {key: 'pm25', label: 'PM2.5', shortLabel: 'PM2.5', unit: 'мкг/м³'},
  {key: 'pm10', label: 'PM10', shortLabel: 'PM10', unit: 'мкг/м³'},
];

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
                  {primary.temperature.toFixed(1)}
                  <span className="ml-0.5 text-base font-medium text-faint">°C</span>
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
                  {primary.co2}
                  <span className="ml-1 text-xs font-normal text-faint">ppm</span>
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
              ? `${sensor.co2} ppm`
              : sensor.pm25 !== null
                ? `PM2.5 ${sensor.pm25.toFixed(1)}`
                : null;

          return (
            <div key={sensor.id} className="flex items-center justify-between gap-2">
              <span className="text-mute">{sensor.name}</span>
              <span className="flex items-center gap-2 text-mute">
                <span className="font-medium text-ink">
                  {sensor.temperature !== null ? `${sensor.temperature.toFixed(1)}°` : '—'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{sensor.humidity !== null ? `${sensor.humidity}%` : '—'}</span>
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

const ClimateScreen: React.FC = () => {
  const {resolvedTheme} = useApp();
  const sensorsQuery = useApiQuery('climate_sensors', api.climate.getSensors);
  const [selectedId, setSelectedId] = useState<ClimateSensor['id']>('apartment');
  const [selectedMetric, setSelectedMetric] = useState<MetricKey>('temperature');

  const historyQuery = useApiQuery(
    `climate_history_${selectedId}`,
    () => api.climate.getHistory(selectedId),
    {autoRefresh: false}
  );

  const activeSensor = useMemo(() => {
    const list = sensorsQuery.data ?? [];
    return list.find((s) => s.id === selectedId) ?? list[0] ?? null;
  }, [sensorsQuery.data, selectedId]);

  const availableMetrics = useMemo(() => {
    if (!activeSensor) return [];
    return ALL_METRICS.filter((m) => activeSensor[m.key] !== null);
  }, [activeSensor]);

  useEffect(() => {
    if (
      availableMetrics.length > 0 &&
      !availableMetrics.some((m) => m.key === selectedMetric)
    ) {
      setSelectedMetric(availableMetrics[0].key);
    }
  }, [availableMetrics, selectedMetric]);

  if (sensorsQuery.loading) return <ScreenSkeleton />;
  if (sensorsQuery.error || !sensorsQuery.data) {
    return (
      <ErrorState
        message={sensorsQuery.error ?? 'Не удалось загрузить показания датчиков'}
        onRetry={() => void sensorsQuery.refetch()}
      />
    );
  }
  if (!activeSensor || sensorsQuery.data.length === 0) {
    return (
      <EmptyState
        title="Нет активных датчиков"
        description="Добавьте датчики климата в конфигурацию Raspberry Pi."
      />
    );
  }

  const tone = activeSensor.airQuality ? airQualityTone(activeSensor.airQuality) : null;
  const activeMetricMeta =
    availableMetrics.find((m) => m.key === selectedMetric) ?? availableMetrics[0] ?? null;

  const isDark = resolvedTheme === 'dark';
  const chart = chartColors(isDark);
  const gridColor = chart.grid;
  const axisColor = chart.axis;

  const co2Color =
    activeSensor.co2 === null
      ? 'text-faint '
      : activeSensor.co2 >= 1100
        ? 'text-danger '
        : activeSensor.co2 >= 800
          ? 'text-warn '
          : 'text-mute';

  const pm25Color =
    activeSensor.pm25 === null
      ? 'text-faint '
      : activeSensor.pm25 >= 35
        ? 'text-danger '
        : activeSensor.pm25 >= 15
          ? 'text-warn '
          : 'text-mute';

  const metricTiles: {
    label: string;
    value: string;
    unit?: string;
    colorClass?: string;
    isMissing: boolean;
  }[] = [
    {
      label: 'Температура',
      value: activeSensor.temperature !== null ? activeSensor.temperature.toFixed(1) : '—',
      unit: activeSensor.temperature !== null ? '°C' : undefined,
      isMissing: activeSensor.temperature === null,
    },
    {
      label: 'Влажность',
      value: activeSensor.humidity !== null ? String(activeSensor.humidity) : '—',
      unit: activeSensor.humidity !== null ? '%' : undefined,
      isMissing: activeSensor.humidity === null,
    },
    {
      label: 'Давление',
      value: activeSensor.pressure !== null ? String(activeSensor.pressure) : '—',
      unit: activeSensor.pressure !== null ? 'мм рт. ст.' : undefined,
      isMissing: activeSensor.pressure === null,
    },
    {
      label: 'CO₂',
      value: activeSensor.co2 !== null ? String(activeSensor.co2) : '—',
      unit: activeSensor.co2 !== null ? 'ppm' : undefined,
      colorClass: co2Color,
      isMissing: activeSensor.co2 === null,
    },
    {
      label: 'PM2.5',
      value: activeSensor.pm25 !== null ? activeSensor.pm25.toFixed(1) : '—',
      unit: activeSensor.pm25 !== null ? 'мкг/м³' : undefined,
      colorClass: pm25Color,
      isMissing: activeSensor.pm25 === null,
    },
    {
      label: 'PM10',
      value: activeSensor.pm10 !== null ? activeSensor.pm10.toFixed(1) : '—',
      unit: activeSensor.pm10 !== null ? 'мкг/м³' : undefined,
      isMissing: activeSensor.pm10 === null,
    },
  ];

  const history = historyQuery.data ?? [];
  const hasSelectedSeries =
    activeMetricMeta !== null && history.some((p) => p[activeMetricMeta.key] !== null);

  return (
    <div className="space-y-10">
      {/* Переключатель датчиков */}
      <div className="flex flex-wrap gap-1">
        {sensorsQuery.data.map((sensor) => {
          const active = sensor.id === activeSensor.id;
          return (
            <button
              key={sensor.id}
              type="button"
              onClick={() => setSelectedId(sensor.id)}
              aria-pressed={active}
              className={`min-h-[40px] px-3 text-base whitespace-nowrap ${
                active ? 'bg-accent font-bold text-on-accent' : 'link-action'
              }`}
            >
              {sensor.name}
            </button>
          );
        })}
      </div>

      {/* Карточка выбранного датчика */}
      <div className="surface-card">
        {tone && activeSensor.airQualityLabel ? (
          <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="text-xs text-mute">
                Качество воздуха · {activeSensor.name}
              </p>
              <p className={`mt-1 text-xl font-bold ${tone.text}`}>
                {activeSensor.airQualityLabel}
              </p>
            </div>
            <p className="text-xs text-mute">{tone.summary}</p>
          </div>
        ) : (
          <div className="mb-4">
            <h2 className="section-title text-ink">
              {activeSensor.name}
            </h2>
          </div>
        )}

        <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3">
          {metricTiles.map((tile) => (
            <div key={tile.label} className="border-t border-rule pt-2">
              <p className="text-xs text-mute">{tile.label}</p>
              <p
                className={`mt-1.5 text-[26px] font-bold leading-none tracking-tight tabular-nums ${
                  tile.isMissing
                    ? 'text-faint '
                    : tile.colorClass ?? 'text-ink '
                }`}
              >
                {tile.value}
                {tile.unit && (
                  <span className="ml-1 text-xs font-normal text-faint">
                    {tile.unit}
                  </span>
                )}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Суточный график (переключатель показывает только доступные у датчика показатели) */}
      {activeMetricMeta && (
        <div className="surface-card">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="section-title text-ink">
                График за 24 часа
              </h2>
              <p className="mt-0.5 text-xs text-mute">
                {activeSensor.name} · {activeMetricMeta.label} ({activeMetricMeta.unit})
              </p>
            </div>

            <div className="flex flex-wrap gap-1">
              {availableMetrics.map((m) => {
                const active = m.key === activeMetricMeta.key;
                return (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => setSelectedMetric(m.key)}
                    aria-pressed={active}
                    className={`min-h-[40px] px-3 text-sm whitespace-nowrap ${
                      active ? 'bg-accent font-bold text-on-accent' : 'link-action'
                    }`}
                  >
                    {m.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 h-56 w-full">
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
              <div className="surface-elevated flex h-full items-center justify-center rounded-ui text-xs text-mute">
                Нет данных для выбранного показателя
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={history}
                  margin={{top: 8, right: 6, left: -12, bottom: 0}}
                >
                  <CartesianGrid stroke={gridColor} vertical={false} />
                  <XAxis
                    dataKey="time"
                    tick={{fill: axisColor, fontSize: 12}}
                    axisLine={false}
                    tickLine={false}
                    interval={4}
                  />
                  <YAxis
                    tick={{fill: axisColor, fontSize: 12}}
                    axisLine={false}
                    tickLine={false}
                    domain={['auto', 'auto']}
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
                      value !== null && value !== undefined
                        ? `${value} ${activeMetricMeta.unit}`
                        : '—',
                      activeMetricMeta.label,
                    ]}
                  />
                  <Area
                    type="monotone"
                    dataKey={activeMetricMeta.key}
                    stroke={chart.ink}
                    strokeWidth={2.2}
                    fill="none"
                    connectNulls
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      )}

      {/* Сравнение всех датчиков */}
      <div className="surface-card">
        <h2 className="section-title text-ink">
          Все датчики
        </h2>
        <div className="mt-3 divide-y divide-rule">
          {sensorsQuery.data.map((sensor) => {
            const sTone = sensor.airQuality ? airQualityTone(sensor.airQuality) : null;
            const selected = sensor.id === activeSensor.id;
            const secondaryParts: string[] = [];
            if (sensor.humidity !== null) secondaryParts.push(`${sensor.humidity}%`);
            if (sensor.pressure !== null) secondaryParts.push(`${sensor.pressure} мм рт. ст.`);
            if (sensor.co2 !== null) secondaryParts.push(`${sensor.co2} ppm`);
            if (sensor.pm25 !== null) secondaryParts.push(`PM2.5 ${sensor.pm25.toFixed(1)}`);

            return (
              <button
                key={sensor.id}
                type="button"
                onClick={() => setSelectedId(sensor.id)}
                className="flex min-h-[58px] w-full items-center justify-between gap-3 py-3 text-left transition-opacity hover:opacity-90"
              >
                <div className="min-w-0">
                  <p
                    className={`text-sm font-bold ${
                      selected
                        ? 'text-link '
                        : 'text-ink '
                    }`}
                  >
                    {sensor.name}
                  </p>
                  {sTone && sensor.airQualityLabel && (
                    <p className={`mt-0.5 text-xs ${sTone.text}`}>
                      {sensor.airQualityLabel}
                    </p>
                  )}
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <p className="text-base font-bold text-ink">
                    {sensor.temperature !== null ? `${sensor.temperature.toFixed(1)}°C` : '—'}
                  </p>
                  <p className="text-xs text-mute">
                    {secondaryParts.length > 0 ? secondaryParts.join(' · ') : '—'}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export const climateModule: AppModule = {
  id: 'climate',
  title: 'Климат',
  icon: Thermometer,
  Widget: ClimateWidget,
  Screen: ClimateScreen,
};
