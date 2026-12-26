import React, {useState} from 'react';
import {useApp} from '../context/AppContext';
import {HELP_CHAPTERS} from './help-topics';

export const HelpScreen: React.FC = () => {
  const {navigateTo} = useApp();
  // Общий поиск открывает справку с готовым запросом: #/help?q=копии
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('q') ?? '');
  const needle = query.trim().toLowerCase();

  const chapters = HELP_CHAPTERS.map((chapter) => ({
    ...chapter,
    topics: chapter.topics.filter(
      (topic) => !needle || `${topic.title} ${topic.text.join(' ')}`.toLowerCase().includes(needle)
    ),
  })).filter((chapter) => chapter.topics.length > 0);

  return (
    <div className="max-w-2xl space-y-8">
      <label className="block">
        <span className="text-sm text-mute">Найти в справке</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Например: копии, ключ, уведомления"
          className="mt-1 min-h-[44px] w-full rounded-ui border border-rule bg-paper px-3 text-base text-ink outline-none focus:border-ink"
        />
      </label>

      {chapters.length === 0 && (
        <p className="text-base text-mute">
          По запросу «{query.trim()}» ничего нет. Попробуйте другое слово или спросите помощника.
        </p>
      )}

      {chapters.map((chapter) => (
        <section key={chapter.title}>
          <h2 className="section-title text-ink">{chapter.title}</h2>
          <div className="mt-2 border-t border-ink">
            {chapter.topics.map((topic) => (
              <article key={topic.id} className="border-b border-rule py-4">
                <h3 className="text-base font-bold text-ink">{topic.title}</h3>
                {topic.text.map((paragraph) => (
                  <p key={paragraph} className="mt-1.5 text-base text-ink">
                    {/* Тире не должно начинать строку: держим его у предыдущего слова. */}
                    {paragraph.replaceAll(' — ', '\u00a0— ')}
                  </p>
                ))}
                {topic.route && (
                  <button
                    type="button"
                    onClick={() => navigateTo(topic.route as string)}
                    className="link mt-1 min-h-[44px] text-sm"
                  >
                    Открыть
                  </button>
                )}
              </article>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
};
