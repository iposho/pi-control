import {useEffect, useState} from 'react';
import {api} from '../api/client';
import type {RunningTask} from '../api/client';
import {useApp} from '../context/AppContext';
import {durationWords} from '../utils/format';

const EVERY_MS = 15_000;

/**
 * Строка над любым экраном: что сервер делает прямо сейчас.
 * Видна сразу при входе, в том числе для копии, которую запустило расписание.
 */
export function RunningTasks() {
  const {currentRoute, navigateTo} = useApp();
  const [tasks, setTasks] = useState<RunningTask[]>([]);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      api.jobs
        .getRunning()
        .then((list) => {
          if (!alive) return;
          setTasks(list);
          setNow(Date.now());
        })
        // Нет связи или сессии — строку просто не показываем: об этом скажет сам экран.
        .catch(() => alive && setTasks([]));
    };
    load();
    const timer = window.setInterval(load, EVERY_MS);
    document.addEventListener('visibilitychange', load);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [currentRoute]);

  // На «Системе» у задачи из приложения уже есть своя строка с ходом выполнения.
  const shown = tasks.filter((task) => !(currentRoute === 'system' && task.source === 'app'));
  if (shown.length === 0) return null;

  return (
    <div role="status" className="shrink-0 border-b border-rule px-4 py-2.5 text-sm text-ink lg:px-10">
      {shown.map((task) => {
        const seconds = Math.max(0, Math.round((now - new Date(task.startedAt).getTime()) / 1000));
        return (
          <p key={task.id} className="[overflow-wrap:anywhere]">
            <span className="font-medium">Сейчас идёт {task.title}</span>
            {task.source === 'schedule' ? ' по расписанию' : ''}
            {seconds >= 60 ? `, уже ${durationWords(seconds)}` : ''}
            {task.source === 'app' && task.message ? <span className="text-mute">&nbsp;— {task.message}</span> : null}
            {currentRoute !== 'system' && (
              <>
                {'. '}
                <a
                  href="#/system"
                  onClick={(event) => {
                    event.preventDefault();
                    navigateTo('system');
                  }}
                  className="underline underline-offset-4"
                >
                  Открыть «Систему»
                </a>
              </>
            )}
          </p>
        );
      })}
    </div>
  );
}
