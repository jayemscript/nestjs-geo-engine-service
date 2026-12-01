"use client";

import { useEffect, useRef, type ReactNode } from 'react';

export function CopyTextButton({ text }: { text: string }) {
  const copy = async (button: HTMLButtonElement) => {
    const original = button.textContent ?? 'Copy';
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Copy failed';
    }
    window.setTimeout(() => { if (button.isConnected) button.textContent = original; }, 1600);
  };
  return <button type="button" className="api-code-copy" onClick={(event) => void copy(event.currentTarget)}>Copy</button>;
}

export function CopyCodeButtons({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = root.current;
    if (!container) return;
    const handleClick = async (event: MouseEvent) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-copy-code]');
      if (!button || !container.contains(button)) return;
      const code = button.parentElement?.querySelector('pre code')?.textContent ?? '';
      const original = button.textContent ?? 'Copy';
      try {
        await navigator.clipboard.writeText(code);
        button.textContent = 'Copied';
      } catch {
        button.textContent = 'Copy failed';
      }
      window.setTimeout(() => { if (button.isConnected) button.textContent = original; }, 1600);
    };
    container.addEventListener('click', handleClick);
    return () => container.removeEventListener('click', handleClick);
  }, []);
  return <div ref={root} className="min-w-0 w-full">{children}</div>;
}
