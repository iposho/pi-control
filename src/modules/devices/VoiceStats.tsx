import React from 'react';
import {api} from '../../api/client';
import {formatDateTime, formatTimeShort} from '../../api/client';
import {useApiQuery} from '../../hooks/useApiQuery';

const muted = 'text-mute ';

/** Что чаще всего просили и что не распозналось — по логам голосового спутника. */
export const VoiceStatsCard: React.FC = () => {
  const {data, loading} = useApiQuery('voice_stats', () => api.stats.getVoice(7));
  if (loading || !data) return null;
  if (!data.available && data.totals.attempts === 0) return null;
  const {totals} = data;
  const successShare = totals.attempts > 0 ? Math.round((totals.successful / totals.attempts) * 100) : 0;

  return (
    <div className="surface-card lg:col-span-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="section-title text-ink">Голосовой ассистент за неделю</h2>
        {data.lastEventAt && <p className={`text-xs ${muted}`}>последняя команда {formatDateTime(data.lastEventAt)}</p>}
      </div>

      {totals.attempts === 0 ? (
        <p className={`mt-2 text-sm ${muted}`}>За неделю голосовых команд не было.</p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-4">
            <div className="border-t border-ink pt-2">
              <p className={`text-xs ${muted}`}>Команд</p>
              <p className="mt-1 text-base font-bold tabular-nums text-ink">{totals.commands}</p>
            </div>
            <div className="border-t border-ink pt-2">
              <p className={`text-xs ${muted}`}>Успешно</p>
              <p className="mt-1 text-base font-bold tabular-nums text-ink">{totals.successful} · {successShare}&nbsp;%</p>
            </div>
            <div className="border-t border-ink pt-2">
              <p className={`text-xs ${muted}`}>Не распознано</p>
              <p className="mt-1 text-base font-bold tabular-nums text-ink">{totals.failed - totals.noText}</p>
            </div>
            <div className="border-t border-ink pt-2">
              <p className={`text-xs ${muted}`}>Не расслышал</p>
              <p className="mt-1 text-base font-bold tabular-nums text-ink">{totals.noText}</p>
            </div>
          </div>

          <div className="mt-5 grid gap-x-10 gap-y-5 lg:grid-cols-2">
            <div>
              <p className={`text-xs ${muted}`}>Частые фразы</p>
              {data.topPhrases.length === 0 ? (
                <p className={`mt-1 text-sm ${muted}`}>Распознанных фраз пока нет.</p>
              ) : (
                <ul className="mt-1 divide-y divide-rule text-sm">
                  {data.topPhrases.slice(0, 8).map((phrase) => (
                    <li key={phrase.text} className="flex items-baseline justify-between gap-3 py-1.5">
                      <span className="text-ink">«{phrase.text}»</span>
                      <span className={`shrink-0 tabular-nums ${phrase.failed > 0 ? 'text-ink' : muted}`}>
                        {phrase.count}
                        {phrase.failed > 0 ? ` · ошибок ${phrase.failed}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <p className={`text-xs ${muted}`}>Что не получилось</p>
              {data.recentFailed.length === 0 ? (
                <p className={`mt-1 text-sm ${muted}`}>Все команды за неделю распознаны.</p>
              ) : (
                <ul className="mt-1 divide-y divide-rule text-sm">
                  {data.recentFailed.slice(0, 8).map((event, index) => (
                    <li key={`${event.at}-${index}`} className="py-1.5">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-ink">{event.text ? `«${event.text}»` : 'Речь не распознана'}</span>
                        <span className={`shrink-0 text-xs tabular-nums ${muted}`}>{formatTimeShort(event.at)}</span>
                      </div>
                      <p className={`mt-0.5 text-xs ${muted}`}>
                        {event.error === 'stt-no-text-recognized' ? 'STT не расслышал текст' : event.error ?? event.response ?? 'Нет ответа'}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
