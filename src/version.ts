import {compareVersions} from './version-compare';

/** Версия приложения из package.json и время сборки. */
export const APP_VERSION: string = __APP_VERSION__;
export const BUILD_DATE: string = __BUILD_DATE__;

export interface Release {
  version: string;
  /** День выпуска, ГГГГ-ММ-ДД. */
  date: string;
  /** Одна фраза для строки «что нового» на главной. */
  summary: 'Новое оформление. На главной крупно время, погода и главные показатели, остальное — мелкими блоками.',
  changes: string[];
}

/**
 * Что менялось от версии к версии — свежие сверху.
 * Выпуская новую версию, поднимите номер в package.json и добавьте запись сюда:
 * приложение само покажет её после обновления.
 */
export const RELEASES: Release[] = [
  {
    version: '0.1.0',
    date: '2026-12-24',
    summary: 'Новое оформление. На главной крупно время, погода и главные показатели, остальное — мелкими блоками.',
    changes: [
      'Новое оформление: белая бумага, крупные цифры, линейки вместо карточек.',
      'На главной крупно дата, время, погода и главные показатели дома и сервера; отклонения выделены красным.',
      'Остальные разделы на главной — мелкими блоками: курсы, Docker, телевизор, Xbox, музыка, энергия и другие.',
      'Кнопка «Назад» на телефоне возвращает на прошлый экран, а не закрывает приложение.',
      'Список контейнеров Docker стал компактным.',
      'Приложение открывается без сети: шрифты больше не грузятся из интернета.',
      'В «Медиа» виден последний игравший трек, когда сейчас тихо.',
      'Xbox виден среди устройств.',
      'У приложения появились номер версии и этот список изменений.',
    ],
  },
];

const SEEN_KEY = 'pi_control_seen_version_v1';
const SETTINGS_KEY = 'pi_control_settings_v1';

/**
 * Выпуски, которых человек на этом устройстве ещё не видел.
 * Тому, кто открыл приложение впервые, рассказывать о переменах незачем.
 */
export function unseenReleases(): Release[] {
  try {
    const seen = localStorage.getItem(SEEN_KEY);
    if (seen === null) {
      // Отметки нет: либо первый запуск, либо приложением пользовались до появления версий.
      const usedBefore = localStorage.getItem(SETTINGS_KEY) !== null;
      if (!usedBefore) {
        markReleasesSeen();
        return [];
      }
      return RELEASES;
    }
    return RELEASES.filter((release) => compareVersions(release.version, seen) > 0);
  } catch {
    return [];
  }
}

export function markReleasesSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, APP_VERSION);
  } catch {
    // Хранилище недоступно — строка покажется ещё раз, это не страшно.
  }
}
