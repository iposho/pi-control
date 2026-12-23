import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Регистрация сервис-воркера для кэширования оболочки PWA
if ('serviceWorker' in navigator) {
  try {
    registerSW({immediate: true});
  } catch {
    // Игнорируем в средах без поддержки Service Worker
  }
}

createRoot(document.getElementById('root')!).render(<App />);
