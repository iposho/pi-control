import React from 'react';
import {Activity} from 'lucide-react';
import {api, type ServiceMonitor} from '../../api/client';
import {ErrorState, ScreenSkeleton, WidgetSkeleton} from '../../components/States';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';
import {formatWhen, num, plural, withUnit} from '../../utils/format';

const STATUS_LABEL: Record<ServiceMonitor['status'], string> = {
  up: 'Работает',
  down: 'Не отвечает',
  pending: 'Проверяется',
  maintenance: 'На обслуживании',
  paused: 'Проверка выключена',
  unknown: 'Ещё не проверялся',
};

const TYPE_LABEL: Record<string, string> = {
  http: 'сайт',
  port: 'порт',
  ping: 'проверка связи',
  docker: 'контейнер',
  dns: 'DNS',
  keyword: 'сайт, по слову',
  'json-query': 'сайт, по ответу',
  push: 'сам сообщает',
  mqtt: 'MQTT',
};

// 100 % пишем без дробной части, 99,9 % — с ней.
const percent = (value: number) => {
  const rounded = Math.round(value * 10) / 10;
  return withUnit(rounded, '%', Number.isInteger(rounded) ? 0 : 1);
};

/** Итог одной фразой: всё ли работает. */
export function servicesSummary(monitors: ServiceMonitor[]): {text: string; down: number} {
  const watched = monitors.filter((monitor) => monitor.status !== 'paused');
  const down = watched.filter((monitor) => monitor.status === 'down').length;
  if (watched.length === 0) return {text: 'Нет сервисов', down: 0};
  if (down > 0) return {text: `Не ${plural(down, 'отвечает', 'отвечают', 'отвечают')} ${num(down)} из ${num(watched.length)}`, down};
  return {text: watched.length === 1 ? 'Отвечает' : `Отвечают все ${num(watched.length)}`, down: 0};
}

const NotConfigured: React.FC = () => (
  <p className="max-w-xl text-base text-mute">
    Uptime Kuma не подключён. Чтобы раздел заработал, укажите серверу файл его базы: строка{' '}
    <code className="font-mono-data text-ink">UPTIME_KUMA_DB=…/kuma.db</code> в файле <code className="font-mono-data text-ink">.env</code>.
  </p>
);

const ServicesWidget: React.FC = () => {
  const {data, loading, error, refetch} = useApiQuery('services', api.services.get);
  if (loading) return <WidgetSkeleton />;
  if (error || !data) return <ErrorState compact message={error ?? 'Нет данных'} onRetry={() => void refetch()} />;
  const summary = servicesSummary(data.monitors);
  return (
    <div className="surface-card">
      <div className="flex items-center gap-2.5">
        <Activity className="h-[18px] w-[18px]" />
        <span className="text-base font-bold text-ink">Сервисы</span>
      </div>
      <p className={`mt-3 text-2xl font-bold ${summary.down > 0 ? 'text-danger' : 'text-ink'}`}>
        {data.configured ? summary.text : 'Не подключено'}
      </p>
    </div>
  );
};

const ServicesScreen: React.FC = () => {
  const {data, loading, error, refetch} = useApiQuery('services', api.services.get);
  if (loading) return <ScreenSkeleton />;
  if (error || !data) return <ErrorState message={error ?? 'Нет данных'} onRetry={() => void refetch()} />;
  if (!data.configured) return <NotConfigured />;

  // Сервисов нет — нет и цифры: одна серая фраза о том, откуда они возьмутся.
  if (data.monitors.length === 0) {
    return (
      <p className="max-w-xl text-base text-mute">
        В Uptime Kuma пока нет ни одного сервиса. Добавьте их там — и они появятся здесь.
      </p>
    );
  }

  const summary = servicesSummary(data.monitors);
  const downNames = data.monitors.filter((monitor) => monitor.status === 'down').map((monitor) => monitor.name);
  const paused = data.monitors.filter((monitor) => monitor.status === 'paused').length;
  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h2 className={`figure ${summary.down > 0 ? 'text-danger' : 'text-ink'}`}>{summary.text}</h2>
        {/* Вывод словами: кто именно молчит. Когда всё в порядке, добавить нечего. */}
        {downNames.length > 0 && (
          <p className="mt-3 text-base text-ink">
            {downNames.length === 1 ? 'Молчит' : 'Молчат'} <b>{downNames.join(', ')}</b>.
          </p>
        )}
        {paused > 0 && (
          <p className="mt-2 text-sm text-mute">
            {paused === 1 ? 'Один сервис не проверяется' : `Не проверяются: ${num(paused)}`} — проверка выключена в Uptime Kuma.
          </p>
        )}
      </div>

      {data.monitors.length > 0 && (
        <ul className="border-t border-ink">
          {data.monitors.map((monitor) => {
            const isDown = monitor.status === 'down';
            const details = [
              TYPE_LABEL[monitor.type] ?? monitor.type,
              monitor.pingMs !== null && monitor.status === 'up' ? `ответ за ${withUnit(Math.round(monitor.pingMs), 'мс')}` : null,
              monitor.uptimeDay !== null ? `за сутки ${percent(monitor.uptimeDay)}` : null,
              monitor.checkedAt ? `проверен ${formatWhen(monitor.checkedAt)}` : null,
            ].filter(Boolean);
            return (
              <li key={monitor.id} className="border-b border-rule py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <h3 className="min-w-0 truncate text-base font-bold text-ink">{monitor.name}</h3>
                  {/* Норму не подписываем: видно только то, что требует внимания. */}
                  {monitor.status !== 'up' && (
                    <span className={`shrink-0 text-sm ${isDown ? 'font-bold text-danger' : 'text-mute'}`}>
                      {STATUS_LABEL[monitor.status]}
                    </span>
                  )}
                </div>
                {/* Ответ сервиса — строка из журнала проверок, поэтому моноширинно и как есть. */}
                {isDown && monitor.message && (
                  <p className="font-mono-data mt-0.5 text-sm break-words text-danger">{monitor.message}</p>
                )}
                <p className="mt-0.5 text-xs text-mute tabular-nums">{details.join(' · ')}</p>
              </li>
            );
          })}
        </ul>
      )}

      <p className="text-sm text-mute">
        Данные из Uptime Kuma: он проверяет сервисы сам, а здесь показано, что у него получилось. Список
        сервисов и правила проверки настраиваются в нём.
      </p>
    </div>
  );
};

export const servicesModule: AppModule = {
  id: 'services',
  title: 'Сервисы',
  icon: Activity,
  Widget: ServicesWidget,
  Screen: ServicesScreen,
};
