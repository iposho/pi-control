/**
 * Push-уведомления на этом устройстве: подписка браузера и её регистрация на сервере.
 */
import type {NotificationSettings} from '../context/AppContext';
import {request} from './http';

/** unsupported — браузер не умеет; denied — запрещено в настройках браузера. */
export type PushState = 'unsupported' | 'denied' | 'off' | 'on';

function supported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!supported()) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

function decodeKey(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export async function getPushState(): Promise<PushState> {
  const reg = await registration();
  if (!reg) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return (await reg.pushManager.getSubscription()) ? 'on' : 'off';
}

/** Тихие часы для сервера: null — выключены. */
export type QuietChoice = {from: string; to: string} | null;

export const quietChoice = (hours: {enabled: boolean; from: string; to: string}): QuietChoice =>
  hours.enabled && hours.from !== hours.to ? {from: hours.from, to: hours.to} : null;

/** Включает уведомления: спрашивает разрешение, подписывает браузер, сообщает серверу. */
export async function enablePush(prefs: NotificationSettings, quiet: QuietChoice = null): Promise<PushState> {
  const reg = await registration();
  if (!reg) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';

  const {publicKey} = await request<{publicKey: string | null}>('GET', '/notifications/config');
  if (!publicKey) throw new Error('Уведомления на сервере не настроены');

  let subscription = await reg.pushManager.getSubscription();
  subscription ??= await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: decodeKey(publicKey),
  });
  try {
    await request('POST', '/notifications/subscribe', {subscription: subscription.toJSON(), prefs, quiet});
  } catch (error) {
    // Сервер о подписке не узнал — не оставляем её висеть в браузере.
    await subscription.unsubscribe().catch(() => {});
    throw error;
  }
  return 'on';
}

export async function disablePush(): Promise<void> {
  const subscription = await (await registration())?.pushManager.getSubscription();
  if (!subscription) return;
  await request('POST', '/notifications/unsubscribe', {endpoint: subscription.endpoint}).catch(
    () => {}
  );
  await subscription.unsubscribe();
}

/** Передаёт серверу новый выбор событий, если уведомления на устройстве включены. */
export async function syncPushPrefs(prefs: NotificationSettings, quiet: QuietChoice = null): Promise<void> {
  const subscription = await (await registration())?.pushManager.getSubscription();
  if (!subscription) return;
  await request('POST', '/notifications/subscribe', {subscription: subscription.toJSON(), prefs, quiet});
}

export async function sendTestPush(): Promise<void> {
  await request('POST', '/notifications/test');
}
