import React, {useState} from 'react';
import {useApp} from '../context/AppContext';
import {api} from '../api/client';
import '../components/birman-fonts';
import './help.css';
import {HELP_CHAPTERS, topicWords} from './help-topics';

const downloadVoiceGuide = async () => {
  const {text} = await api.voiceGuide();
  const url = URL.createObjectURL(new Blob([text], {type: 'text/markdown;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'voice.md';
  link.click();
  URL.revokeObjectURL(url);
};

export const HelpScreen: React.FC = () => {
  const {navigateTo} = useApp();
  // Общий поиск открывает справку с готовым запросом: #/help?q=копии
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('q') ?? '');
  const needle = query.trim().toLowerCase();
  const [current, setCurrent] = useState(HELP_CHAPTERS[0].title);
  const [failure, setFailure] = useState(false);

  const chapters = HELP_CHAPTERS.map((chapter) => ({
    ...chapter,
    topics: chapter.topics.filter(
      (topic) => !needle || topicWords(topic).toLowerCase().includes(needle)
    ),
  }))
    // Пока ничего не ищут, на экране один раздел; поиск идёт по всем.
    .filter((chapter) => (needle ? chapter.topics.length > 0 : chapter.title === current));

  return (
    <div className="help">
      <h2 className="help-title">Как всё устроено дома</h2>

      <nav aria-label="Разделы справки">
        <b>Раздел:</b>
        {HELP_CHAPTERS.map((chapter) => (
          <button
            key={chapter.title}
            type="button"
            aria-current={!needle && chapter.title === current ? 'page' : undefined}
            onClick={() => {
              setQuery('');
              setCurrent(chapter.title);
            }}
          >
            {chapter.title}
          </button>
        ))}
      </nav>

      <label htmlFor="help-search">Найти в справке</label>
      <input id="help-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />

      {chapters.length === 0 && (
        <p>По запросу «{query.trim()}» ничего нет. Попробуйте другое слово или спросите помощника.</p>
      )}

      {chapters.map((chapter) => (
        <section key={chapter.title}>
          {needle && <h3 className="help-chapter">{chapter.title}</h3>}
          {chapter.topics.map((topic) => (
            <article key={topic.id}>
              <h3>{topic.title}</h3>
              {topic.text.map((paragraph) => (
                // Тире не должно начинать строку: держим его у предыдущего слова.
                <p key={paragraph}>{paragraph.replaceAll(' — ', '\u00a0— ')}</p>
              ))}
              {topic.examples?.map((example) => (
                <figure key={example.title} className="help-example">
                  <figcaption>{example.title}</figcaption>
                  <pre>{example.request}</pre>
                  {example.response && (
                    <>
                      <small>Ответ</small>
                      <pre>{example.response}</pre>
                    </>
                  )}
                </figure>
              ))}
              {topic.voiceGuide && (
                <>
                  <button
                    type="button"
                    className="help-link"
                    onClick={() => {
                      setFailure(false);
                      downloadVoiceGuide().catch(() => setFailure(true));
                    }}
                  >
                    Шпаргалка по фразам
                  </button>
                  {failure && <p role="alert">Не скачалась. Проверьте связь и нажмите ещё раз.</p>}
                </>
              )}
              {topic.route && (
                <button type="button" className="help-link" onClick={() => navigateTo(topic.route as string)}>
                  {topic.title}&nbsp;›
                </button>
              )}
            </article>
          ))}
        </section>
      ))}
    </div>
  );
};
