import React from 'react';
import {parseMarkdown, urlPieces, type Block, type Inline, type ListBlock} from './markdown.ts';

/** Знак, который должен стоять вплотную к коду: «ssh;», а не «ssh ;». */
const PUNCTUATION = /^[.,;:!?)»]/;

/** Строчные части ответа. Всё собирается из элементов React — готовой разметки в страницу не попадает. */
function renderInline(parts: Inline[]): React.ReactNode {
  return parts.map((part, index) => {
    switch (part.type) {
      case 'bold':
        return <strong key={index}>{renderInline(part.children)}</strong>;
      case 'em':
        // Курсива в интерфейсе нет: выделенное остаётся обычным текстом, но без звёздочек.
        return <React.Fragment key={index}>{renderInline(part.children)}</React.Fragment>;
      case 'code': {
        // Поле справа убирается перед знаком препинания, иначе между кодом и запятой видна щель.
        const next = parts[index + 1];
        const tight = next?.type === 'text' && PUNCTUATION.test(next.text);
        return (
          <code key={index} className={`bg-wash font-mono text-[0.9em] [overflow-wrap:anywhere] ${tight ? 'pl-0.5' : 'px-0.5'}`}>
            {part.text}
          </code>
        );
      }
      case 'link':
        return (
          <a key={index} href={part.href} target="_blank" rel="noopener noreferrer" className="link">
            {part.bare
              ? // Голый адрес переносится после косой черты, а не посреди слова.
                urlPieces(part.text).map((piece, at) => (
                  <React.Fragment key={at}>
                    {at > 0 && <wbr />}
                    {piece}
                  </React.Fragment>
                ))
              : part.text}
          </a>
        );
      default:
        return <React.Fragment key={index}>{part.text}</React.Fragment>;
    }
  });
}

/**
 * Список: тире или номер висит слева, текст пункта ровной колонкой. На широком экране значки
 * вынесены на поле (28 px = значок и отступ), и текст списка стоит на одной вертикали с абзацами;
 * на телефоне поля нет, там список с отступом.
 */
const List: React.FC<{list: ListBlock; nested?: boolean}> = ({list, nested = false}) => {
  const Tag = list.ordered ? 'ol' : 'ul';
  return (
    <Tag className={nested ? 'mt-1 space-y-1' : 'space-y-1 lg:-ml-7'}>
      {list.items.map((item, index) => (
        <li key={index} className="flex gap-2">
          <span aria-hidden="true" className="w-5 shrink-0 text-mute tabular-nums lg:text-right">
            {list.ordered ? `${list.start + index}.` : '—'}
          </span>
          <div className="min-w-0 flex-1 whitespace-pre-line">
            {renderInline(item.inline)}
            {item.children && <List list={item.children} nested />}
          </div>
        </li>
      ))}
    </Tag>
  );
};

function renderBlock(block: Block): React.ReactNode {
  switch (block.type) {
    case 'heading':
      return <p className="font-bold">{renderInline(block.inline)}</p>;
    case 'list':
      return <List list={block} />;
    case 'code':
      // Длинная строка кода прокручивается внутри блока и не раздвигает экран.
      return <pre className="max-w-full overflow-x-auto bg-wash p-3 font-mono text-xs leading-relaxed">{block.text}</pre>;
    default:
      return <p className="whitespace-pre-line">{renderInline(block.inline)}</p>;
  }
}

/** Подзаголовок вида «**Что сейчас**» — абзац из одного жирного куска. Модель пишет их чаще, чем «#». */
const isHeading = (block: Block | undefined) =>
  block?.type === 'heading' || (block?.type === 'paragraph' && block.inline.length === 1 && block.inline[0].type === 'bold');

/**
 * Ответ помощника: абзацы, списки, код. Разбор — в markdown.ts, здесь только вид.
 * Отступы считаются по соседям: подзаголовок прижат к своему тексту (4 px) и отодвинут
 * от предыдущего (28 px) — внутреннее меньше внешнего.
 */
export const Answer: React.FC<{text: string}> = ({text}) => {
  const blocks = React.useMemo(() => parseMarkdown(text), [text]);
  return (
    <div className="break-words text-[15px] leading-[1.5] text-ink sm:text-base sm:leading-relaxed">
      {blocks.map((block, index) => (
        <div key={index} className={index === 0 ? '' : isHeading(block) ? 'mt-4 sm:mt-6' : isHeading(blocks[index - 1]) ? 'mt-1' : 'mt-2 sm:mt-2.5'}>
          {renderBlock(block)}
        </div>
      ))}
    </div>
  );
};
