import type { NationDef } from '@veka/content';

// Keep the same hue for map pieces, the HUD and forecast. Lift dark national
// colours enough to separate the silhouettes from the night map.
export function armyColors(nation?: NationDef | null) {
  const color = nation?.color ?? '#687989';
  const value = parseInt(color.slice(1), 16);
  const r = value >> 16, g = (value >> 8) & 255, b = value & 255;
  const channel = (c: number) => Math.min(255, Math.round(c * 1.09 + 13));
  const fill = 'rgb(' + [r,g,b].map(channel).join(',') + ')';
  const ink = .299 * channel(r) + .587 * channel(g) + .114 * channel(b) > 145 ? '#152130' : '#fff7e9';
  return { fill, ink };
}
