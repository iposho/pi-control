import React, {useState} from 'react';
import {ShoppingCart} from 'lucide-react';
import {api} from '../../api/client';
import {ErrorState, ScreenSkeleton, WidgetSkeleton} from '../../components/States';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';
import '@fontsource/onest/cyrillic-400.css';
import '@fontsource/onest/latin-400.css';
import '@fontsource/onest/cyrillic-700.css';
import '@fontsource/onest/latin-700.css';
import '@fontsource/pt-serif/cyrillic-400.css';
import '@fontsource/pt-serif/latin-400.css';
import './shopping.css';

const headline = (count: number) => {
  if (count === 0) return 'Всё куплено';
  const last = count % 10;
  const teen = count % 100 >= 11 && count % 100 <= 14;
  const word = !teen && last === 1 ? 'покупка' : !teen && last >= 2 && last <= 4 ? 'покупки' : 'покупок';
  return `Осталось ${count}\u00a0${word}`;
};

const useList = () => useApiQuery('shopping_list', api.shopping.get);

const ShoppingWidget: React.FC = () => {
  const {data, loading, error, refetch} = useList();
  if (loading) return <WidgetSkeleton />;
  if (error || !data) return <ErrorState compact message={error ?? 'Список не отвечает'} onRetry={() => void refetch()} />;
  return (
    <div className="surface-card flex h-full flex-col gap-2">
      <span className="text-base font-bold text-ink">Покупки</span>
      <p className="text-sm text-mute">{data.items.map((item) => item.title).join(', ') || 'Список пуст'}</p>
    </div>
  );
};

const ShoppingScreen: React.FC = () => {
  const {data, loading, error, refetch} = useList();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [bought, setBought] = useState<{id: string; title: string} | null>(null);

  if (loading) return <ScreenSkeleton />;
  if (error || !data) return <ErrorState message={error ?? 'Список не отвечает'} onRetry={() => void refetch()} />;

  const change = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setFailure(null);
    try {
      await action();
      await refetch();
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Не получилось');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="shop">
      <h2>{headline(data.items.length)}</h2>

      {data.items.length === 0 ? (
        <p>Скажите дома «добавь молоко в&nbsp;список покупок» или напишите здесь.</p>
      ) : (
        <>
          <p className="shop-hint">Нажмите на&nbsp;купленное, чтобы вычеркнуть.</p>
          <ul>
            {data.items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="shop-item"
                  disabled={busy}
                  onClick={() =>
                    void change(async () => {
                      await api.shopping.done(item.id);
                      setBought(item);
                    })
                  }
                  aria-label={`Куплено: ${item.title}`}
                >
                  {item.title}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {bought && (
        <p className="shop-state" role="status">
          Вычеркнули «{bought.title}».{' '}
          <button
            type="button"
            className="shop-link"
            disabled={busy}
            onClick={() =>
              void change(async () => {
                await api.shopping.undo(bought.id);
                setBought(null);
              })
            }
          >
            Вернуть
          </button>
        </p>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!title.trim()) return;
          void change(async () => {
            await api.shopping.add(title);
            setTitle('');
          });
        }}
      >
        <label htmlFor="shop-new">Что ещё купить</label>
        <div>
          <input id="shop-new" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} />
          <button type="submit" disabled={busy}>
            Добавить
          </button>
        </div>
      </form>
      {failure && (
        <p className="shop-state shop-error" role="alert">
          {failure}
        </p>
      )}
    </div>
  );
};

export const shoppingModule: AppModule = {
  id: 'shopping',
  title: 'Покупки',
  icon: ShoppingCart,
  Widget: ShoppingWidget,
  Screen: ShoppingScreen,
};
