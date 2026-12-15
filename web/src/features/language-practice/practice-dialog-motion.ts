import type { CSSProperties } from 'react';

export function practiceDialogOrigin(trigger?: HTMLElement | null) {
  if (!trigger) return undefined;
  const { left, top, width, height } = trigger.getBoundingClientRect();
  return {
    '--practice-origin-x': `${left + width / 2 - window.innerWidth / 2}px`,
    '--practice-origin-y': `${top + height / 2 - window.innerHeight / 2}px`,
  } as CSSProperties;
}
