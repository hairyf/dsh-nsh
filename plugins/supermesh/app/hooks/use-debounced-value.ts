import { cleanup, effect, signal } from "nsh";

export function useDebouncedValue<T>(getValue: () => T, delay = 200): () => T {
  const debounced = signal<T>(getValue());
  effect(() => {
    const val = getValue();
    const timer = setTimeout(() => debounced.set(val), delay);
    cleanup(() => clearTimeout(timer));
  });
  return debounced;
}
