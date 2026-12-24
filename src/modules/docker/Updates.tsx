import React, {useEffect, useRef, useState} from 'react';
import {api, type ContainerUpdate, type ContainerUpdates, type JobInfo} from '../../api/client';
import {ConfirmAction} from '../../components/ConfirmAction';
import {useApp} from '../../context/AppContext';
import {useAuth} from '../../context/AuthContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import {formatWhen} from '../../utils/format';
import {updatesSummary, versionLine} from './update-words';

/** «Обновления»: у каких контейнеров вышла новая версия образа, и кнопка обновить с откатом. */
export const UpdatesSection: React.FC<{onChanged: () => void}> = ({onChanged}) => {
  const {showToast, logAction, updateActionLog} = useApp();
  const {state: auth} = useAuth();
  const superuser = auth.status === 'signedIn' && auth.user.role === 'superuser';
  const query = useApiQuery('docker_updates', api.docker.updates);
  const [fresh, setFresh] = useState<ContainerUpdates | null>(null);
  const [job, setJob] = useState<JobInfo | null>(null);
  const [confirming, setConfirming] = useState<ContainerUpdate | null>(null);
  const [showAll, setShowAll] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  const data = fresh ?? query.data ?? null;

  // Пока сервер спрашивает реестры, заглядываем каждые пять секунд.
  useEffect(() => {
    if (!data?.checking) return;
    const timer = window.setInterval(() => void api.docker.updates().then((next) => alive.current && setFresh(next), () => {}), 5000);
    return () => window.clearInterval(timer);
  }, [data?.checking]);

  const check = async () => {
    try {
      setFresh(await api.docker.checkUpdates());
    } catch (error) {
      showToast({title: 'Проверка не началась', description: error instanceof Error ? error.message : undefined, variant: 'error'});
    }
  };

  const update = async (item: ContainerUpdate) => {
    setConfirming(null);
    const title = `Обновление ${item.container}`;
    const logId = logAction({action: title, module: 'Docker', status: 'running', result: 'Запускаю...'});
    try {
      const {jobId} = await api.docker.update(item.container);
      for (;;) {
        const info = await api.jobs.get(jobId);
        if (!alive.current) return;
        setJob(info);
        if (info.status === 'done' || info.status === 'failed') {
          updateActionLog(logId, {status: info.status === 'done' ? 'success' : 'error', result: info.message});
          showToast({title: info.status === 'done' ? 'Контейнер обновлён' : 'Обновление не получилось', description: info.message, variant: info.status === 'done' ? 'success' : 'error'});
          break;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 2500));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось запустить';
      updateActionLog(logId, {status: 'error', result: message});
      showToast({title: 'Обновление не началось', description: message, variant: 'error'});
    }
    setJob(null);
    onChanged();
    void api.docker.updates().then((next) => alive.current && setFresh(next), () => {});
  };

  const items = data?.items ?? [];
  const available = items.filter((item) => item.state === 'available');
  const rest = items.filter((item) => item.state !== 'available');

  const row = (item: ContainerUpdate) => (
    <li key={item.container} className="border-b border-rule py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <p className={`font-mono-data text-base ${item.state === 'available' ? 'font-bold text-ink' : 'text-ink'}`}>{item.container}</p>
        <span className="font-mono-data min-w-0 text-xs break-all text-mute">{item.image}</span>
      </div>
      {item.state === 'available' ? (
        <p className="mt-0.5 text-sm text-ink">
          Стоит: {versionLine(item.currentVersion, item.currentCreated)}. Вышла: <b>{versionLine(item.newVersion, item.newCreated)}</b>.
        </p>
      ) : (
        item.currentCreated && <p className="mt-0.5 text-sm text-mute">Стоит: {versionLine(item.currentVersion, item.currentCreated)}.</p>
      )}
      <p className="mt-0.5 text-sm text-mute">{item.note}</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-5 text-sm">
        {item.changesUrl && (
          <a href={item.changesUrl} target="_blank" rel="noreferrer" className="link inline-flex min-h-[44px] items-center">
            Что изменилось
          </a>
        )}
        {item.state === 'available' && item.canUpdate && superuser && (
          <button type="button" disabled={job !== null} onClick={() => setConfirming(item)} className="btn min-h-[44px] rounded-ui bg-wash px-4 font-medium text-ink disabled:opacity-50">
            Обновить
          </button>
        )}
      </div>
    </li>
  );

  return (
    <section className="surface-card max-w-3xl">
      <h2 className="section-title text-ink">Обновления образов</h2>
      {!data ? (
        <p className="mt-2 text-sm text-mute">{query.loading ? 'Загрузка…' : query.error ?? 'Нет данных.'}</p>
      ) : (
        <>
          <p className="mt-1 text-base text-ink">
            {data.checkedAt ? updatesSummary(items) : 'Реестры ещё не спрашивали.'}
          </p>
          <p className="mt-1 text-sm text-mute">
            {data.checking
              ? 'Спрашиваю реестры — около минуты…'
              : data.checkedAt
                ? `Проверено ${formatWhen(data.checkedAt)}. Сама проверка идёт раз в сутки.`
                : 'Проверка сравнивает ваши образы с реестром, ничего не скачивая.'}{' '}
            {!data.checking && (
              <button type="button" onClick={() => void check()} className="link-action min-h-[44px]">
                Проверить сейчас
              </button>
            )}
          </p>
          {job && (
            <p role="status" className="mt-2 text-sm font-bold text-ink">
              {job.message}
            </p>
          )}
          {available.length > 0 && <ul className="mt-2 border-t border-ink">{available.map(row)}</ul>}
          {rest.length > 0 && (
            <>
              <button type="button" aria-expanded={showAll} onClick={() => setShowAll((value) => !value)} className="link-action mt-1 min-h-[44px] text-sm">
                {showAll ? 'скрыть остальные' : `показать остальные ${rest.length}`}
              </button>
              {showAll && <ul className="border-t border-ink">{rest.map(row)}</ul>}
            </>
          )}
        </>
      )}

      <ConfirmAction
        open={confirming !== null}
        title={`Обновить ${confirming?.container ?? ''}?`}
        description="Новый образ скачается, контейнер пересоздастся и на минуту-две будет недоступен. Если новая версия не поднимется, вернётся прежняя. Данные в томах не трогаются, но откат не отменяет изменений, которые новая версия успела внести в свои данные."
        confirmLabel="Обновить"
        onConfirm={() => {
          if (confirming) void update(confirming);
        }}
        onClose={() => setConfirming(null)}
      />
    </section>
  );
};
