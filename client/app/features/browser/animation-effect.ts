import { effect } from 'nsh';

// Capture reactive inputs together, then start the animation outside the graph run.
export function animationEffect<T>(read: () => T, start: (value: T) => void | (() => void)) {
  effect(() => {
    const value = read();
    let cancelled = false, stop: void | (() => void);
    queueMicrotask(() => { if (!cancelled) stop = start(value); });
    return () => { cancelled = true; stop?.(); };
  });
}
