import React, {useState} from 'react';
import {Download, Share, X} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return (
      <p className="text-xs text-emerald-600 dark:text-emerald-400">
        Приложение установлено на устройство
      </p>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[13px] bg-[#0D9488] px-4 py-2.5 text-sm font-semibold text-white transition-transform active:scale-[0.98] dark:bg-[#14B8A6] dark:text-[#071513]"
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
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[13px] bg-slate-100 px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-200 dark:bg-white/[0.08] dark:text-slate-100"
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
              className="animate-backdrop fixed inset-0 bg-black/60 backdrop-blur-sm"
              onClick={() => setShowIOSGuide(false)}
            />
            <div className="animate-sheet-up surface-card relative z-10 w-full max-w-sm rounded-t-[24px] p-5 pb-safe sm:rounded-[24px]">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900 dark:text-[#EEF2F6]">
                  Установка на iPhone и iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Закрыть"
                  className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-400"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <ol className="mt-3 space-y-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                <li>1. Нажмите кнопку «Поделиться» в нижней панели Safari.</li>
                <li>2. Прокрутите список и выберите «На экран „Домой“».</li>
                <li>3. Подтвердите установку кнопкой «Добавить».</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 min-h-[48px] w-full rounded-[13px] bg-[#0D9488] text-sm font-semibold text-white dark:bg-[#14B8A6] dark:text-[#071513]"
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
    <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
      Откройте меню браузера и выберите «Установить приложение» для запуска в отдельном окне.
    </p>
  );
};
