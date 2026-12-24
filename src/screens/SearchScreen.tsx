import React, {useMemo, useState} from 'react';
import {api} from '../api/client';
import {useApp} from '../context/AppContext';
import {useApiQuery} from '../hooks/useApiQuery';
import {modules} from '../modules';
import {buildSearchIndex, search, type SearchItem} from './search';

/** Поле общего поиска с результатами: разделы, настройки, контейнеры, справка. */
export const SearchBox: React.FC<{autoFocus?: boolean}> = ({autoFocus}) => {
  const {navigateTo} = useApp();
  const [query, setQuery] = useState('');
  const containers = useApiQuery('docker_containers', api.docker.list);
  const index = useMemo(
    () => buildSearchIndex({modules: modules.map(({id, title}) => ({id, title})), containers: containers.data ?? []}),
    [containers.data]
  );
  const found = useMemo(() => search(index, query), [index, query]);
  const groups = found.reduce<[SearchItem['group'], SearchItem[]][]>((list, item) => {
    const last = list[list.length - 1];
    if (last && last[0] === item.group) last[1].push(item);
    else list.push([item.group, [item]]);
    return list;
  }, []);

  return (
    <div>
      <label className="block">
        <span className="text-sm text-mute">Поиск по приложению</span>
        <input
          type="search"
          autoFocus={autoFocus}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Раздел, настройка, контейнер, статья справки"
          className="mt-1 min-h-[44px] w-full rounded-ui border border-rule bg-paper px-3 text-base text-ink outline-none focus:border-ink"
        />
      </label>
      {query.trim() !== '' && found.length === 0 && (
        <p className="mt-3 text-base text-mute">По запросу «{query.trim()}» ничего нет. Попробуйте другое слово или спросите помощника.</p>
      )}
      {groups.map(([group, items]) => (
        <section key={group} className="mt-5">
          <h2 className="text-xs tracking-wide text-mute uppercase">{group}</h2>
          <ul className="mt-1 divide-y divide-rule border-t border-rule">
            {items.map((item) => (
              <li key={`${item.group}:${item.title}`}>
                <button type="button" onClick={() => navigateTo(item.route)} className="flex min-h-[48px] w-full flex-col justify-center py-1.5 text-left">
                  <span className="link text-base font-bold">{item.title}</span>
                  {item.note && <span className="mt-0.5 line-clamp-2 text-sm text-mute">{item.note}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
};

export const SearchScreen: React.FC = () => (
  <div className="max-w-2xl">
    <SearchBox autoFocus />
  </div>
);
