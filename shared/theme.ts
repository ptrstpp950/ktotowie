export type Theme = 'classic' | 'christmas';

export function resolveTheme(value: unknown): Theme {
  return value === 'classic' ? 'classic' : 'christmas';
}
