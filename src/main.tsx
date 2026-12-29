import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import '@fontsource-variable/onest/wght.css';
import '@fontsource/pt-sans/cyrillic-400.css';
import '@fontsource/pt-sans/cyrillic-400-italic.css';
import '@fontsource/pt-sans/cyrillic-700.css';
import '@fontsource/pt-sans/latin-400.css';
import '@fontsource/pt-sans/latin-400-italic.css';
import '@fontsource/pt-sans/latin-700.css';
import '@fontsource/pt-serif/cyrillic-400.css';
import '@fontsource/pt-serif/cyrillic-400-italic.css';
import '@fontsource/pt-serif/cyrillic-700.css';
import '@fontsource/pt-serif/latin-400.css';
import '@fontsource/pt-serif/latin-400-italic.css';
import '@fontsource/pt-serif/latin-700.css';
import './index.css';
// Виды экранов: у каждого свой файл, подключаются после общих правил.
import './themes/tables.css';
import './themes/text.css';
import './themes/charts.css';
import './themes/tj.css';
import './themes/minimal.css';
import './themes/dashboard.css';
import './themes/avant.css';

// Регистрация сервис-воркера для кэширования оболочки PWA
if ('serviceWorker' in navigator) {
  try {
    registerSW({immediate: true});
  } catch {
    // Игнорируем в средах без поддержки Service Worker
  }
}

createRoot(document.getElementById('root')!).render(<App />);
