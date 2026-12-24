import React from 'react';
import {splitReading} from '../utils/reading';

/** Показание, у которого при выходе из нормы красится только число: единица остаётся обычной. */
export const Reading: React.FC<{text: string; bad?: boolean; badClass?: string; className?: string}> = ({
  text,
  bad = false,
  badClass = 'font-bold text-danger',
  className,
}) => {
  const [value, unit] = splitReading(text);
  return (
    <span className={className}>
      <span className={bad ? badClass : undefined}>{value}</span>
      {unit}
    </span>
  );
};
