import React, {useState} from 'react';
import {useApp} from '../context/AppContext';
import {CHANGELOG_ROUTE} from '../version';

interface Topic {
  id: string;
  title: string;
  /** Раздел приложения, в который ведёт ссылка «Открыть». */
  route?: string;
  text: string[];
}

interface Chapter {
  title: string;
  topics: Topic[];
}

const CHAPTERS: Chapter[] = [
  {
    title: 'Разделы',
    topics: [
      {
        id: 'home',
        title: 'Главная',
        route: 'home',
        text: [
          'Коротко о главном: что требует внимания, погода дома и на балконе, нагрузка сервера, контейнеры и службы.',
          'Строка «Сейчас идёт…» вверху любого экрана показывает долгие задачи — например, резервную копию по расписанию. Пока она идёт, сервер лучше не перезапускать.',
        ],
      },
      {
        id: 'system',
        title: 'Система',
        route: 'system',
        text: [
          'Процессор, память, температура, диски, сеть, процессы и открытые порты. История нагрузки переживает перезапуск.',
          'Отсюда же запускаются обновление пакетов, очистка диска, перезагрузка и резервные копии. Опасные действия просят подтверждения и доступны суперпользователю.',
          'Резервные копии: можно запустить копию, удалить старую с диска или с Google Drive, поменять расписание, срок хранения и состав копии.',
        ],
      },
      {
        id: 'docker',
        title: 'Docker',
        route: 'docker',
        text: [
          'Список контейнеров и образов. Контейнер можно запустить, остановить и перезапустить, посмотреть его журнал или скачать журнал файлом.',
        ],
      },
      {
        id: 'services',
        title: 'Сервисы',
        route: 'services',
        text: ['Что из домашних служб отвечает — по данным Uptime Kuma.'],
      },
      {
        id: 'climate',
        title: 'Климат',
        route: 'climate',
        text: [
          'Показания датчиков в квартире, спальне и на балконе: температура, влажность, давление, CO₂ и пыль. Рядом с цифрой написано, в норме ли она.',
          'Переключатель «за сутки / за неделю» меняет период графика.',
        ],
      },
      {
        id: 'camera',
        title: 'Камера',
        route: 'camera',
        text: ['Снимок по кнопке и по расписанию, живая трансляция и короткая запись видео.'],
      },
      {
        id: 'media',
        title: 'Медиа и загрузки',
        route: 'media',
        text: [
          'Что сейчас играет, с обложкой и альбомом, если в настройках задан ключ Spotify.',
          'В «Загрузках» видео скачивается по ссылке. Там же видна версия yt-dlp и кнопка её обновления.',
        ],
      },
      {
        id: 'energy',
        title: 'Энергия',
        route: 'energy',
        text: [
          'Сколько сервер потребляет и сколько это стоит. Это оценка по нагрузке, а не измерение: мощность и тарифы задаются в самом разделе.',
        ],
      },
      {
        id: 'assistant',
        title: 'Помощник',
        route: 'assistant',
        text: [
          'Разговор с моделью, которая видит состояние сервера и может выполнять действия. Каждое действие, которое что-то меняет, показывается карточкой и ждёт вашего «да».',
          'Ключи провайдеров, модель по умолчанию и расходы — в настройках. Кредит Anthropic показывается, только когда выбрана модель Anthropic; расход у каждого провайдера считается отдельно.',
        ],
      },
    ],
  },
  {
    title: 'Уведомления и журнал',
    topics: [
      {
        id: 'notifications',
        title: 'Уведомления',
        route: 'log?tab=notifications',
        text: [
          'Колокольчик в шапке показывает число непрочитанных. По нажатию открывается список: каждое уведомление можно отметить прочитанным, удалить или открыть раздел, о котором оно сообщает. «Очистить» удаляет все.',
          'Что присылать на телефон, выбирается в настройках: перегрев, духота, остановка контейнера, обновления пакетов, отчёты скриптов, вечерняя сводка климата.',
          'Сообщения о запуске и остановке сервера уходят администратору в Telegram, а не на телефон, если Telegram подключён.',
          'Новая версия приложения тоже считается уведомлением: ссылка «Что изменилось» ведёт в чейнджлог.',
        ],
      },
      {
        id: 'log',
        title: 'Журнал действий',
        route: 'log',
        text: ['Кто и что делал с сервером. Журнал хранится на сервере и виден с любого устройства.'],
      },
    ],
  },
  {
    title: 'Настройки',
    topics: [
      {
        id: 'look',
        title: 'Оформление',
        route: 'settings',
        text: [
          'Тема светлая, тёмная или как в системе. Вид экранов переключается между таблицами, текстом и графиками — данные те же, меняется подача.',
        ],
      },
      {
        id: 'external',
        title: 'Внешний API',
        route: 'settings',
        text: [
          'Адреса, которые читает сайт и другие программы: климат, телевизор, камера, нагрузка, телефон. Только чтение, по отдельному ключу.',
          'Каждую группу адресов можно включить и выключить. Выключенная отвечает так, будто адреса нет. Ключ можно показать, скопировать и заменить; после замены прежний сразу перестаёт работать.',
        ],
      },
      {
        id: 'roles',
        title: 'Кто что может',
        text: [
          'Администратор видит всё и управляет контейнерами и камерой. Суперпользователь дополнительно меняет ключи, расписания, настройки копий и запускает перезагрузку, обновление и очистку.',
        ],
      },
      {
        id: 'install',
        title: 'Установка на телефон',
        route: 'settings',
        text: [
          'Приложение ставится на домашний экран кнопкой «Установить» в настройках. Без сети оно показывает последние полученные данные и пишет, от какого они времени.',
        ],
      },
      {
        id: 'versions',
        title: 'Версии',
        route: CHANGELOG_ROUTE,
        text: ['Что менялось от версии к версии, записано в чейнджлоге.'],
      },
    ],
  },
];

export const HelpScreen: React.FC = () => {
  const {navigateTo} = useApp();
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();

  const chapters = CHAPTERS.map((chapter) => ({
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
                    {paragraph}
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
