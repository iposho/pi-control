import React from 'react';
import {useApp} from '../context/AppContext';
import type {AppModule} from '../types/module';

const Row: React.FC<{title: string; note?: string; onClick: () => void}> = ({title, note, onClick}) => (
  <li>
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-[52px] w-full flex-col justify-center py-1.5 text-left"
    >
      <span className="link text-xl leading-tight font-bold">{title}</span>
      {note && <span className="mt-0.5 text-sm text-mute">{note}</span>}
    </button>
  </li>
);

/** Чем занят раздел — одной строкой, чтобы не открывать его наугад. */
const MODULE_NOTES: Record<string, string> = {
  docker: 'Контейнеры: запустить, остановить, посмотреть журнал',
  media: 'Что играет и громкость',
  birdfeeder: 'Кто прилетал и когда',
  energy: 'Сколько сервер тратит электричества и денег',
  daily: 'Погода и курсы валют',
  devices: 'Телевизор и телефон: включены ли и что с ними',
  downloads: 'Видео и звук по ссылке',
  assistant: 'Спросить о сервере или поручить задачу',
};

export const MoreScreen: React.FC<{overflowModules: AppModule[]}> = ({overflowModules}) => {
  const {navigateTo, actionLog} = useApp();

  return (
    <div className="space-y-8">
      {overflowModules.length > 0 && (
        <ul>
          {overflowModules.map((mod) => (
            <Row
              key={mod.id}
              title={mod.title}
              note={MODULE_NOTES[mod.id]}
              onClick={() => navigateTo(mod.id)}
            />
          ))}
        </ul>
      )}

      <ul className="surface-card">
        <Row
          title="Журнал"
          note={
            actionLog.length > 0
              ? `Что и когда делали с сервером — записей: ${actionLog.length}`
              : 'Что и когда делали с сервером'
          }
          onClick={() => navigateTo('log')}
        />
        <Row
          title="Настройки"
          note="Тема, обновление данных, уведомления"
          onClick={() => navigateTo('settings')}
        />
      </ul>
    </div>
  );
};
