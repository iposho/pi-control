import React, {useState} from 'react';
import {Download, Share, X} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return (
      <p className="text-xs text-ok">
        Приложение установлено на устройство
      </p>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-ui bg-accent px-4 py-2.5 text-sm font-bold text-on-accent"
      >
        <Download className="h-4 w-4" />
        Установить Pi Control
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-ui bg-wash px-4 py-2.5 text-sm font-medium text-ink transition-colors hover:bg-wash-2"
        >
          <Share className="h-4 w-4" />
          Добавить на экран «Домой»
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center sm:items-center"
            role="dialog"
            aria-modal="true"
          >
            <div
              className="animate-backdrop fixed inset-0 bg-black/45"
              onClick={() => setShowIOSGuide(false)}
            />
            <div className="animate-sheet-up sheet relative z-10 w-full max-w-sm pb-safe">
              <div className="flex items-center justify-between">
                <h3 className="section-title text-ink">
                  Установка на iPhone и iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Закрыть"
                  className="flex h-11 w-11 items-center justify-center rounded-ui text-faint"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <ol className="mt-3 space-y-2 text-sm leading-relaxed text-mute">
                <li>1. Нажмите кнопку «Поделиться» в нижней панели Safari.</li>
                <li>2. Прокрутите список и выберите «На экран „Домой“».</li>
                <li>3. Подтвердите установку кнопкой «Добавить».</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 min-h-[48px] w-full rounded-ui bg-accent text-sm font-bold text-on-accent"
              >
                Понятно
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <p className="text-xs leading-relaxed text-mute">
      Откройте меню браузера и выберите «Установить приложение» для запуска в отдельном окне.
    </p>
  );
};
