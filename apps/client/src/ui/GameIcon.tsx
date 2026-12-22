import type { CSSProperties } from 'react';
import { GAME_ICON_PATHS, type GameIconName } from './gameIconPaths';

export type { GameIconName } from './gameIconPaths';

export function isGameIcon(name: string): name is GameIconName {
  return name in GAME_ICON_PATHS;
}

/** Цвета доходов на белых панелях, значения в styles.css. Для тёмных плашек карты есть свои в terrainPainter. */
export const YIELD_COLORS = {
  food: 'var(--food)',
  production: 'var(--prod)',
  gold: 'var(--gold)',
  science: 'var(--sci)',
  culture: 'var(--cul)',
} as const;

export type YieldKey = keyof typeof YIELD_COLORS;

export const YIELD_LABELS: Record<YieldKey, string> = {
  food: 'Еда',
  production: 'Производство',
  gold: 'Золото',
  science: 'Наука',
  culture: 'Культура',
};

export function GameIcon({
  name,
  size = 20,
  color = 'currentColor',
  className,
  style,
}: {
  name: string;
  size?: number;
  color?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const d = isGameIcon(name) ? GAME_ICON_PATHS[name] : GAME_ICON_PATHS.city;
  return (
    <svg
      viewBox="0 0 512 512"
      width={size}
      height={size}
      className={className}
      style={{ flexShrink: 0, display: 'block', ...style }}
      aria-hidden="true"
    >
      <path d={d} fill={color} />
    </svg>
  );
}

export function YieldIcon({ kind, size = 18 }: { kind: YieldKey; size?: number }) {
  return <GameIcon name={kind} size={size} color={YIELD_COLORS[kind]} />;
}
