import React from 'react';

/** Кот — знак Pi Control: «π» с ушами и хвостом. Красится в цвет текста, глаза — просветы. */
export const Logo: React.FC<{className?: string}> = ({className = ''}) => (
  <svg viewBox="72 88 384 340" aria-hidden="true" className={className} fill="currentColor">
    <path
      fillRule="evenodd"
      d="M84 124l44 44h44l44-44v88h172v204h-60V292H204v124h-60V262a60 60 0 0 1-60-60zM114 206a12 12 0 1 0 24 0a12 12 0 1 0-24 0zM162 206a12 12 0 1 0 24 0a12 12 0 1 0-24 0z"
    />
    <path d="M372 236c70 0 72-60 56-130" fill="none" stroke="currentColor" strokeWidth="40" />
  </svg>
);
