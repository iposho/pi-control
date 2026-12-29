import {HELP_CHAPTERS, topicWords} from './help-topics.ts';

export interface SearchItem {
  group: 'Разделы' | 'Настройки и действия' | 'Контейнеры' | 'Справка';
  title: string;
  note?: string;
  route: string;
  /** Слова, по которым находится, кроме названия. */
  words?: string;
}

/** Места внутри экранов: названия у них свои, а искать будут разными словами. */
const PLACES: SearchItem[] = [
  {group: 'Разделы', title: 'Главная', route: 'home', words: 'сводка обзор'},
  {group: 'Разделы', title: 'Итоги дня', route: 'digest', note: 'Климат за сутки по комнатам', words: 'сводка отчёт вечерняя'},
  {group: 'Разделы', title: 'Тенденции', route: 'trends', note: 'Неделя против прошлой, электричество по месяцам', words: 'тренды сравнение душно статистика'},
  {group: 'Настройки и действия', title: 'Тихие часы', route: 'settings', note: 'Ночью — только срочные уведомления', words: 'не беспокоить ночь уведомления важность'},
  {group: 'Настройки и действия', title: 'Перенос настроек', route: 'settings', note: 'Всё настроенное — одним файлом', words: 'экспорт выгрузка переезд сервер файл импорт'},
  {group: 'Разделы', title: 'История плат', route: 'boards', note: 'Обрывы и сигнал по дням, обновление прошивки', words: 'прошивка ota обрывы график esp32 фламинго'},
  {group: 'Разделы', title: 'Поделиться снимком', route: 'camera', note: 'Ссылка на снимок камеры на час', words: 'ссылка камера отправить share'},
  {group: 'Разделы', title: 'Итоги недели', route: 'weekly', note: 'Климат, электричество, простои, обрывы плат, место на диске', words: 'еженедельный отчёт воскресенье прогноз диск'},
  {group: 'Разделы', title: 'Обновления образов', route: 'docker', note: 'У каких контейнеров вышла новая версия', words: 'обновить контейнер откат устарел версия'},
  {group: 'Разделы', title: 'Скачать показания', route: 'climate', note: 'Файл CSV для таблицы', words: 'экспорт csv excel выгрузка'},
  {group: 'Разделы', title: 'Блоки на главной', route: 'home', note: 'Порядок и закрепление', words: 'настроить плитки закрепить скрыть порядок'},
  {group: 'Разделы', title: 'Журнал', route: 'log', note: 'Действия и уведомления', words: 'история события оповещения'},
  {group: 'Разделы', title: 'Справка', route: 'help', words: 'помощь инструкция'},
  {group: 'Настройки и действия', title: 'Оформление и тема', route: 'settings', words: 'тёмная светлая дизайн раскладка таблицы текст графики карточки минимализм'},
  {group: 'Настройки и действия', title: 'Уведомления', route: 'settings', note: 'О чём сообщать на это устройство', words: 'пуш push оповещения сводка'},
  {group: 'Настройки и действия', title: 'Помощник: ключ и модель', route: 'settings', words: 'api anthropic deepseek groq провайдер расходы'},
  {group: 'Настройки и действия', title: 'Внешний API', route: 'settings', words: 'ключ ручки доступ сайт'},
  {group: 'Настройки и действия', title: 'Spotify', route: 'settings', words: 'музыка ключ'},
  {group: 'Настройки и действия', title: 'Резервные копии', route: 'system', note: 'Сделать, удалить, расписание, достать файл', words: 'бэкап backup восстановление архив облако'},
  {group: 'Настройки и действия', title: 'Перезагрузка и обновление системы', route: 'system', words: 'ребут reboot apt обслуживание'},
  {group: 'Настройки и действия', title: 'Очистка диска', route: 'system', words: 'место мусор кэш docker'},
  {group: 'Настройки и действия', title: 'Устройства в домашней сети', route: 'system', words: 'wifi lan соседи роутер кто в сети новое устройство'},
  {group: 'Настройки и действия', title: 'Скорость интернета', route: 'system', words: 'speedtest замер мбит провайдер'},
  {group: 'Настройки и действия', title: 'Замер производительности', route: 'system', words: 'бенчмарк benchmark процессор диск'},
  {group: 'Настройки и действия', title: 'Тариф и мощность сервера', route: 'energy', words: 'электричество ватт киловатт цена'},
  {group: 'Настройки и действия', title: 'Расписание снимков', route: 'camera', words: 'фото таймлапс камера'},
];

export interface SearchSource {
  modules: {id: string; title: string}[];
  containers: {name: string; statusText: string}[];
}

export function buildSearchIndex(source: SearchSource): SearchItem[] {
  return [
    ...source.modules.map((mod): SearchItem => ({group: 'Разделы', title: mod.title, route: mod.id})),
    ...PLACES,
    ...source.containers.map((container): SearchItem => ({group: 'Контейнеры', title: container.name, note: container.statusText, route: 'docker'})),
    ...HELP_CHAPTERS.flatMap((chapter) =>
      chapter.topics.map(
        (topic): SearchItem => ({
          group: 'Справка',
          title: topic.title,
          note: topic.text[0],
          route: `help?q=${encodeURIComponent(topic.title)}`,
          words: topicWords(topic),
        })
      )
    ),
  ];
}

const normal = (text: string) => text.toLowerCase().replaceAll('ё', 'е');

/**
 * Ищет по всем словам запроса; совпадение в названии выше совпадения в описании.
 * Порядок групп сохраняется: разделы, настройки, контейнеры, справка.
 */
export function search(index: SearchItem[], query: string, limit = 30): SearchItem[] {
  const words = normal(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const scored: {item: SearchItem; score: number; order: number}[] = [];
  index.forEach((item, order) => {
    const title = normal(item.title);
    const rest = normal(`${item.note ?? ''} ${item.words ?? ''}`);
    let score = 0;
    for (const word of words) {
      if (title.startsWith(word)) score += 3;
      else if (title.includes(word)) score += 2;
      else if (rest.includes(word)) score += 1;
      else return;
    }
    scored.push({item, score, order});
  });
  const groups = ['Разделы', 'Настройки и действия', 'Контейнеры', 'Справка'];
  return scored
    .sort((a, b) => groups.indexOf(a.item.group) - groups.indexOf(b.item.group) || b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map((entry) => entry.item);
}
