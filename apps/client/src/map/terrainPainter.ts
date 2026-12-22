import {
  NATION_BY_ID,
  RESOURCES,
  type NationId,
  type ResourceId,
  type TerrainId,
} from '@veka/content';
import type { PlayerView, TileView } from '@veka/protocol';
import { GAME_ICON_PATHS, type GameIconName } from '../ui/gameIconPaths';

/** Светлые цвета доходов для тёмных плашек на карте. */
const MAP_YIELD_COLORS = { food: '#8fd062', production: '#f0a35a', gold: '#f5cf5b' } as const;
import { HEX_DIRS, HEX_SIZE, axialToPixel, computeTileYields, tileKey } from './hexMath';

/**
 * Статичный слой карты: рельеф, реки, дороги, улучшения, границы и туман.
 * Рисуется в кэш и пересобирается только при смене данных или камеры.
 */

type Ctx = CanvasRenderingContext2D;
interface Pt { x: number; y: number }
export interface WorldRect { x: number; y: number; w: number; h: number }

export const HIDDEN_COLOR = '#1b272d';

const GROUND: Record<TerrainId, string> = {
  grassland: '#8bab54',
  plains: '#c9b565',
  forest: '#6d9149',
  hills: '#a79a62',
  desert: '#e6d09a',
  coast: '#59a9bb',
  ocean: '#2f6d8e',
  mountain: '#98917f',
};

const WATER: ReadonlySet<string> = new Set(['coast', 'ocean']);
const isWater = (t: TileView | undefined) => Boolean(t?.terrain && WATER.has(t.terrain));
const isLand = (t: TileView | undefined) => Boolean(t?.terrain && !WATER.has(t.terrain));

/** Направление HEX_DIRS -> номер ребра (ребро 0 справа, далее по часовой стрелке). */
export const dirToEdge = (d: number) => (6 - d) % 6;

export function rand(a: number, b: number, salt = 0): number {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(salt + 11, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const cornerOffsets: Pt[] = Array.from({ length: 6 }, (_, i) => {
  const a = (Math.PI / 180) * (60 * i - 30);
  return { x: HEX_SIZE * Math.cos(a), y: HEX_SIZE * Math.sin(a) };
});

/** Вершины и середины рёбер слегка смещены одинаково для обеих соседних клеток, поэтому берег живой, а щелей нет. */
function vertex(cx: number, cy: number, i: number): Pt {
  const o = cornerOffsets[i % 6]!;
  const x = cx + o.x;
  const y = cy + o.y;
  const kx = Math.round(x);
  const ky = Math.round(y);
  return { x: x + (rand(kx, ky, 1) - 0.5) * 5, y: y + (rand(kx, ky, 2) - 0.5) * 5 };
}

function edgeControl(cx: number, cy: number, i: number): Pt {
  const a = cornerOffsets[i % 6]!;
  const b = cornerOffsets[(i + 1) % 6]!;
  const x = cx + (a.x + b.x) / 2;
  const y = cy + (a.y + b.y) / 2;
  const kx = Math.round(x);
  const ky = Math.round(y);
  return { x: x + (rand(kx, ky, 3) - 0.5) * 15, y: y + (rand(kx, ky, 4) - 0.5) * 15 };
}

function addWobblyHex(path: Path2D, cx: number, cy: number) {
  const v0 = vertex(cx, cy, 0);
  path.moveTo(v0.x, v0.y);
  for (let i = 0; i < 6; i++) {
    const c = edgeControl(cx, cy, i);
    const v = vertex(cx, cy, i + 1);
    path.quadraticCurveTo(c.x, c.y, v.x, v.y);
  }
  path.closePath();
}

function addWobblyEdge(path: Path2D, cx: number, cy: number, i: number) {
  const a = vertex(cx, cy, i);
  const c = edgeControl(cx, cy, i);
  const b = vertex(cx, cy, i + 1);
  path.moveTo(a.x, a.y);
  path.quadraticCurveTo(c.x, c.y, b.x, b.y);
}

export function addHex(path: Path2D | Ctx, cx: number, cy: number, scale = 1) {
  for (let i = 0; i < 6; i++) {
    const o = cornerOffsets[i]!;
    if (i === 0) path.moveTo(cx + o.x * scale, cy + o.y * scale);
    else path.lineTo(cx + o.x * scale, cy + o.y * scale);
  }
  path.closePath();
}

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

/* ---------------------------------- Спрайты ---------------------------------- */

export interface Sprite { img: HTMLCanvasElement; w: number; h: number }
const SPRITE_SCALE = 4;
const spriteCache = new Map<string, Sprite>();

/** Рисует спрайт один раз. Начало координат внизу по центру. */
export function sprite(key: string, w: number, h: number, draw: (ctx: Ctx) => void): Sprite {
  let s = spriteCache.get(key);
  if (!s) {
    const img = makeCanvas(w * SPRITE_SCALE, h * SPRITE_SCALE);
    const ctx = img.getContext('2d')!;
    ctx.scale(SPRITE_SCALE, SPRITE_SCALE);
    ctx.translate(w / 2, h - 3);
    draw(ctx);
    s = { img, w, h };
    if (spriteCache.size > 400) spriteCache.clear();
    spriteCache.set(key, s);
  }
  return s;
}

export function stamp(ctx: Ctx, s: Sprite, x: number, y: number, scale = 1) {
  ctx.drawImage(s.img, x - (s.w * scale) / 2, y - (s.h - 3) * scale, s.w * scale, s.h * scale);
}

function poly(ctx: Ctx, pts: [number, number][], fill: string) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.fill();
}

function shadow(ctx: Ctx, x: number, y: number, rx: number, ry: number, a = 0.24) {
  ctx.fillStyle = `rgba(28, 36, 20, ${a})`;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

function treeSprite(variant: number): Sprite {
  if (variant < 3) {
    return sprite(`conifer${variant}`, 16, 25, (ctx) => {
      shadow(ctx, 2, 0, 6, 2);
      ctx.fillStyle = '#5a4028';
      ctx.fillRect(-0.9, -4, 1.8, 4);
      const tone = [['#2c5a37', '#477c45'], ['#34643a', '#558a4a'], ['#264f38', '#3f7348']][variant]!;
      for (const [y, w, h] of [[-3, 5.6, 9], [-8, 4.5, 8], [-13, 3.2, 7]] as const) {
        poly(ctx, [[-w, y], [0, y - h], [w, y]], tone[0]!);
        poly(ctx, [[-w, y], [0, y - h], [-0.2 * w, y]], tone[1]!);
      }
    });
  }
  return sprite(`leaf${variant}`, 18, 22, (ctx) => {
    shadow(ctx, 2, 0, 7, 2.2);
    ctx.fillStyle = '#5a4028';
    ctx.fillRect(-1, -6, 2, 6);
    const [dark, mid, lit] = variant === 3 ? ['#3a6a34', '#528840', '#79a851'] : ['#456f2f', '#62903d', '#8fb655'];
    const blob = (x: number, y: number, r: number, c: string) => {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    };
    blob(-2.4, -8, 4.6, dark);
    blob(3, -8, 4.4, dark);
    blob(0.4, -12, 4.8, dark);
    blob(-1.5, -9.4, 4, mid);
    blob(0, -13, 3.6, mid);
    blob(-2.2, -11.8, 2.3, lit);
    blob(0, -14.6, 1.6, lit);
  });
}

function hillSprite(variant: number): Sprite {
  return sprite(`hill${variant}`, 46, 26, (ctx) => {
    const w = 17 + variant * 2;
    const h = 14 + variant * 2;
    shadow(ctx, 3, 0, w, 3, 0.25);
    const g = ctx.createLinearGradient(-w, -h, w, 0);
    g.addColorStop(0, '#c9bd80');
    g.addColorStop(0.45, '#a59559');
    g.addColorStop(1, '#6f6238');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-w, 0);
    ctx.bezierCurveTo(-w * 0.75, -h * 0.55, -w * 0.42, -h, -1, -h);
    ctx.bezierCurveTo(w * 0.4, -h, w * 0.7, -h * 0.5, w, 0);
    ctx.quadraticCurveTo(0, 3, -w, 0);
    ctx.fill();
    ctx.strokeStyle = 'rgba(72, 58, 28, 0.55)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-w, 0);
    ctx.bezierCurveTo(-w * 0.75, -h * 0.55, -w * 0.42, -h, -1, -h);
    ctx.bezierCurveTo(w * 0.4, -h, w * 0.7, -h * 0.5, w, 0);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(72, 58, 28, 0.35)';
    ctx.lineWidth = 0.8;
    for (const [x, y, l] of [[3, -h * 0.72, 5], [7, -h * 0.46, 5], [1, -h * 0.4, 4]] as const) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + l * 0.4, y + 2, x + l, y + 5);
      ctx.stroke();
    }
  });
}

function mountainSprite(variant: number): Sprite {
  return sprite(`mountain${variant}`, 84, 66, (ctx) => {
    shadow(ctx, 5, -1, 33, 6, 0.3);
    const peak = (px: number, h: number, w: number, salt: number) => {
      const jag = (n: number) => (rand(salt, n, variant) - 0.5) * 5;
      const left: [number, number][] = [[px - w, 0], [px - w * 0.62 + jag(1), -h * 0.42], [px - w * 0.3 + jag(2), -h * 0.7], [px, -h]];
      const right: [number, number][] = [[px, -h], [px + w * 0.28 + jag(3), -h * 0.66], [px + w * 0.6 + jag(4), -h * 0.36], [px + w, 0]];
      const ridge: [number, number][] = [[px + 2 + jag(5), -h * 0.62], [px - 2 + jag(6), -h * 0.32], [px + 4, 0]];
      poly(ctx, [...left, ...ridge], '#b0aca0');
      poly(ctx, [...right, ...ridge.slice().reverse()], '#686b6d');
      poly(ctx, [[px - w * 0.62, 0], [px - w * 0.3, -h * 0.36], [px - w * 0.12, 0]], '#8f8c82');
      poly(ctx, [[px + w * 0.2, 0], [px + w * 0.36, -h * 0.28], [px + w * 0.6, 0]], '#54575b');
      // снежная шапка
      poly(ctx, [[px, -h], [left[2]![0], left[2]![1]], [px - w * 0.12, -h * 0.62], [px - 1, -h * 0.74], [px + 2, -h * 0.58]], '#fbfcfb');
      poly(ctx, [[px, -h], [px + 2, -h * 0.58], [px + w * 0.14, -h * 0.68], [right[1]![0], right[1]![1]]], '#c3d0da');
      ctx.strokeStyle = 'rgba(38, 42, 46, 0.6)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      [...left, ...right.slice(1)].forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    };
    if (variant === 0) { peak(17, 34, 17, 5); peak(-15, 38, 17, 9); peak(1, 54, 25, 3); }
    else if (variant === 1) { peak(-17, 32, 16, 6); peak(12, 50, 24, 4); peak(-6, 40, 21, 8); }
    else { peak(18, 42, 17, 7); peak(-9, 56, 25, 2); peak(8, 30, 19, 12); }
  });
}

function tuftSprite(kind: 'grass' | 'plains' | 'scrub', variant: number): Sprite {
  return sprite(`tuft-${kind}${variant}`, 12, 10, (ctx) => {
    ctx.strokeStyle = kind === 'grass' ? '#5f8437' : kind === 'plains' ? '#9a8237' : '#a08a4c';
    ctx.lineWidth = 1;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4 + variant; i++) {
      const x = -4 + i * (8 / (3 + variant));
      ctx.beginPath();
      ctx.moveTo(x * 0.7, 0);
      ctx.lineTo(x, -3.2 - rand(i, variant, 5) * 3);
      ctx.stroke();
    }
  });
}

function duneSprite(variant: number): Sprite {
  return sprite(`dune${variant}`, 44, 16, (ctx) => {
    const w = 16 + variant * 2;
    poly(ctx, [[-w, 0], [-w * 0.4, -5], [2, -8], [6, -5], [3, 0]], '#f2e0ae');
    poly(ctx, [[2, -8], [6, -5], [3, 0], [w, 0], [w * 0.55, -3]], '#c9ab6b');
    ctx.strokeStyle = 'rgba(140, 108, 54, 0.5)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(-w, 0);
    ctx.quadraticCurveTo(-4, -8, 2, -8);
    ctx.quadraticCurveTo(w * 0.5, -5, w, 0);
    ctx.stroke();
  });
}

function house(ctx: Ctx, x: number, y: number, s: number, wall = '#efe2c4', roof = '#b5533a') {
  poly(ctx, [[x - 4 * s, y], [x - 4 * s, y - 4 * s], [x + 2 * s, y - 4 * s], [x + 2 * s, y]], wall);
  poly(ctx, [[x + 2 * s, y], [x + 2 * s, y - 4 * s], [x + 5 * s, y - 5 * s], [x + 5 * s, y - 1 * s]], '#b9a886');
  poly(ctx, [[x - 4.8 * s, y - 3.8 * s], [x - 1.4 * s, y - 7.6 * s], [x + 2.8 * s, y - 3.8 * s]], roof);
  poly(ctx, [[x - 1.4 * s, y - 7.6 * s], [x + 2.6 * s, y - 8.4 * s], [x + 6 * s, y - 5 * s], [x + 2.8 * s, y - 3.8 * s]], '#8d3c2b');
  ctx.fillStyle = '#5b4a34';
  ctx.fillRect(x - 1.8 * s, y - 2.4 * s, 1.5 * s, 2.4 * s);
}

function improvementSprite(kind: string): Sprite {
  return sprite(`imp-${kind}`, 64, 48, (ctx) => {
    if (kind === 'farm') {
      const field = (pts: [number, number][], base: string, line: string) => {
        poly(ctx, pts, base);
        ctx.save();
        ctx.beginPath();
        pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.clip();
        ctx.strokeStyle = line;
        ctx.lineWidth = 1;
        const [a, b, , d] = pts as [[number, number], [number, number], [number, number], [number, number]];
        for (let i = 1; i < 6; i++) {
          const t = i / 6;
          ctx.beginPath();
          ctx.moveTo(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
          ctx.lineTo(d[0] + (pts[2]![0] - d[0]) * t, d[1] + (pts[2]![1] - d[1]) * t);
          ctx.stroke();
        }
        ctx.restore();
        ctx.beginPath();
        pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        ctx.strokeStyle = 'rgba(86, 66, 28, 0.6)';
        ctx.lineWidth = 0.9;
        ctx.stroke();
      };
      field([[-26, -12], [-6, -17], [-3, -4], [-22, 0]], '#e3bd4e', '#b88d2b');
      field([[-4, -18], [20, -21], [25, -9], [-1, -5]], '#a3b84b', '#73892f');
      field([[0, -3], [24, -7], [17, 2], [-2, 2]], '#d9a743', '#a97a26');
      house(ctx, -14, -18, 1.25);
    } else if (kind === 'lumbermill') {
      house(ctx, -9, -4, 1.7, '#a97b4b', '#6b4a2c');
      for (const [x, y] of [[8, 0], [13, 0], [18, 0], [10.5, -4], [15.5, -4], [13, -8]] as const) {
        ctx.fillStyle = '#7a5231';
        ctx.beginPath();
        ctx.arc(x, y - 2.5, 2.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#e4c08a';
        ctx.beginPath();
        ctx.arc(x, y - 2.5, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (kind === 'mine') {
      poly(ctx, [[-13, 0], [-10, -13], [0, -18], [11, -13], [14, 0]], '#756a55');
      poly(ctx, [[-7, 0], [-6, -9], [0, -12], [6, -9], [7, 0]], '#1f1a15');
      ctx.strokeStyle = '#b98a50';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-7, 0);
      ctx.lineTo(-6, -10);
      ctx.lineTo(6, -10);
      ctx.lineTo(7, 0);
      ctx.stroke();
      poly(ctx, [[9, -1], [8, -7], [20, -7], [19, -1]], '#8b5a35');
      for (const [x, y] of [[11, -8], [14, -9], [17, -8]] as const) {
        ctx.fillStyle = '#e8c257';
        ctx.beginPath();
        ctx.arc(x, y, 1.9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#2b2b2b';
      ctx.beginPath();
      ctx.arc(11, 0, 1.7, 0, Math.PI * 2);
      ctx.arc(17, 0, 1.7, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // рыбацкая лодка и поплавки сети
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(0, 0, 18, 3.4, 0, 0, Math.PI * 2);
      ctx.stroke();
      poly(ctx, [[-13, -6], [13, -6], [8, 0], [-9, 0]], '#8a5632');
      poly(ctx, [[-13, -6], [13, -6], [12, -4.4], [-12, -4.4]], '#d8b27a');
      ctx.strokeStyle = '#5b3c22';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-1, -6);
      ctx.lineTo(-1, -25);
      ctx.stroke();
      poly(ctx, [[0, -24], [11, -9], [0, -9]], '#fbf4e2');
      poly(ctx, [[-2, -22], [-9, -9], [-2, -9]], '#e6d8b8');
      ctx.fillStyle = '#e2643c';
      for (const x of [-22, 20, 25]) {
        ctx.beginPath();
        ctx.arc(x, -1 + (x % 3), 1.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });
}

function ruinsSprite(): Sprite {
  return sprite('ruins', 44, 36, (ctx) => {
    shadow(ctx, 1, 0, 17, 4);
    const col = (x: number, h: number) => {
      ctx.fillStyle = '#efe6cf';
      ctx.fillRect(x - 2.2, -h, 4.4, h);
      ctx.fillStyle = '#b5a988';
      ctx.fillRect(x + 0.6, -h, 1.6, h);
      ctx.fillStyle = '#fbf5e5';
      ctx.fillRect(x - 3.2, -h - 2, 6.4, 2.4);
    };
    col(-12, 20); col(-3, 20); col(6, 11); col(14, 15);
    ctx.fillStyle = '#e3d8bb';
    ctx.fillRect(-16.5, -25, 18, 3.6);
    poly(ctx, [[-17, -25], [-7, -31], [2, -25]], '#d3c6a4');
    ctx.fillStyle = '#d9cdae';
    ctx.fillRect(1, -4, 7, 4);
  });
}

function wonderSprite(id: string): Sprite {
  return sprite(`nw-${id}`, 84, 72, (ctx) => {
    if (id === 'reef') {
      for (const [x, y, r, c] of [[-14, -14, 10, '#6fe0d2'], [10, -20, 12, '#63d3d6'], [4, -6, 10, '#83ecd8'], [-4, -26, 8, '#79e2dc']] as const) {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.ellipse(x, y, r * 1.3, r * 0.8, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      for (const [x, y, c] of [[-12, -8, '#f0716a'], [10, -14, '#f7a64f'], [0, -20, '#d56bb0'], [15, -4, '#f0716a']] as const) {
        ctx.strokeStyle = c;
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';
        for (const a of [-0.7, 0, 0.7]) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + Math.sin(a) * 8, y - Math.cos(a) * 9);
          ctx.stroke();
        }
      }
      return;
    }
    if (id === 'fountain') {
      shadow(ctx, 0, -2, 26, 7);
      ctx.fillStyle = '#e9e2cc';
      ctx.beginPath(); ctx.ellipse(0, -8, 25, 9, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#5fc9c4';
      ctx.beginPath(); ctx.ellipse(0, -9.5, 20, 6.4, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#d8cfb4';
      ctx.fillRect(-2.5, -26, 5, 18);
      ctx.beginPath(); ctx.ellipse(0, -26, 9, 3, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#c4f7f0';
      ctx.lineWidth = 1.8;
      for (const s of [-1, 1]) for (const d of [8, 14]) {
        ctx.beginPath(); ctx.moveTo(0, -28); ctx.quadraticCurveTo(s * d, -40, s * (d + 2), -11); ctx.stroke();
      }
      return;
    }
    shadow(ctx, 4, -1, 33, 6, 0.3);
    const lit = id === 'sinai' ? '#d9a566' : '#9d7a5c';
    const dark = id === 'sinai' ? '#9a6536' : '#5e4636';
    poly(ctx, [[-36, 0], [-20, -26], [-7, -52], [5, -52], [2, -30], [6, 0]], lit);
    poly(ctx, [[5, -52], [18, -28], [36, 0], [6, 0], [2, -30]], dark);
    if (id === 'kilimanjaro') {
      poly(ctx, [[-7, -52], [5, -52], [10, -42], [4, -38], [0, -43], [-5, -36], [-12, -41]], '#ffffff');
      ctx.fillStyle = '#e2592b';
      ctx.beginPath(); ctx.ellipse(-1, -52, 6, 1.8, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(235,235,235,0.7)';
      for (const [x, y, r] of [[1, -58, 4], [5, -62, 5], [10, -65, 4]] as const) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
    } else {
      ctx.fillStyle = 'rgba(255, 236, 170, 0.75)';
      ctx.beginPath(); ctx.arc(-1, -56, 5, 0, Math.PI * 2); ctx.fill();
    }
  });
}

/* ---------------------------------- Значки ---------------------------------- */

const pathCache = new Map<string, Path2D>();
export function iconPath(name: string): Path2D | null {
  const d = GAME_ICON_PATHS[name as GameIconName];
  if (!d) return null;
  let p = pathCache.get(name);
  if (!p) {
    p = new Path2D(d);
    pathCache.set(name, p);
  }
  return p;
}

export function drawIcon(ctx: Ctx, name: string, cx: number, cy: number, size: number, color: string) {
  const p = iconPath(name);
  if (!p) return;
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(size / 512, size / 512);
  ctx.fillStyle = color;
  ctx.fill(p);
  ctx.restore();
}

export const RESOURCE_COLORS: Record<ResourceId, string> = {
  silk: '#b04f94', wine: '#8e2f5c', spices: '#cf5b22', gems: '#1d8f9c', fur: '#7d5630', incense: '#8a7a1e',
  iron: '#4c5b69', horses: '#8a5a2a', oil: '#23262b',
};

/** Роскошь — светлый круг, стратегический ресурс — тёмный шестиугольник. Зелёная точка — ресурс уже подключён. */
function drawResourceBadge(ctx: Ctx, id: ResourceId, x: number, y: number, connected: boolean) {
  const def = RESOURCES[id];
  const strategic = def.kind === 'strategic';
  const r = 10.5;
  ctx.fillStyle = 'rgba(16, 20, 18, 0.35)';
  ctx.beginPath();
  ctx.arc(x, y + 1.6, r + 0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  if (strategic) {
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 3) * i;
      ctx.lineTo(x + (r + 1) * Math.cos(a), y + (r + 1) * Math.sin(a));
    }
    ctx.closePath();
  } else ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = strategic ? RESOURCE_COLORS[id] : '#fdf6e3';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = strategic ? '#e8edf0' : RESOURCE_COLORS[id];
  ctx.stroke();
  drawIcon(ctx, id, x, y, 14.5, strategic ? '#ffffff' : RESOURCE_COLORS[id]);
  if (connected) {
    ctx.fillStyle = '#4fbf5b';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(x + 8.5, y - 7.5, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

function drawYieldPips(ctx: Ctx, tile: TileView, nation: string, golden: boolean, x: number, y: number) {
  const yl = computeTileYields(tile, nation, golden);
  const items = (['food', 'production', 'gold'] as const).filter((k) => yl[k] > 0);
  if (!items.length) return;
  const step = 19;
  const w = items.length * step + 5;
  ctx.fillStyle = 'rgba(18, 26, 28, 0.82)';
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - 7, w, 14, 7);
  ctx.fill();
  ctx.font = '700 10.5px Onest, system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  items.forEach((k, i) => {
    const px = x - w / 2 + 4 + i * step;
    drawIcon(ctx, k, px + 5, y, 9.5, MAP_YIELD_COLORS[k]);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String(yl[k]), px + 11, y + 0.8);
  });
}

/* ---------------------------------- Сборка слоя ---------------------------------- */

let noiseCanvas: HTMLCanvasElement | null = null;
function getNoise(): HTMLCanvasElement {
  if (noiseCanvas) return noiseCanvas;
  const n = 256;
  const c = makeCanvas(n, n);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(n, n);
  const smooth = (x: number, y: number, step: number, salt: number) => {
    const m = n / step;
    const gx = Math.floor(x / step);
    const gy = Math.floor(y / step);
    const fx = x / step - gx;
    const fy = y / step - gy;
    const v = (a: number, b: number) => rand(a % m, b % m, salt);
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    return (v(gx, gy) * (1 - sx) + v(gx + 1, gy) * sx) * (1 - sy) + (v(gx, gy + 1) * (1 - sx) + v(gx + 1, gy + 1) * sx) * sy;
  };
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const v = smooth(x, y, 64, 1) * 0.4 + smooth(x, y, 16, 2) * 0.3 + smooth(x, y, 4, 3) * 0.2 + rand(x, y, 4) * 0.1;
      const i = (y * n + x) * 4;
      const dark = v < 0.5;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = dark ? 20 : 255;
      img.data[i + 3] = Math.min(255, Math.abs(v - 0.5) * 2 * 150);
    }
  }
  ctx.putImageData(img, 0, 0);
  noiseCanvas = c;
  return c;
}

/** Поле цветов низкого разрешения: при увеличении биомы плавно переходят друг в друга. */
function buildField(rect: WorldRect, unit: number, paint: (ctx: Ctx) => void): HTMLCanvasElement {
  const fine = makeCanvas(rect.w / unit, rect.h / unit);
  const fctx = fine.getContext('2d')!;
  fctx.setTransform(fine.width / rect.w, 0, 0, fine.height / rect.h, 0, 0);
  fctx.translate(-rect.x, -rect.y);
  paint(fctx);
  const coarse = makeCanvas(fine.width / 2, fine.height / 2);
  const cctx = coarse.getContext('2d')!;
  cctx.imageSmoothingQuality = 'high';
  cctx.drawImage(fine, 0, 0, coarse.width, coarse.height);
  const out = makeCanvas(fine.width, fine.height);
  const octx = out.getContext('2d')!;
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(coarse, 0, 0, out.width, out.height);
  return out;
}

export interface TerrainOptions {
  grid: boolean;
  resources: boolean;
  borders: boolean;
  yields: boolean;
  /** Город, клетки которого нужно подписать доходами. */
  yieldCityTiles: Set<string> | null;
}

export function paintTerrain(
  ctx: Ctx,
  view: PlayerView,
  tileMap: Map<string, TileView>,
  rect: WorldRect,
  zoom: number,
  opts: TerrainOptions,
) {
  const pad = HEX_SIZE * 2;
  const known: { t: TileView; x: number; y: number }[] = [];
  for (const t of view.tiles) {
    if (t.state === 'hidden' || !t.terrain) continue;
    const { x, y } = axialToPixel(t.q, t.r);
    if (x < rect.x - pad || x > rect.x + rect.w + pad || y < rect.y - pad || y > rect.y + rect.h + pad) continue;
    known.push({ t, x, y });
  }
  known.sort((a, b) => a.y - b.y || a.x - b.x);
  const neighbor = (t: TileView, d: number) => tileMap.get(tileKey(t.q + HEX_DIRS[d]![0], t.r + HEX_DIRS[d]![1]));

  ctx.fillStyle = HIDDEN_COLOR;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  if (!known.length) return;

  const landPath = new Path2D();
  const waterPath = new Path2D();
  const coastEdges = new Path2D();
  const gridPath = new Path2D();
  let hasLand = false;
  for (const { t, x, y } of known) {
    if (isLand(t)) {
      hasLand = true;
      addWobblyHex(landPath, x, y);
    } else {
      addHex(waterPath, x, y, 1.02);
      for (let d = 0; d < 6; d++) if (isLand(neighbor(t, d))) addWobblyEdge(coastEdges, x, y, dirToEdge(d));
    }
    addHex(gridPath, x, y);
  }

  const fill = (c: Ctx, color: string, x: number, y: number, s = 1.06) => {
    c.fillStyle = color;
    c.beginPath();
    addHex(c, x, y, s);
    c.fill();
  };

  // Вода
  const waterField = buildField(rect, 5, (c) => {
    c.fillStyle = GROUND.coast;
    c.fillRect(rect.x, rect.y, rect.w, rect.h);
    for (const { t, x, y } of known) if (t.terrain === 'ocean') fill(c, GROUND.ocean, x, y);
  });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(waterField, rect.x, rect.y, rect.w, rect.h);

  const noise = ctx.createPattern(getNoise(), 'repeat')!;
  ctx.globalAlpha = 0.2;
  ctx.fillStyle = noise;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  ctx.globalAlpha = 1;

  // Мелководье и пена у берега
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [w, c] of [[24, 'rgba(143, 214, 214, 0.32)'], [14, 'rgba(178, 232, 226, 0.42)'], [6.5, 'rgba(255, 255, 255, 0.78)']] as const) {
    ctx.lineWidth = w;
    ctx.strokeStyle = c;
    ctx.stroke(coastEdges);
  }

  // Суша
  if (hasLand) {
    const landField = buildField(rect, 5, (c) => {
      c.fillStyle = '#cdb87c';
      c.fillRect(rect.x, rect.y, rect.w, rect.h);
      for (const { t, x, y } of known) if (isLand(t)) fill(c, GROUND[t.terrain as TerrainId], x, y);
    });
    ctx.save();
    ctx.clip(landPath);
    ctx.drawImage(landField, rect.x, rect.y, rect.w, rect.h);
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = noise;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.globalAlpha = 1;
    ctx.lineWidth = 11;
    ctx.strokeStyle = 'rgba(238, 217, 160, 0.75)';
    ctx.stroke(coastEdges);
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(250, 236, 194, 0.95)';
    ctx.stroke(coastEdges);
    ctx.restore();
  }

  // Сетка
  ctx.lineWidth = opts.grid ? 1.1 : 0.8;
  ctx.strokeStyle = opts.grid ? 'rgba(24, 30, 18, 0.42)' : 'rgba(24, 30, 18, 0.17)';
  ctx.stroke(gridPath);

  // Реки
  const rivers = new Path2D();
  let hasRivers = false;
  for (const { t, x, y } of known) {
    for (const d of t.rivers ?? []) {
      hasRivers = true;
      addWobblyEdge(rivers, x, y, dirToEdge(d));
    }
  }
  if (hasRivers) {
    for (const [w, c] of [[9, 'rgba(74, 82, 44, 0.45)'], [6.6, '#3b86ad'], [2.2, 'rgba(196, 234, 244, 0.65)']] as const) {
      ctx.lineWidth = w;
      ctx.strokeStyle = c;
      ctx.stroke(rivers);
    }
  }

  // Дороги
  const roads = new Path2D();
  let hasRoads = false;
  for (const { t, x, y } of known) {
    if (!t.road && !t.city) continue;
    let linked = false;
    for (let d = 0; d < 6; d++) {
      const nt = neighbor(t, d);
      if (!nt || !(nt.road || (nt.city && t.road))) continue;
      if (t.city && !nt.road) continue;
      const p = axialToPixel(nt.q, nt.r);
      const mx = (x + p.x) / 2;
      const my = (y + p.y) / 2;
      const kx = Math.round(mx);
      const ky = Math.round(my);
      roads.moveTo(x, y + 4);
      roads.quadraticCurveTo((x + mx) / 2 + (rand(kx, ky, t.q) - 0.5) * 9, (y + my) / 2 + 4, mx, my + 2);
      hasRoads = true;
      linked = true;
    }
    if (!linked && t.road) {
      roads.moveTo(x - 9, y + 4);
      roads.lineTo(x + 9, y + 4);
      hasRoads = true;
    }
  }
  if (hasRoads) {
    ctx.lineWidth = 6.5;
    ctx.strokeStyle = 'rgba(92, 66, 34, 0.75)';
    ctx.stroke(roads);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ecd6a4';
    ctx.stroke(roads);
  }

  // Рельеф и постройки, сверху вниз
  const detail = zoom >= 0.55;
  const cityKeys = new Set<string>();
  for (const { t } of known) if (t.city) cityKeys.add(tileKey(t.q, t.r));
  for (const { t, x, y } of known) {
    const r = (n: number) => rand(t.q, t.r, n);
    if (cityKeys.has(tileKey(t.q, t.r))) continue;
    if (t.naturalWonder) {
      stamp(ctx, wonderSprite(t.naturalWonder), x, y + 22);
      continue;
    }
    switch (t.terrain) {
      case 'mountain':
        stamp(ctx, mountainSprite(Math.floor(r(1) * 3)), x, y + 25, 0.98);
        break;
      case 'hills': {
        stamp(ctx, hillSprite(Math.floor(r(1) * 3)), x - 9 + r(2) * 4, y - 6, 0.9);
        stamp(ctx, hillSprite(Math.floor(r(3) * 3)), x + 10 - r(4) * 4, y + 4, 0.95);
        if (!t.improvement) stamp(ctx, hillSprite(Math.floor(r(5) * 3)), x - 7 + r(6) * 5, y + 17, 0.95);
        break;
      }
      case 'forest': {
        const spots: [number, number][] = t.improvement
          ? [[-18, -14], [-7, -20], [5, -17], [16, -13], [-23, -2], [22, 0], [-20, 13]]
          : [[-15, -15], [-3, -20], [10, -16], [20, -8], [-22, -3], [-9, -5], [4, -4], [15, 3], [-17, 9], [-4, 10], [9, 14], [-10, 21], [2, 25]];
        spots.forEach(([dx, dy], i) => {
          if (!detail && i % 2) return;
          const v = r(20 + i) < 0.55 ? Math.floor(r(40 + i) * 3) : 3 + Math.floor(r(60 + i) * 2);
          stamp(ctx, treeSprite(v), x + dx + (r(80 + i) - 0.5) * 6, y + dy + 5 + (r(100 + i) - 0.5) * 4, 0.92 + r(120 + i) * 0.25);
        });
        break;
      }
      case 'desert':
        stamp(ctx, duneSprite(Math.floor(r(1) * 3)), x - 8 + r(2) * 8, y - 7);
        if (!t.improvement) stamp(ctx, duneSprite(Math.floor(r(3) * 3)), x + 6 - r(4) * 8, y + 13);
        break;
      case 'grassland':
      case 'plains':
        if (detail) {
          const kind = t.terrain === 'grassland' ? 'grass' : 'plains';
          for (let i = 0; i < 6; i++) {
            stamp(ctx, tuftSprite(kind, i % 3), x + (r(10 + i) - 0.5) * 50, y + (r(30 + i) - 0.5) * 48, 0.9);
          }
          if (r(7) > 0.72 && !t.improvement && t.terrain === 'grassland') stamp(ctx, treeSprite(3 + Math.floor(r(8) * 2)), x + (r(9) > 0.5 ? 18 : -18), y - 6);
        }
        break;
      default:
        if (detail) {
          ctx.strokeStyle = t.terrain === 'coast' ? 'rgba(232, 250, 250, 0.4)' : 'rgba(170, 214, 232, 0.3)';
          ctx.lineWidth = 1.3;
          for (let i = 0; i < 2; i++) {
            const wx = x + (r(10 + i) - 0.5) * 30;
            const wy = y - 12 + i * 22 + r(14 + i) * 5;
            ctx.beginPath();
            ctx.moveTo(wx - 8, wy);
            ctx.quadraticCurveTo(wx - 4, wy - 4, wx, wy);
            ctx.quadraticCurveTo(wx + 4, wy - 4, wx + 8, wy);
            ctx.stroke();
          }
        }
    }
    if (t.improvement) stamp(ctx, improvementSprite(t.improvement), x + (t.improvement === 'mine' ? 2 : 0), y + (t.improvement === 'fishery' ? 6 : 14));
    if (t.ruins) stamp(ctx, ruinsSprite(), x, y + 14);
  }

  // Границы держав: цветная кайма внутри своей территории
  if (opts.borders) {
    const byOwner = new Map<string, { area: Path2D; edges: Path2D }>();
    for (const { t, x, y } of known) {
      if (!t.ownerSeat) continue;
      let o = byOwner.get(t.ownerSeat);
      if (!o) byOwner.set(t.ownerSeat, (o = { area: new Path2D(), edges: new Path2D() }));
      addHex(o.area, x, y, 1.005);
      for (let d = 0; d < 6; d++) {
        if (neighbor(t, d)?.ownerSeat === t.ownerSeat) continue;
        const e = dirToEdge(d);
        const a = cornerOffsets[e]!;
        const b = cornerOffsets[(e + 1) % 6]!;
        o.edges.moveTo(x + a.x, y + a.y);
        o.edges.lineTo(x + b.x, y + b.y);
      }
    }
    const seats = new Map(view.seats.map((s) => [s.id, s]));
    const k = Math.max(1, 0.9 / zoom);
    for (const [owner, o] of byOwner) {
      const nation = NATION_BY_ID[seats.get(owner)?.nation as NationId];
      const color = nation?.color ?? '#c9a255';
      ctx.save();
      ctx.clip(o.area);
      ctx.fillStyle = color;
      ctx.globalAlpha = zoom < 0.8 ? 0.26 : 0.09;
      ctx.fill(o.area);
      for (const [w, a] of [[24, 0.16], [15, 0.25]] as const) {
        ctx.globalAlpha = a;
        ctx.lineWidth = w * k;
        ctx.strokeStyle = color;
        ctx.stroke(o.edges);
      }
      ctx.globalAlpha = 1;
      ctx.lineWidth = 9 * k;
      ctx.strokeStyle = 'rgba(255, 252, 240, 0.85)';
      ctx.stroke(o.edges);
      ctx.lineWidth = 6.4 * k;
      ctx.strokeStyle = color;
      ctx.stroke(o.edges);
      ctx.restore();
    }
  }

  // Разведанное, но не видимое сейчас: притушено
  const dim = buildField(rect, 6, (c) => {
    for (const { t, x, y } of known) if (t.state === 'explored') fill(c, '#26343b', x, y, 1.03);
  });
  ctx.globalAlpha = 0.5;
  ctx.drawImage(dim, rect.x, rect.y, rect.w, rect.h);
  ctx.globalAlpha = 1;

  // Неразведанное: плотная дымка с мягким краем
  const fog = buildField(rect, 6, (c) => {
    c.fillStyle = HIDDEN_COLOR;
    c.fillRect(rect.x, rect.y, rect.w, rect.h);
    c.globalCompositeOperation = 'destination-out';
    for (const { x, y } of known) fill(c, '#000', x, y, 1.03);
  });
  ctx.drawImage(fog, rect.x, rect.y, rect.w, rect.h);

  // Значки поверх тумана: ресурсы и доходы должны читаться всегда
  const golden = view.self.goldenAgeTurns > 0;
  for (const { t, x, y } of known) {
    if (t.city) continue;
    if (opts.resources && t.resource && zoom >= 0.5) {
      drawResourceBadge(ctx, t.resource as ResourceId, x, y + 22, Boolean(t.improvement && t.ownerSeat === view.mySeatId));
    }
    if (zoom >= 0.75 && t.terrain !== 'mountain' && (opts.yields || opts.yieldCityTiles?.has(tileKey(t.q, t.r)))) {
      drawYieldPips(ctx, t, view.self.nation, golden && t.ownerSeat === view.mySeatId, x, y - 23);
    }
  }
}

/* ---------------------------------- Города ---------------------------------- */

export function citySprite(population: number, era: number, walls: boolean, capital: boolean, color: string, trim: string): Sprite {
  const tier = population >= 13 ? 3 : population >= 8 ? 2 : population >= 4 ? 1 : 0;
  const age = era >= 4 ? 2 : era >= 3 ? 1 : 0;
  return sprite(`city-${tier}-${age}-${walls}-${capital}-${color}`, 92, 78, (ctx) => {
    ctx.translate(0, -16);
    shadow(ctx, 0, 0, 34, 15, 0.28);
    ctx.fillStyle = '#cdb98d';
    ctx.beginPath();
    ctx.ellipse(0, -2, 31, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    const roof = age === 0 ? '#bf5a3c' : age === 1 ? '#8a5445' : '#5f7180';
    const spots: [number, number][] = ([
      [-6, -13], [9, -14], [-18, -9], [20, -9], [-26, -3], [27, -3], [-14, -4], [14, -4], [-20, 4], [20, 4], [-9, 8], [9, 9], [-1, 11], [-29, 3], [30, 3],
    ] as [number, number][]).slice(0, [5, 8, 12, 15][tier]).sort((a, b) => a[1] - b[1]);
    const tower = (x: number, y: number) => {
      ctx.fillStyle = '#d9d2bf';
      ctx.fillRect(x - 3.4, y - 13, 6.8, 13);
      ctx.fillStyle = '#a59d88';
      ctx.fillRect(x + 0.8, y - 13, 2.6, 13);
      for (const dx of [-3.4, -0.9, 1.6]) { ctx.fillStyle = '#ece6d4'; ctx.fillRect(x + dx, y - 15.4, 1.8, 2.8); }
    };
    const wall = (front: boolean) => {
      ctx.lineWidth = 6;
      ctx.strokeStyle = front ? '#cfc7b1' : '#a89f89';
      ctx.beginPath();
      ctx.ellipse(0, -4, 35, 16, 0, front ? 0.05 * Math.PI : Math.PI, front ? 0.95 * Math.PI : 2 * Math.PI);
      ctx.stroke();
      if (front) {
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = '#847b65';
        ctx.setLineDash([3, 2.2]);
        ctx.beginPath();
        ctx.ellipse(0, -7.2, 35, 16, 0, 0.05 * Math.PI, 0.95 * Math.PI);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    };
    if (walls) { wall(false); tower(-20, -16); tower(20, -16); }
    let monumentDone = false;
    const monument = () => {
      monumentDone = true;
      const s = capital ? 1.25 : 0.95;
      if (age === 2) {
        for (const [x, h, w] of [[-9, 26, 8], [1, 36, 9], [11, 22, 7]] as const) {
          ctx.fillStyle = '#c9d6de'; ctx.fillRect(x - w / 2, -4 - h, w, h);
          ctx.fillStyle = '#7f95a3'; ctx.fillRect(x + w / 6, -4 - h, w / 3, h);
          ctx.fillStyle = '#f7e6a4';
          for (let i = 3; i < h - 3; i += 5) ctx.fillRect(x - w / 2 + 1.4, -4 - h + i, 2.2, 1.8);
        }
      } else {
        // храм с колоннадой
        poly(ctx, [[-13 * s, -2], [-13 * s, -5 * s], [13 * s, -5 * s], [13 * s, -2]], '#e6dcc3');
        ctx.fillStyle = '#8f836a'; ctx.fillRect(-10.5 * s, -16 * s, 21 * s, 11 * s);
        ctx.fillStyle = '#fbf5e4';
        for (let i = 0; i < 6; i++) ctx.fillRect((-10.5 + i * 3.9) * s, -16 * s, 2.1 * s, 11 * s);
        poly(ctx, [[-13 * s, -16 * s], [0, -24 * s], [13 * s, -16 * s]], '#efe5cb');
        poly(ctx, [[-10 * s, -16.8 * s], [0, -22.6 * s], [10 * s, -16.8 * s]], color);
      }
      const top = age === 2 ? -40 : -23 * s;
      ctx.strokeStyle = '#4a3a22'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, top); ctx.lineTo(0, top - 15); ctx.stroke();
      poly(ctx, [[0.6, top - 15], [14, top - 13], [10.5, top - 9.6], [14, top - 6.4], [0.6, top - 6]], color);
      ctx.strokeStyle = trim; ctx.lineWidth = 0.9; ctx.stroke();
    };
    for (const [x, y] of spots) {
      if (!monumentDone && y > -4) monument();
      house(ctx, x, y, 0.95 + (tier > 1 ? 0.08 : 0), '#f3e8cc', roof);
      if (age === 1 && (x === -26 || x === 20)) { ctx.fillStyle = '#7a4a3a'; ctx.fillRect(x, y - 16, 2.6, 11); }
    }
    if (!monumentDone) monument();
    if (walls) { wall(true); tower(-33, 0); tower(33, 0); tower(-13, 13); tower(13, 13); }
  });
}
