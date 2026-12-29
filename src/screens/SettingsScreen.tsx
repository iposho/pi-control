import {AvantIcon} from '../components/AvantIcon';
import React, {useEffect, useRef, useState} from 'react';
import {TimeField} from '../components/TimeField';
import {useAuth} from '../context/AuthContext';
import {
  AlignLeft,
  Bell,
  Bug,
  ChevronDown,
  ChevronUp,
  Clock,
  LayoutDashboard,
  LayoutGrid,
  LineChart,
  LogOut,
  Minus,
  Monitor,
  Moon,
  Smartphone,
  Sun,
  X,
  Table,
} from 'lucide-react';
import {api, type ApiErrorCode, type DebugConfig} from '../api/client';
import {
  disablePush,
  enablePush,
  getPushState,
  sendTestPush,
  syncPushPrefs,
  quietChoice,
  type PushState,
} from '../api/push';
import {AssistantSettings} from '../components/AssistantSettings';
import {SpotifySettings} from '../components/SpotifySettings';
import {ExternalApiSettings} from '../components/ExternalApiSettings';
import {PWAInstallButton} from '../components/PWAInstallButton';
import {APP_VERSION, BUILD_DATE, RELEASES} from '../version';
import {
  useApp,
  type LayoutMode,
  type NotificationSettings,
  type ThemeMode,
  cleanSettings,
} from '../context/AppContext';
import {clearQueryCache} from '../hooks/useApiQuery';
import {withUnit} from '../utils/format';

const THEME_OPTIONS: {
  value: ThemeMode;
  label: string;
  icon: React.FC<{className?: string}>;
}[] = [
  {value: 'dark', label: 'Тёмная', icon: Moon},
  {value: 'light', label: 'Светлая', icon: Sun},
  {value: 'system', label: 'Как в системе', icon: Monitor},
];

/** Вид экранов: подача меняется, данные те же. `word` — слово для предложения в виде «Текст». */
const LAYOUT_OPTIONS: {
  value: LayoutMode;
  label: string;
  word: string;
  description: string;
  icon: React.FC<{className?: string}>;
}[] = [
  {
    value: 'tables',
    label: 'Таблицы',
    word: 'таблицы',
    description: 'Белая бумага, чёрный гротеск и линейки: вывод словами, потом таблица. Спокойный вид по умолчанию.',
    icon: Table,
  },
  {
    value: 'text',
    label: 'Текст',
    word: 'текст',
    description: 'Только текст: крупная антиква для чтения и жирный гротеск для заголовков. Ни значков, ни плашек, ни рамок; текущее место красно-оранжевое. Главная читается как записка.',
    icon: AlignLeft,
  },
  {
    value: 'charts',
    label: 'Графики',
    word: 'графики',
    description: 'У каждой цифры график за сутки и полоса нормы. Антиква, чёрное меню и синяя кнопка-пилюля.',
    icon: LineChart,
  },
  {
    value: 'tj',
    label: 'Карточки Т—Ж',
    word: 'карточки Т—Ж',
    description: 'Серый холст, белые скруглённые листы и синий акцент.',
    icon: LayoutGrid,
  },
  {
    value: 'minimal',
    label: 'Минимализм',
    word: 'минимализм',
    description: 'Страница из начала девяностых: серый фон, Times, синие подчёркнутые ссылки и выпуклые серые кнопки.',
    icon: Minus,
  },
  {
    value: 'dashboard',
    label: 'Дашборд',
    word: 'дашборд',
    description: 'Плотная панель показателей: плитки с графиками в несколько колонок, тонкие рамки, мелкий текст.',
    icon: LayoutDashboard,
  },
  {
    value: 'avant',
    label: 'Авангард',
    word: 'авангард',
    description: 'Плакат: жёлтый лист и чёрная краска, в тёмной теме наоборот. Цифры во всю ширину, толстые линейки, свои значки из круга, полосы и квадрата.',
    icon: ({className}) => <AvantIcon name="home" className={`!block ${className ?? ''}`} />,
  },
];
const LAYOUT_NOTE = 'Все экраны подстраиваются под выбранный вид. Данные те же.';

/** Слова для предложения «Оформление как в системе». */
const THEME_WORDS: Record<ThemeMode, string> = {
  dark: 'тёмное',
  light: 'светлое',
  system: 'как в системе',
};

// `phrase` встаёт в предложение «Обновлять данные …»: предлог согласован с числом внутри самой фразы.
const INTERVAL_OPTIONS: {value: number; label: string; phrase: string}[] = [
  {value: 5000, label: '5 с', phrase: 'каждые 5 секунд'},
  {value: 15000, label: '15 с', phrase: 'каждые 15 секунд'},
  {value: 30000, label: '30 с', phrase: 'каждые 30 секунд'},
  {value: 60000, label: '60 с', phrase: 'каждую минуту'},
  {value: 0, label: 'Выкл.', phrase: 'не обновлять'},
];

const NOTIFICATION_ITEMS: {
  key: keyof NotificationSettings;
  title: string;
  description: string;
  /** Продолжение фразы «Сообщать, когда…» или «Присылать…» для вида «Текст». Пороги те же, что в описании. */
  phrase: string;
  /** Приходит по расписанию, а не из-за события. */
  scheduled?: boolean;
}[] = [
  {
    key: 'highCpuTemp',
    title: 'Нагрев процессора',
    description: 'Предупреждать, если температура CPU выше 75 °C',
    phrase: 'процессор горячее 75\u00a0°C',
  },
  {
    key: 'highCo2',
    title: 'Качество воздуха (CO₂)',
    description: 'Уведомлять при превышении 1000 ppm на любом датчике',
    phrase: 'CO₂ в любой комнате выше 1000\u00a0ppm',
  },
  {
    key: 'containerStopped',
    title: 'События Docker',
    description: 'Сообщать, если работавший контейнер остановился',
    phrase: 'остановился контейнер',
  },
  {
    key: 'systemUpdates',
    title: 'Обновления системы',
    description: 'Сообщать, когда появляются обновления пакетов',
    phrase: 'вышли обновления пакетов',
  },
  {
    key: 'serverLifecycle',
    title: 'Запуск и остановка сервера',
    description:
      'Сообщать, когда сервер останавливается, запускается или перезагружается. Если подключён Telegram, эти сообщения уходят туда, а не на телефон',
    phrase: 'сервер останавливается, запускается или перезагружается',
  },
  {
    key: 'climateDigest',
    title: 'Вечерняя сводка климата',
    description: 'В 23:00, одним уведомлением',
    phrase: 'сводку климата — каждый вечер в 23:00',
    scheduled: true,
  },
  {
    key: 'weeklyReport',
    title: 'Итоги недели',
    description: 'По воскресеньям в 10:00: климат, электричество, простои служб, обрывы плат, место на диске',
    phrase: 'итоги недели — в воскресенье в 10:00',
    scheduled: true,
  },
  {
    key: 'kettleReady',
    title: 'Чайник',
    description: 'Сообщать, когда вода готова',
    phrase: 'вскипел чайник',
  },
  {
    key: 'fridgeAnomaly',
    title: 'Холодильник',
    description: 'Сообщать, если суточный расход розетки холодильника вырос или упал заметно сильнее обычного',
    phrase: 'расход холодильника резко изменился',
  },
  {
    key: 'scripts',
    title: 'Отчёты системных скриптов',
    description: 'Резервная копия, проверка здоровья сервера и другие задачи по расписанию',
    phrase: 'отчитались системные скрипты: резервная копия, проверка здоровья',
  },
];

const DEBUG_ERRORS: {
  code: Exclude<ApiErrorCode, 'OFFLINE'>;
  title: string;
  description: string;
}[] = [
  {
    code: 'UNAUTHORIZED',
    title: 'UNAUTHORIZED (401)',
    description: 'Полноэкранное состояние «Сессия истекла»',
  },
  {
    code: 'FORBIDDEN',
    title: 'FORBIDDEN (403)',
    description: 'Тост «Недостаточно прав» при обращении к API',
  },
  {
    code: 'NETWORK',
    title: 'NETWORK',
    description: 'Сетевая ошибка с кнопкой «Повторить»',
  },
  {
    code: 'SERVER',
    title: 'SERVER (500)',
    description: 'Внутренняя ошибка сервера',
  },
];

const ToggleSwitch: React.FC<{
  checked: boolean;
  label: string;
  /** Включатель сейчас ни на что не влияет, хотя переключить его можно. */
  dim?: boolean;
  onChange: () => void;
}> = ({checked, label, dim, onChange}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={onChange}
    className={`flex h-11 w-14 shrink-0 items-center justify-end ${dim ? 'opacity-40' : ''}`}
  >
    <span
      className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors ${
        checked ? 'bg-ink' : 'bg-faint'
      }`}
    >
      <span
        className={`inline-block h-5 w-5 transform rounded-full bg-paper shadow ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </span>
  </button>
);

/**
 * Изменяемое слово внутри предложения: выглядит как пунктирная ссылка со стрелкой,
 * а работает как обычный список. Настоящий select лежит поверх слова невидимым:
 * так ширина равна слову, пунктир стоит под текстом, а клавиатура и экранный диктор
 * получают стандартный элемент; он выше строки, чтобы в него было легко попасть пальцем.
 * Слово стоит на базовой линии предложения. Рамка фокуса рисуется на обёртке.
 */
const InlineSelect: React.FC<{
  label: string;
  value: string;
  /** Что написано в предложении, если это не название выбранного пункта. */
  text?: string;
  options: {value: string; label: string}[];
  onChange: (value: string) => void;
}> = ({label, value, text, options, onChange}) => (
  <span className="relative inline-block has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink">
    <span aria-hidden="true" className="link-action">
      {text ?? options.find((opt) => opt.value === value)?.label ?? value}
    </span>
    <span aria-hidden="true" className="ml-1 text-xs text-mute">
      ▾
    </span>
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="absolute inset-x-0 top-1/2 h-11 w-full -translate-y-1/2 cursor-pointer opacity-0"
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  </span>
);

/** Перенос: настройки сервера и этого устройства одним файлом. */
const TransferBlock: React.FC<{canExport: boolean}> = ({canExport}) => {
  const {settings, updateSettings, showToast, logAction} = useApp();
  const [withSecrets, setWithSecrets] = useState(false);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const save = async () => {
    setBusy(true);
    try {
      const bundle = await api.transfer.export(withSecrets);
      const blob = new Blob([JSON.stringify({...bundle, device: settings}, null, 1)], {type: 'application/json'});
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `pi-control-settings-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      const count = Object.keys(bundle.files).length;
      logAction({action: 'Выгрузка настроек', module: 'Настройки', status: 'success', result: `Файлов: ${count}${bundle.withSecrets ? ', с ключами' : ''}`});
      showToast({
        title: 'Файл настроек сохранён',
        description: bundle.withSecrets ? 'В нём ключи и пароли — храните его как пароль.' : bundle.skipped.length > 0 ? 'Ключи и пароли в файл не попали.' : undefined,
        variant: 'success',
      });
    } catch (error) {
      showToast({title: 'Выгрузить не получилось', description: error instanceof Error ? error.message : undefined, variant: 'error'});
    } finally {
      setBusy(false);
    }
  };

  const load = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as {app?: unknown; device?: unknown};
      if (parsed.app !== 'pi-control' || typeof parsed.device !== 'object' || parsed.device === null) throw new Error('В файле нет настроек устройства');
      const {notifications: _skip, ...rest} = cleanSettings(parsed.device);
      // Выбор уведомлений привязан к подписке этого устройства — его не переносим.
      updateSettings(rest);
      // Тихие часы действуют на сервере — сообщаем их и туда, если уведомления на устройстве включены.
      void syncPushPrefs(settings.notifications, quietChoice(rest.quietHours)).catch(() => {});
      showToast({title: 'Настройки устройства загружены', description: 'Тема, оформление, блоки главной и тихие часы — как в файле.', variant: 'success'});
    } catch (error) {
      showToast({title: 'Файл не подошёл', description: error instanceof Error ? error.message : undefined, variant: 'error'});
    }
  };

  return (
    <section className="surface-card">
      <h2 className="section-title text-ink">Перенос настроек</h2>
      <p className="mt-1 max-w-2xl text-sm text-mute">
        Один файл со всем, что настроено в приложении: имена устройств, тариф, журнал с заметками, отчёты, настройки копирования и вид этого устройства.
        На новом сервере его раскладывает команда <span className="font-mono-data text-ink">node server/import-settings.ts файл.json</span>. Файл <span className="font-mono-data text-ink">.env</span> переносится отдельно.
      </p>
      {canExport ? (
        <>
          <label className="mt-3 flex min-h-[44px] cursor-pointer items-center gap-3 text-sm text-ink">
            <input type="checkbox" checked={withSecrets} onChange={(event) => setWithSecrets(event.target.checked)} className="h-5 w-5 accent-[var(--ink)]" />
            Вместе с ключами и паролями
          </label>
          {withSecrets && (
            <p className="max-w-2xl text-sm text-danger">
              В файле будут ключи помощника, Spotify, внешнего API и подписки на уведомления. Кто получит файл — получит и доступ.
            </p>
          )}
          <button type="button" disabled={busy} onClick={() => void save()} className="btn bg-wash mt-3 min-h-[44px] px-4 text-sm font-medium text-ink disabled:opacity-60">
            {busy ? 'Собираю файл…' : 'Сохранить файл настроек'}
          </button>
        </>
      ) : (
        <p className="mt-3 text-sm text-mute">Выгружать настройки сервера может только главный администратор.</p>
      )}
      <div className="mt-4 border-t border-rule pt-3">
        <input
          ref={picker}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void load(file);
          }}
        />
        <button type="button" onClick={() => picker.current?.click()} className="min-h-[44px] text-sm text-ink underline underline-offset-4">
          Загрузить вид этого устройства из файла
        </button>
        <p className="text-xs text-mute">Тема, оформление, блоки главной и тихие часы. Настройки сервера этим не меняются.</p>
      </div>
    </section>
  );
};

type SettingsTab = 'view' | 'notifications' | 'assistant' | 'services' | 'app';

const SETTINGS_TABS: {id: SettingsTab; label: string}[] = [
  {id: 'view', label: 'Вид и работа'},
  {id: 'notifications', label: 'Уведомления'},
  {id: 'assistant', label: 'Помощник'},
  {id: 'services', label: 'Внешние сервисы'},
  {id: 'app', label: 'Приложение'},
];

/** Раздел из адреса `#/settings/<раздел>`; null — на телефоне открыт список разделов. */
const readTab = (): SettingsTab | null => {
  const part = window.location.hash.split('/')[2];
  return SETTINGS_TABS.find((tab) => tab.id === part)?.id ?? null;
};

export const SettingsScreen: React.FC = () => {
  // Раздел живёт в адресе: тогда «назад» на телефоне и в браузере возвращает к списку.
  const [openTab, setOpenTab] = useState(readTab);
  useEffect(() => {
    const onHashChange = () => setOpenTab(readTab());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  const activeTab: SettingsTab = openTab ?? 'view';
  const mobileDetail = openTab !== null;
  const {
    settings,
    updateSettings,
    updateNotification,
    showToast,
    triggerGlobalRefresh,
  } = useApp();

  const {state: authState, signOut} = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const [pushState, setPushState] = useState<PushState | null>(null);
  const [pushBusy, setPushBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void getPushState().then((state) => {
      if (alive) setPushState(state);
    });
    return () => {
      alive = false;
    };
  }, []);

  const togglePush = async () => {
    if (pushBusy || pushState === null) return;
    setPushBusy(true);
    try {
      if (pushState === 'on') {
        await disablePush();
        setPushState('off');
        showToast({title: 'Уведомления на этом устройстве выключены', variant: 'info'});
      } else {
        const next = await enablePush(settings.notifications, quietChoice(settings.quietHours));
        setPushState(next);
        if (next === 'on') {
          showToast({title: 'Уведомления включены', variant: 'success'});
        } else if (next === 'denied') {
          showToast({
            title: 'Уведомления запрещены',
            description: 'Разрешите их для этого сайта в настройках браузера.',
            variant: 'error',
          });
        }
      }
    } catch (err) {
      showToast({
        title: 'Не удалось изменить уведомления',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setPushBusy(false);
    }
  };

  const testPush = async () => {
    setPushBusy(true);
    try {
      await sendTestPush();
      showToast({title: 'Проверочное уведомление отправлено', variant: 'success'});
    } catch (err) {
      showToast({
        title: 'Не удалось отправить',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setPushBusy(false);
    }
  };

  const changeNotification = (key: keyof NotificationSettings, value: boolean) => {
    updateNotification(key, value);
    void syncPushPrefs({...settings.notifications, [key]: value}, quietChoice(settings.quietHours)).catch(() => {
      showToast({
        title: 'Выбор не сохранён на сервере',
        description: 'Проверьте связь и переключите ещё раз.',
        variant: 'error',
      });
    });
  };

  const changeQuiet = (patch: Partial<typeof settings.quietHours>) => {
    const next = {...settings.quietHours, ...patch};
    updateSettings({quietHours: next});
    void syncPushPrefs(settings.notifications, quietChoice(next)).catch(() => {
      showToast({title: 'Тихие часы не сохранены на сервере', description: 'Проверьте связь и попробуйте ещё раз.', variant: 'error'});
    });
  };
  const quietBlock = (
    <div className="mt-4 border-t border-rule pt-3">
      <div className="flex min-h-[44px] items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-ink">Тихие часы</p>
          <p className="mt-0.5 text-xs text-mute">
            В это время приходит только срочное: перегрев, упавший контейнер, остановка сервера. Остальное — одним уведомлением после.
          </p>
        </div>
        <ToggleSwitch checked={settings.quietHours.enabled} label="Тихие часы" onChange={() => changeQuiet({enabled: !settings.quietHours.enabled})} />
      </div>
      {settings.quietHours.enabled && (
        <p className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-1 text-base text-ink">
          с
          <TimeField label="Начало тихих часов" value={settings.quietHours.from} onChange={(from) => changeQuiet({from})} />
          до
          <TimeField label="Конец тихих часов" value={settings.quietHours.to} onChange={(to) => changeQuiet({to})} />
          <span className="text-xs text-mute">по часам сервера, только на этом устройстве</span>
        </p>
      )}
    </div>
  );

  const pushHint =
    pushState === 'on'
      ? 'Приходят, даже когда приложение закрыто'
      : pushState === 'denied'
        ? 'Запрещены в настройках браузера для этого сайта'
        : pushState === 'unsupported'
          ? 'Недоступны в этом браузере. На iPhone сначала установите приложение на экран «Домой»'
          : 'Выключены на этом устройстве';
  // Пока на устройство ничего не приходит, список бледный, но выбирать в нём можно заранее.
  const pushIdle = pushState !== null && pushState !== 'on';
  const pushNote = pushState !== null && (
    <p className="mt-3 text-sm text-mute">
      {pushState === 'on'
        ? 'Выбор ниже сохраняется сразу.'
        : pushState === 'off'
          ? 'Включите, и выбор ниже заработает. Он сохраняется сразу.'
          : 'На этом устройстве выбор ниже не действует, но сохраняется.'}
    </p>
  );
  const [debugOpen, setDebugOpen] = useState(false);
  // Переход из уведомления о новой версии: `#/settings?show=changelog` сразу открывает чейнджлог.
  const wantsChangelog = () => /[?&]show=changelog\b/.test(window.location.hash);
  const [showChangelog, setShowChangelog] = useState(wantsChangelog);
  useEffect(() => {
    const sync = () => wantsChangelog() && setShowChangelog(true);
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const [debugState, setDebugState] = useState<DebugConfig>(() => api.debug.getConfig());

  const applyDebugPatch = (patch: Partial<DebugConfig>) => {
    api.debug.setConfig(patch);
    const next = api.debug.getConfig();
    setDebugState(next);
    clearQueryCache();
    triggerGlobalRefresh();
  };

  const layoutOption = LAYOUT_OPTIONS.find((opt) => opt.value === settings.layout) ?? LAYOUT_OPTIONS[0];
  const intervalOption = INTERVAL_OPTIONS.find((opt) => opt.value === settings.refreshIntervalMs);

  const selectTab = (tab: SettingsTab) => {
    window.location.hash = `#/settings/${tab}`;
  };

  return (
    <div className="w-full lg:flex lg:items-start lg:gap-12">
      <nav
        aria-label="Разделы настроек"
        className={`shrink-0 lg:sticky lg:top-10 lg:block lg:w-48 ${mobileDetail ? 'hidden' : 'block'}`}
      >
        <ul className="divide-y divide-rule border-t border-rule lg:space-y-0.5 lg:divide-y-0 lg:border-t-0">
          {SETTINGS_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <li key={tab.id}>
                <button
                  type="button"
                  onClick={() => selectTab(tab.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-[48px] w-full items-center justify-between px-1 text-left text-base lg:-mx-2 lg:min-h-[38px] lg:w-[calc(100%+1rem)] lg:px-2 lg:text-sm ${
                    active
                      ? 'text-ink lg:bg-accent lg:font-bold lg:text-on-accent'
                      : 'text-ink hover:text-[var(--link-hover)]'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span aria-hidden="true" className="text-mute lg:hidden">→</span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className={`min-w-0 flex-1 space-y-10 lg:block ${mobileDetail ? 'block' : 'hidden'}`}>
      {settings.layout === 'text' ? (
        <>
          {/* Вид «Текст»: простой выбор записан предложением, изменяемое слово — список внутри строки. */}
          {activeTab === 'view' && (
          <section className="surface-card text-base text-ink">
            <p className="py-2.5">
              Оформление{' '}
              <InlineSelect
                label="Оформление"
                value={settings.theme}
                options={THEME_OPTIONS.map((opt) => ({value: opt.value, label: THEME_WORDS[opt.value]}))}
                onChange={(value) => updateSettings({theme: value as ThemeMode})}
              />
            </p>
            <p className="py-2.5">
              Вид экранов —{' '}
              <InlineSelect
                label="Вид экранов"
                value={settings.layout}
                options={LAYOUT_OPTIONS.map((opt) => ({value: opt.value, label: opt.word}))}
                onChange={(value) => updateSettings({layout: value as LayoutMode})}
              />
            </p>
            <p className="text-sm text-mute">
              {layoutOption.description} {LAYOUT_NOTE}
            </p>
            <p className="mt-3 py-2.5">
              {settings.refreshIntervalMs === 0 ? 'Данные сами не обновляются — ' : 'Обновлять данные '}
              <InlineSelect
                label="Как часто обновлять данные"
                value={String(settings.refreshIntervalMs)}
                text={
                  settings.refreshIntervalMs === 0
                    ? 'изменить'
                    : (intervalOption?.phrase ?? `каждые ${withUnit(settings.refreshIntervalMs / 1000, 'с')}`)
                }
                options={INTERVAL_OPTIONS.map((opt) => ({value: String(opt.value), label: opt.phrase}))}
                onChange={(value) => updateSettings({refreshIntervalMs: Number(value)})}
              />
            </p>
            <p className="text-sm text-mute">Чаще — свежее цифры и быстрее садится телефон.</p>
          </section>
          )}

          {activeTab === 'notifications' && (
          <section className="surface-card">
            <div className="flex min-h-[64px] items-center justify-between gap-4 border-b border-rule py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">
                  Уведомления на этом устройстве
                </p>
                <p className="mt-0.5 text-xs text-mute">{pushHint}</p>
                {pushState === 'on' && (
                  <button
                    type="button"
                    onClick={() => void testPush()}
                    disabled={pushBusy}
                    className="mt-1 min-h-[32px] text-xs font-medium text-link disabled:opacity-50"
                  >
                    Отправить проверочное
                  </button>
                )}
              </div>
              {(pushState === 'on' || pushState === 'off') && (
                <ToggleSwitch
                  checked={pushState === 'on'}
                  label="Уведомления на этом устройстве"
                  onChange={() => void togglePush()}
                />
              )}
            </div>

            {pushNote}

            {([
              ['Сообщать, когда', NOTIFICATION_ITEMS.filter((item) => !item.scheduled)],
              ['Присылать по расписанию', NOTIFICATION_ITEMS.filter((item) => item.scheduled)],
            ] as const).map(([title, items]) => (
              <div key={title} role="group" aria-label={title} className={`mt-5 ${pushIdle ? 'text-mute' : 'text-ink'}`}>
                <h2 className="text-base font-bold">{title}</h2>
                <ul className="mt-1">
                  {items.map((item) => (
                    <li key={item.key}>
                      <label className="flex min-h-[44px] cursor-pointer items-center gap-3 py-1.5 text-base">
                        <input
                          type="checkbox"
                          checked={settings.notifications[item.key]}
                          onChange={(event) => changeNotification(item.key, event.target.checked)}
                          className={`h-5 w-5 shrink-0 ${pushIdle ? 'accent-mute opacity-60' : 'accent-ink'}`}
                        />
                        <span>{item.phrase}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {quietBlock}
          </section>
          )}
        </>
      ) : (
        <>
        {activeTab === 'view' && (
        <>
        {/* Тема оформления */}
        <section className="surface-card">
          <h2 className="section-title text-ink">
            Оформление
          </h2>

          <div className="mt-4 grid grid-cols-3 gap-2">
            {THEME_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const active = settings.theme === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => updateSettings({theme: opt.value})}
                  className={`flex min-h-[68px] flex-col items-center justify-center gap-1.5 rounded-ui px-2 py-3 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-accent text-on-accent  '
                      : 'bg-wash text-ink hover:bg-wash-2   '
                  }`}
                >
                  <Icon className="h-[18px] w-[18px]" />
                  <span className="truncate whitespace-nowrap">{opt.label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Вид экранов */}
        <section className="surface-card">
          <h2 className="section-title text-ink">
            Вид экранов
          </h2>

          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {LAYOUT_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const active = settings.layout === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => updateSettings({layout: opt.value})}
                  className={`flex min-h-[68px] flex-col items-center justify-center gap-1.5 rounded-ui px-2 py-3 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-accent text-on-accent'
                      : 'bg-wash text-ink hover:bg-wash-2'
                  }`}
                >
                  <Icon className="h-[18px] w-[18px]" />
                  <span className="truncate whitespace-nowrap">{opt.label}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-3 text-sm text-ink">{layoutOption.description}</p>
          <p className="mt-1 text-xs text-mute">{LAYOUT_NOTE}</p>
        </section>

        {/* Интервал автообновления */}
        <section className="surface-card">
          <div className="flex items-center gap-2">
            <h2 className="section-title text-ink">
              Как часто обновлять данные
            </h2>
          </div>
          <p className="mt-1 text-xs text-mute">
            Чем чаще, тем свежее цифры и тем больше расход батареи телефона
          </p>

          <div className="mt-4 grid grid-cols-5 gap-1.5">
            {INTERVAL_OPTIONS.map((opt) => {
              const active = settings.refreshIntervalMs === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    updateSettings({refreshIntervalMs: opt.value});
                    showToast({
                      title:
                        opt.value === 0
                          ? 'Автообновление отключено'
                          : `Интервал обновления: ${opt.label}`,
                      variant: 'info',
                    });
                  }}
                  className={`min-h-[44px] rounded-ui text-xs font-medium tabular-nums transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-accent text-on-accent  '
                      : 'bg-wash text-ink hover:bg-wash-2   '
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </section>
        </>
        )}


        {/* Уведомления */}
        {activeTab === 'notifications' && (
        <section className="surface-card">
          <div className="flex items-center gap-2">
            <h2 className="section-title text-ink">
              Уведомления
            </h2>
          </div>

          <div className="mt-3 flex min-h-[64px] items-center justify-between gap-4 border-b border-rule py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink">
                Уведомления на этом устройстве
              </p>
              <p className="mt-0.5 text-xs text-mute">{pushHint}</p>
              {pushState === 'on' && (
                <button
                  type="button"
                  onClick={() => void testPush()}
                  disabled={pushBusy}
                  className="mt-1 min-h-[32px] text-xs font-medium text-link disabled:opacity-50"
                >
                  Отправить проверочное
                </button>
              )}
            </div>
            {(pushState === 'on' || pushState === 'off') && (
              <ToggleSwitch
                checked={pushState === 'on'}
                label="Уведомления на этом устройстве"
                onChange={() => void togglePush()}
              />
            )}
          </div>

          {pushNote}
          <div className="divide-y divide-rule">
            {NOTIFICATION_ITEMS.map((item) => {
              const checked = settings.notifications[item.key];
              return (
                <div
                  key={item.key}
                  className="flex min-h-[64px] items-center justify-between gap-4 py-3"
                >
                  <div className="min-w-0">
                    <p className={`text-sm font-medium ${pushIdle ? 'text-mute' : 'text-ink'}`}>
                      {item.title}
                    </p>
                    <p className="mt-0.5 text-xs text-mute">
                      {item.description}
                    </p>
                  </div>

                  <ToggleSwitch
                    checked={checked}
                    dim={pushIdle}
                    label={item.title}
                    onChange={() => changeNotification(item.key, !checked)}
                  />
                </div>
              );
            })}
          </div>
          {quietBlock}
        </section>
        )}
        </>
      )}

      {/* Установка PWA на устройство */}
      {activeTab === 'view' && (
      <section className="surface-card">
        <div className="flex items-center gap-2">
          <h2 className="section-title text-ink">
            Приложение на устройстве
          </h2>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-mute">
          Установите Pi Control на главный экран, чтобы открывать пульт без адресной строки и
          просматривать последние данные без сети.
        </p>
        <div className="mt-4">
          <PWAInstallButton />
        </div>
      </section>
      )}

      {activeTab === 'assistant' && <AssistantSettings />}

      {activeTab === 'services' && (
        <>
          <SpotifySettings />
          <ExternalApiSettings />
        </>
      )}

      {activeTab === 'app' && (
        <TransferBlock canExport={authState.status === 'signedIn' && authState.user.role === 'superuser'} />
      )}

      {/* О приложении */}
      {activeTab === 'app' && (
      <section className="surface-card">
        <h2 className="section-title text-ink">О приложении</h2>
        <p className="mt-1 text-sm text-mute">
          Версия {APP_VERSION}, собрана{' '}
          {new Date(BUILD_DATE).toLocaleString('ru-RU', {
            day: 'numeric',
            month: 'long',
            hour: '2-digit',
            minute: '2-digit',
          })}
        </p>
        <button
          type="button"
          onClick={() => setShowChangelog(true)}
          className="link-action mt-2 inline-flex text-sm text-ink"
        >
          Открыть чейнджлог
        </button>
      </section>
      )}

      {showChangelog && (
        <div
          className="animate-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={() => setShowChangelog(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Чейнджлог"
            className="sheet animate-sheet-up flex max-h-[85dvh] w-full max-w-lg flex-col rounded-t-ui sm:rounded-ui"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between gap-2 pb-2">
              <h3 className="text-base font-bold text-ink">Чейнджлог</h3>
              <button
                type="button"
                aria-label="Закрыть"
                onClick={() => setShowChangelog(false)}
                className="flex h-8 w-8 items-center justify-center rounded-ui text-mute hover:bg-wash hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto py-2">
              {RELEASES.map((release) => (
                <div key={release.version}>
                  <h4 className="text-sm font-bold text-ink">
                    {release.version}{' '}
                    <span className="font-normal text-mute">
                      {new Date(`${release.date}T12:00:00`).toLocaleDateString('ru-RU', {
                        day: 'numeric',
                        month: 'long',
                        year: 'numeric',
                      })}
                    </span>
                  </h4>
                  <ul className="mt-1.5 space-y-1.5 text-sm text-ink">
                    {release.changes.map((change) => (
                      <li key={change} className="flex gap-2">
                        <span aria-hidden="true" className="text-mute">—</span>
                        <span>{change}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <div className="shrink-0 pt-3">
              <button
                type="button"
                onClick={() => setShowChangelog(false)}
                className="min-h-[44px] rounded-ui bg-wash px-4 text-sm font-medium text-ink"
              >
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Учётная запись */}
      {activeTab === 'app' && authState.status === 'signedIn' && (
        <section className="surface-card">
          <h2 className="section-title text-ink">
            Учётная запись
          </h2>
          <p className="mt-1 truncate text-sm text-mute">
            {authState.user.email}
          </p>
          <p className="mt-0.5 text-xs text-mute">
            {authState.user.role === 'superuser' ? 'Суперпользователь' : 'Администратор'}
          </p>
          <button
            type="button"
            disabled={signingOut}
            onClick={() => {
              setSigningOut(true);
              void signOut();
            }}
            className="mt-4 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-ui bg-wash px-4 text-sm font-bold text-ink transition-colors hover:bg-wash-2 disabled:opacity-50"
          >
            <LogOut className="h-4 w-4" />
            Выйти
          </button>
        </section>
      )}

      {/* Скрытый раздел «Отладка» для проверки ошибок и пустых состояний API */}
      {activeTab === 'app' && (
      <section className="pt-2">
        <button
          type="button"
          onClick={() => setDebugOpen((v) => !v)}
          aria-expanded={debugOpen}
          className="flex min-h-[44px] w-full items-center justify-between rounded-ui px-3 text-xs text-faint transition-colors hover:text-mute"
        >
          <span className="inline-flex items-center gap-2">
            <Bug className="h-3.5 w-3.5" />
            Отладка
          </span>
          {debugOpen ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </button>

        {debugOpen && (
          <div className="surface-card mt-2 space-y-5">
            <div>
              <h3 className="text-base font-bold text-ink">
                Имитация ошибок API
              </h3>
              <p className="mt-0.5 text-xs text-mute">
                Включите переключатель, чтобы следующий запрос к API вернул выбранную ошибку.
              </p>

              <div className="mt-3 divide-y divide-rule">
                {DEBUG_ERRORS.map((item) => {
                  const active = debugState.forcedError === item.code;
                  return (
                    <div
                      key={item.code}
                      className="flex min-h-[58px] items-center justify-between gap-4 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="font-mono-data text-xs font-bold text-ink">
                          {item.title}
                        </p>
                        <p className="mt-0.5 text-xs text-mute">
                          {item.description}
                        </p>
                      </div>
                      <ToggleSwitch
                        checked={active}
                        label={item.title}
                        onChange={() =>
                          applyDebugPatch({
                            forcedError: active ? null : item.code,
                          })
                        }
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="border-t border-rule pt-4">
              <h3 className="text-base font-bold text-ink">
                Отсутствующие данные сервера
              </h3>
              <div className="mt-2 divide-y divide-rule">
                {(
                  [
                    {
                      key: 'nullCpuTemp',
                      title: 'Температура CPU = null',
                      desc: 'Скрывает шкалу, статус и линию температуры',
                    },
                    {
                      key: 'emptySystemHistory',
                      title: 'Пустая история системы',
                      desc: 'Возвращает [] из api.system.getHistory()',
                    },
                    {
                      key: 'emptyCameraSnapshot',
                      title: 'Нет снимка камеры',
                      desc: 'snapshotUrl и capturedAt равны null',
                    },
                    {
                      key: 'nullMediaTrack',
                      title: 'Нет данных о треке',
                      desc: 'track равен null при запущенном плеере',
                    },
                  ] as const
                ).map((item) => (
                  <div
                    key={item.key}
                    className="flex min-h-[58px] items-center justify-between gap-4 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-ink">
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-xs text-mute">
                        {item.desc}
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={debugState[item.key]}
                      label={item.title}
                      onChange={() =>
                        applyDebugPatch({[item.key]: !debugState[item.key]})
                      }
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>
      )}
      </div>
    </div>
  );
};
