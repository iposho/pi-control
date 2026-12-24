import React, {useEffect, useState} from 'react';
import {api, type NetworkNeighbor, type SpeedState} from '../../api/client';
import {Sparkline} from '../../components/Sparkline';
import {useApp} from '../../context/AppContext';
import {useAuth} from '../../context/AuthContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import {formatWhen, num, plural} from '../../utils/format';

import {averageDownload, neighborName} from './network-words';

const GREY_LINE = 'mt-3 text-sm text-mute';

/** «Устройства в сети»: кого сервер видел рядом, кто из них новый; сеть не сканируется. */
export const Neighbors: React.FC = () => {
  const {showToast} = useApp();
  const {state: auth} = useAuth();
  const canEdit = auth.status === 'signedIn' && auth.user.role === 'superuser';
  const query = useApiQuery('system_neighbors', api.system.getNeighbors);
  const devices = query.data ?? [];
  const fresh = devices.filter((device) => device.isNew);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const save = async (id: string) => {
    try {
      await api.system.renameNeighbor(id, draft);
      setEditing(null);
      await query.refetch();
    } catch (error) {
      showToast({title: 'Имя не сохранено', description: error instanceof Error ? error.message : undefined, variant: 'error'});
    }
  };

  return (
    <div className="surface-card min-w-0">
      <h2 className="section-title text-ink">Устройства в сети</h2>
      {!query.data ? (
        <p className={GREY_LINE}>{query.loading ? 'Смотрим, кто рядом…' : query.error ?? 'Не удалось получить список устройств.'}</p>
      ) : devices.length === 0 ? (
        <p className={GREY_LINE}>Сервер пока ни с кем в сети не общался.</p>
      ) : (
        <>
          <p className={GREY_LINE}>
            {fresh.length > 0 ? (
              <span className="font-bold text-warn">
                {plural(fresh.length, 'Появилось', 'Появились', 'Появилось')} {fresh.length}{' '}
                {plural(fresh.length, 'новое устройство', 'новых устройства', 'новых устройств')}.{' '}
              </span>
            ) : null}
            Дайте устройству имя — и оно перестанет считаться новым.
          </p>
          <table className="mt-2 w-full table-fixed text-sm">
            <thead className="text-xs text-mute">
              <tr>
                <th className="py-1.5 text-left font-normal">Имя или адрес</th>
                <th className="w-28 py-1.5 text-right font-normal">Состояние</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule border-t border-rule">
              {devices.map((device) => {
                const name = neighborName(device);
                return (
                  <tr key={device.address}>
                    <td className="py-2.5 pr-2 break-words text-ink">
                      {editing === device.id && device.id ? (
                        <form
                          className="flex flex-wrap items-center gap-2"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void save(device.id as string);
                          }}
                        >
                          <input
                            autoFocus
                            value={draft}
                            maxLength={40}
                            onChange={(event) => setDraft(event.target.value)}
                            aria-label={`Имя устройства ${device.address}`}
                            placeholder="Например, телефон на кухне"
                            className="min-h-[40px] min-w-0 flex-1 rounded-ui border border-rule bg-paper px-2 text-sm text-ink outline-none focus:border-ink"
                          />
                          <button type="submit" className="link-action min-h-[40px]">Сохранить</button>
                          <button type="button" onClick={() => setEditing(null)} className="link-action min-h-[40px] text-mute">Отмена</button>
                        </form>
                      ) : (
                        <>
                          {name ?? <span className="font-mono-data text-[13px]">{device.address}</span>}
                          {device.isNew && <span className="ml-2 text-xs font-bold text-warn">новое</span>}
                          {name && <span className="font-mono-data block text-[13px] text-mute">{device.address}</span>}
                          {device.firstSeenAt && device.isNew && (
                            <span className="block text-xs text-mute">впервые {formatWhen(device.firstSeenAt)}</span>
                          )}
                          {canEdit && device.id && (
                            <button
                              type="button"
                              onClick={() => {
                                setDraft(device.label ?? '');
                                setEditing(device.id);
                              }}
                              className="link-action mt-0.5 block min-h-[32px] text-xs"
                            >
                              {device.label ? 'Переименовать' : 'Дать имя'}
                            </button>
                          )}
                        </>
                      )}
                    </td>
                    <td className="py-2.5 text-right align-top text-mute">{device.state === 'reachable' ? 'на связи' : 'был недавно'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
};

/** «Скорость интернета»: замеры по расписанию и по кнопке, с историей. */
export const InternetSpeed: React.FC = () => {
  const {showToast} = useApp();
  const {state: auth} = useAuth();
  const canEdit = auth.status === 'signedIn' && auth.user.role === 'superuser';
  const query = useApiQuery('system_speed', api.system.getSpeed);
  const [state, setState] = useState<SpeedState | null>(null);
  const data = state ?? query.data ?? null;

  // Пока идёт замер, спрашиваем сервер каждые пять секунд.
  useEffect(() => {
    if (!data?.running) return;
    const timer = window.setInterval(() => void api.system.getSpeed().then(setState, () => {}), 5000);
    return () => window.clearInterval(timer);
  }, [data?.running]);

  const act = async (call: () => Promise<SpeedState>) => {
    try {
      setState(await call());
    } catch (error) {
      showToast({title: 'Не получилось', description: error instanceof Error ? error.message : undefined, variant: 'error'});
    }
  };

  const last = data?.results[0] ?? null;
  const average = data ? averageDownload(data.results) : null;
  return (
    <div className="surface-card min-w-0">
      <h2 className="section-title text-ink">Скорость интернета</h2>
      {!data ? (
        <p className={GREY_LINE}>{query.loading ? 'Загрузка…' : query.error ?? 'Нет данных.'}</p>
      ) : (
        <>
          {last ? (
            <>
              <p className="figure mt-2 text-ink">
                {num(last.downloadMbit, 1)}
                <span className="figure-unit">Мбит/с</span>
              </p>
              <p className="mt-1 text-sm text-mute">
                Загрузка {formatWhen(last.at)}
                {last.uploadMbit !== null ? `, отдача ${num(last.uploadMbit, 1)}\u00a0Мбит/с` : ''}
                {last.pingMs !== null ? `, задержка ${last.pingMs}\u00a0мс` : ''}.
                {average !== null && data.results.length > 1 ? ` В среднем по ${data.results.length} замерам — ${num(average, 1)}\u00a0Мбит/с.` : ''}
              </p>
              {data.results.length > 1 && (
                <Sparkline
                  className="mt-3"
                  values={[...data.results].reverse().map((result) => result.downloadMbit)}
                  width={320}
                  height={44}
                  label={`Скорость загрузки по ${data.results.length} замерам`}
                />
              )}
            </>
          ) : (
            <p className={GREY_LINE}>Замеров ещё не было.</p>
          )}
          {data.lastError && <p className="mt-2 text-sm text-danger">{data.lastError}</p>}
          <p className={GREY_LINE}>
            {data.enabled
              ? `По расписанию — раз в ${data.everyHours} часов. Один замер тратит около 100 МБ трафика.`
              : 'По расписанию не измеряется.'}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
            <button type="button" disabled={data.running} onClick={() => void act(api.system.runSpeed)} className="min-h-[44px] rounded-ui bg-wash px-4 text-sm font-medium text-ink transition-colors hover:bg-wash-2 disabled:opacity-50">
              {data.running ? 'Измеряю, до двух минут…' : 'Измерить сейчас'}
            </button>
            {canEdit && (
              <button type="button" onClick={() => void act(() => api.system.setSpeedSchedule(!data.enabled))} className="link-action min-h-[44px]">
                {data.enabled ? 'Выключить расписание' : 'Включить расписание'}
              </button>
            )}
          </div>
          {data.results.length > 1 && (
            <table className="mt-4 w-full text-sm tabular-nums">
              <thead className="text-xs text-mute">
                <tr className="border-b border-rule text-left">
                  <th className="py-1.5 font-normal">Когда</th>
                  <th className="py-1.5 text-right font-normal">Загрузка</th>
                  <th className="py-1.5 text-right font-normal">Отдача</th>
                  <th className="py-1.5 text-right font-normal">Задержка</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {data.results.slice(0, 8).map((result) => (
                  <tr key={result.at}>
                    <td className="py-2 text-mute">{formatWhen(result.at)}</td>
                    <td className="py-2 text-right font-bold text-ink">{num(result.downloadMbit, 1)}</td>
                    <td className="py-2 text-right text-ink">{result.uploadMbit === null ? '—' : num(result.uploadMbit, 1)}</td>
                    <td className="py-2 text-right text-ink">{result.pingMs === null ? '—' : `${result.pingMs}\u00a0мс`}</td>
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
