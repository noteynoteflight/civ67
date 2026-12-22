import { useEffect, useRef } from 'react';
import { NATION_BY_ID, type NationId } from '@veka/content';
import type { CityDetailView, Coord, PlayerView, TileView, UnitView } from '@veka/protocol';
import {
  HEX_DIRS,
  HEX_SIZE,
  axialToPixel,
  computeReachableTiles,
  getCityEnemiesInRange,
  hexDist,
  pixelToAxial,
  previewCityShotDamage,
  previewCombatForecast,
  previewSettleInfo,
  previewUnitPath,
  suggestCitySites,
  tileKey,
} from './hexMath';
import {
  HIDDEN_COLOR,
  addHex,
  citySprite,
  dirToEdge,
  drawIcon,
  makeCanvas,
  paintTerrain,
  stamp,
  type WorldRect,
} from './terrainPainter';

export interface MapLayers {
  borders: boolean;
  resources: boolean;
  yields: boolean;
  threats: boolean;
  grid: boolean;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

export interface MapPulse {
  id: number;
  coord: Coord;
  color: string;
}

export const MIN_ZOOM = 0.45;
export const MAX_ZOOM = 2.6;

interface FloatingPopup { x: number; y: number; text: string; color: string; startTime: number; duration: number }
interface ProjectileFx { fromX: number; fromY: number; toX: number; toY: number; color: string; startTime: number; duration: number }
interface HitFlashFx { x: number; y: number; color: string; startTime: number; duration: number }
interface UnitTween { x: number; y: number; fromX: number; fromY: number; toX: number; toY: number; startTime: number; duration: number }

interface Props {
  view: PlayerView;
  selectedTile: Coord | null;
  selectedUnitId: string | null;
  selectedCityId: string | null;
  hoveredTile: Coord | null;
  cityShotMode: boolean;
  /** Следующий клик ЛКМ отправит выбранный отряд. */
  moveMode: boolean;
  /** Отряды, которым ещё нужен приказ. */
  awaitingUnits: ReadonlySet<string>;
  /** Дальние маршруты, продолжаемые на следующих ходах. */
  routes: ReadonlyMap<string, Coord>;
  focusPulse: MapPulse | null;
  layers: MapLayers;
  camera: CameraState;
  onCameraChange: (cam: CameraState) => void;
  onViewportSize: (w: number, h: number) => void;
  onTileClick: (coord: Coord, touch: boolean) => void;
  onTileRightClick: (coord: Coord) => void;
  onTileHover: (coord: Coord | null) => void;
}

type Ctx = CanvasRenderingContext2D;
const FONT = '"IBM Plex Sans", system-ui, sans-serif';

function luminance(hex: string): number {
  const v = parseInt(hex.slice(1), 16);
  return (0.299 * ((v >> 16) & 255) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) / 255;
}
const inkOn = (hex: string) => (luminance(hex) > 0.6 ? '#1c1a14' : '#ffffff');

function nationColors(view: PlayerView, seatId: string) {
  const n = NATION_BY_ID[view.seats.find((s) => s.id === seatId)?.nation as NationId];
  return { color: n?.color ?? '#6b6f73', trim: n?.secondaryColor ?? '#f5f0e2', nation: n?.id ?? 'rome' };
}

function shieldPath(ctx: Ctx, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x - r, y - r);
  ctx.quadraticCurveTo(x, y - r * 1.22, x + r, y - r);
  ctx.lineTo(x + r, y + r * 0.2);
  ctx.quadraticCurveTo(x + r * 0.9, y + r * 0.92, x, y + r * 1.3);
  ctx.quadraticCurveTo(x - r * 0.9, y + r * 0.92, x - r, y + r * 0.2);
  ctx.closePath();
}

/** Форма жетона говорит о роли: щит — ближний бой, круг — стрелки, квадрат — мирные. */
function tokenPath(ctx: Ctx, u: UnitView, x: number, y: number, r: number) {
  if (u.civilian) {
    ctx.beginPath();
    ctx.roundRect(x - r, y - r, r * 2, r * 2, r * 0.3);
  } else if (u.ranged > 0) {
    ctx.beginPath();
    ctx.arc(x, y, r * 1.1, 0, Math.PI * 2);
  } else shieldPath(ctx, x, y, r);
}

function label(ctx: Ctx, text: string, x: number, y: number, size: number, fill: string, border: string, ink = '#ffffff') {
  ctx.font = `700 ${size}px ${FONT}`;
  const w = ctx.measureText(text).width + size;
  ctx.fillStyle = fill;
  ctx.strokeStyle = border;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - size * 0.8, w, size * 1.6, size * 0.45);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + size * 0.06);
}

const terrainSignature = (v: PlayerView): string => {
  let h = 0;
  const mix = (s: string | number | boolean | null | undefined) => {
    const str = String(s ?? '');
    for (let i = 0; i < str.length; i++) h = (Math.imul(h, 31) + str.charCodeAt(i)) | 0;
    h = (Math.imul(h, 31) + 7) | 0;
  };
  for (const t of v.tiles) {
    if (t.state === 'hidden') continue;
    mix(t.q); mix(t.r); mix(t.state); mix(t.terrain); mix(t.improvement); mix(t.resource); mix(t.road); mix(t.ownerSeat); mix(t.ruins); mix(t.city ? 1 : 0); mix(t.naturalWonder);
  }
  return `${v.matchId}:${h}:${v.self.goldenAgeTurns > 0}`;
};

export function HexMapCanvas(props: Props) {
  const { view, focusPulse } = props;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const dirtyRef = useRef(true);
  const sitesRef = useRef<{ view: PlayerView | null; unit: string; sites: Coord[] }>({ view: null, unit: '', sites: [] });
  const rehoverRef = useRef<() => void>(() => {});
  dirtyRef.current = true;

  const prevViewRef = useRef<PlayerView | null>(null);
  const seenFeedIdsRef = useRef<Set<string>>(new Set());
  const tweensRef = useRef<Map<string, UnitTween>>(new Map());
  const popupsRef = useRef<FloatingPopup[]>([]);
  const projectilesRef = useRef<ProjectileFx[]>([]);
  const flashesRef = useRef<HitFlashFx[]>([]);
  const pulseRef = useRef<{ x: number; y: number; color: string; startTime: number } | null>(null);

  // Trigger focus ripple when user clicks a notification or jumps to a coord
  useEffect(() => rehoverRef.current(), [props.camera]);

  useEffect(() => {
    if (!focusPulse) return;
    const p = axialToPixel(focusPulse.coord[0], focusPulse.coord[1]);
    pulseRef.current = { x: p.x, y: p.y, color: focusPulse.color, startTime: performance.now() };
    dirtyRef.current = true;
  }, [focusPulse]);

  // Diff incoming PlayerView snapshots to spawn tweens, floating popups, hit flashes & projectile tracers
  useEffect(() => {
    const prev = prevViewRef.current;
    const now = performance.now();

    if (!prev || prev.matchId !== view.matchId) {
      tweensRef.current.clear();
      popupsRef.current = [];
      projectilesRef.current = [];
      flashesRef.current = [];
      seenFeedIdsRef.current = new Set(view.feed.map((e) => e.id));
      prevViewRef.current = view;
      return;
    }

    const prevUnits = new Map(prev.units.map((u) => [u.id, u]));
    const prevCities = new Map(prev.tiles.filter((t) => t.city).map((t) => [t.city!.id, t]));
    const curUnitsById = new Map(view.units.map((u) => [u.id, u]));

    const damagedCoords: { id: string; x: number; y: number }[] = [];

    for (const u of view.units) {
      const pu = prevUnits.get(u.id);
      const curPos = axialToPixel(u.q, u.r);
      if (!pu) {
        flashesRef.current.push({ x: curPos.x, y: curPos.y, color: '#f5d47a', startTime: now, duration: 550 });
        continue;
      }
      if (pu.q !== u.q || pu.r !== u.r) {
        const from = tweensRef.current.get(u.id)
          ? { x: tweensRef.current.get(u.id)!.x, y: tweensRef.current.get(u.id)!.y }
          : axialToPixel(pu.q, pu.r);
        tweensRef.current.set(u.id, {
          x: from.x,
          y: from.y,
          fromX: from.x,
          fromY: from.y,
          toX: curPos.x,
          toY: curPos.y,
          startTime: now,
          duration: 240,
        });
      }
      if (u.hp < pu.hp) {
        const delta = u.hp - pu.hp;
        popupsRef.current.push({ x: curPos.x, y: curPos.y - 18, text: `${delta}`, color: '#ff6b63', startTime: now, duration: 1400 });
        flashesRef.current.push({ x: curPos.x, y: curPos.y, color: '#ff6b63', startTime: now, duration: 420 });
        damagedCoords.push({ id: u.id, x: curPos.x, y: curPos.y });
      } else if (u.hp > pu.hp) {
        popupsRef.current.push({ x: curPos.x, y: curPos.y - 18, text: `+${u.hp - pu.hp} HP`, color: '#70e088', startTime: now, duration: 1300 });
      }
      if (u.owner === view.mySeatId && u.promotionsReady > pu.promotionsReady) {
        popupsRef.current.push({ x: curPos.x, y: curPos.y - 28, text: 'Повышение', color: '#dfc282', startTime: now, duration: 1700 });
      }
    }

    // Detect vanished units that were alive last tick (killed!)
    for (const pu of prev.units) {
      if (!curUnitsById.has(pu.id)) {
        const pos = axialToPixel(pu.q, pu.r);
        flashesRef.current.push({ x: pos.x, y: pos.y, color: '#c85a53', startTime: now, duration: 500 });
        popupsRef.current.push({ x: pos.x, y: pos.y - 16, text: 'Уничтожен', color: '#eb8a83', startTime: now, duration: 1400 });
      }
    }

    // Detect city HP & pop changes
    for (const tile of view.tiles) {
      if (!tile.city) continue;
      const c = tile.city;
      const prevTile = prevCities.get(c.id);
      const pos = axialToPixel(tile.q, tile.r);
      if (!prevTile?.city) {
        flashesRef.current.push({ x: pos.x, y: pos.y, color: '#dfc282', startTime: now, duration: 650 });
        if (c.owner === view.mySeatId) {
          popupsRef.current.push({ x: pos.x, y: pos.y - 24, text: c.name, color: '#dfc282', startTime: now, duration: 1800 });
        }
        continue;
      }
      const pc = prevTile.city;
      if (c.hp < pc.hp) {
        popupsRef.current.push({ x: pos.x, y: pos.y - 26, text: `${c.hp - pc.hp}`, color: '#eb8a83', startTime: now, duration: 1400 });
        flashesRef.current.push({ x: pos.x, y: pos.y, color: '#c85a53', startTime: now, duration: 420 });
      }
      if (c.population > pc.population && c.owner === view.mySeatId) {
        popupsRef.current.push({ x: pos.x, y: pos.y - 28, text: `+1 житель (${c.population})`, color: '#8ad194', startTime: now, duration: 1600 });
      }
    }

    // Spawn projectile tracer for any attacker that fired this tick
    for (const u of view.units) {
      const pu = prevUnits.get(u.id);
      if (pu && (u.lastAttackAt > pu.lastAttackAt)) {
        const from = axialToPixel(u.q, u.r);
        let best: { x: number; y: number; dist: number } | null = null;
        for (const d of damagedCoords) {
          if (d.id === u.id) continue;
          const dd = Math.hypot(d.x - from.x, d.y - from.y);
          if (dd <= HEX_SIZE * 4.5 && (!best || dd < best.dist)) best = { x: d.x, y: d.y, dist: dd };
        }
        if (best) {
          projectilesRef.current.push({
            fromX: from.x,
            fromY: from.y - 4,
            toX: best.x,
            toY: best.y - 4,
            color: u.ranged > 0 ? '#dfc282' : '#d8885a',
            startTime: now,
            duration: 280,
          });
        }
      }
    }

    // Feed-driven city shot tracer & reward popups
    for (const ev of view.feed) {
      if (seenFeedIdsRef.current.has(ev.id)) continue;
      seenFeedIdsRef.current.add(ev.id);
      if (!ev.coord) continue;
      const p = axialToPixel(ev.coord[0], ev.coord[1]);
      if (ev.text.includes('обстрелял вражеский отряд')) {
        const shooter = view.cities.find((c) => hexDist([c.q, c.r], ev.coord!) <= 2);
        if (shooter) {
          const sp = axialToPixel(shooter.q, shooter.r);
          projectilesRef.current.push({
            fromX: sp.x,
            fromY: sp.y - 10,
            toX: p.x,
            toY: p.y - 4,
            color: '#e5a45c',
            startTime: now,
            duration: 320,
          });
        }
      } else if (ev.text.includes('руин')) {
        popupsRef.current.push({ x: p.x, y: p.y - 26, text: 'Находка!', color: '#f2dba0', startTime: now, duration: 1900 });
        flashesRef.current.push({ x: p.x, y: p.y, color: '#dfc282', startTime: now, duration: 600 });
      } else if (ev.text.includes('куплено') || ev.text.includes('нанят')) {
        popupsRef.current.push({ x: p.x, y: p.y - 30, text: 'Готово', color: '#dfc282', startTime: now, duration: 1500 });
      }
    }

    prevViewRef.current = view;
    dirtyRef.current = true;
  }, [view]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false })!;
    let raf = 0;
    let size = { w: window.innerWidth, h: window.innerHeight };
    let dpr = 1;

    const resize = () => {
      size = { w: window.innerWidth, h: window.innerHeight };
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(size.w * dpr));
      canvas.height = Math.max(1, Math.floor(size.h * dpr));
      dirtyRef.current = true;
      propsRef.current.onViewportSize(size.w, size.h);
    };
    resize();
    window.addEventListener('resize', resize);

    /* ------------------------------ Ввод ------------------------------ */
    const toCoord = (cx: number, cy: number): Coord | null => {
      const rect = canvas.getBoundingClientRect();
      const cam = propsRef.current.camera;
      const [q, r] = pixelToAxial(
        (cx - rect.left - rect.width / 2) / cam.zoom + cam.x,
        (cy - rect.top - rect.height / 2) / cam.zoom + cam.y,
      );
      return getTileMap().has(tileKey(q, r)) ? [q, r] : null;
    };
    const zoomAt = (cx: number, cy: number, zoom: number) => {
      const cam = propsRef.current.camera;
      const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
      const sx = cx - size.w / 2;
      const sy = cy - size.h / 2;
      propsRef.current.onCameraChange({ x: cam.x + sx / cam.zoom - sx / z, y: cam.y + sy / cam.zoom - sy / z, zoom: z });
    };

    const pointers = new Map<number, { x: number; y: number }>();
    let drag: { x: number; y: number; camX: number; camY: number; moved: boolean } | null = null;
    let pinch: { dist: number; zoom: number } | null = null;
    let lastHover = '';
    let mouse: { x: number; y: number } | null = null;

    const onPointerDown = (e: PointerEvent) => {
      if (e.button === 2) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const cam = propsRef.current.camera;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
        pinch = { dist: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), zoom: cam.zoom };
        if (drag) drag.moved = true;
      } else {
        drag = { x: e.clientX, y: e.clientY, camX: cam.x, camY: cam.y, moved: false };
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
        zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, (pinch.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.dist);
        return;
      }
      if (drag) {
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) > (e.pointerType === 'touch' ? 10 : 5)) drag.moved = true;
        if (drag.moved) {
          const cam = propsRef.current.camera;
          propsRef.current.onCameraChange({ x: drag.camX - dx / cam.zoom, y: drag.camY - dy / cam.zoom, zoom: cam.zoom });
        }
        return;
      }
      if (e.pointerType === 'touch') return;
      mouse = e.target === canvas ? { x: e.clientX, y: e.clientY } : null;
      hover();
    };
    const hover = () => {
      const coord = mouse ? toCoord(mouse.x, mouse.y) : null;
      const key = coord ? tileKey(coord[0], coord[1]) : '';
      if (key !== lastHover) {
        lastHover = key;
        propsRef.current.onTileHover(coord);
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      if (pinch) {
        if (pointers.size < 2) pinch = null;
        if (pointers.size === 0) drag = null;
        return;
      }
      const d = drag;
      drag = null;
      dirtyRef.current = true;
      if (d && !d.moved && e.button === 0 && e.type === 'pointerup') {
        const coord = toCoord(e.clientX, e.clientY);
        if (coord) propsRef.current.onTileClick(coord, e.pointerType === 'touch');
      }
    };
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      if ((e as PointerEvent).pointerType === 'touch') return;
      const coord = toCoord(e.clientX, e.clientY);
      if (coord) propsRef.current.onTileRightClick(coord);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = Math.max(-1, Math.min(1, e.deltaY / 100));
      zoomAt(e.clientX, e.clientY, propsRef.current.camera.zoom * Math.pow(1.16, -step));
    };
    // Камера могла уехать под неподвижной мышью
    rehoverRef.current = () => { if (mouse && !drag && !pinch) hover(); };
    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('contextmenu', onContextMenu);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    /* ------------------------- Производные данные ------------------------- */
    let tmView: PlayerView | null = null;
    let tmMap = new Map<string, TileView>();
    let tmSig = '';
    const getTileMap = () => {
      const v = propsRef.current.view;
      if (tmView !== v) {
        tmView = v;
        tmMap = new Map(v.tiles.map((t) => [tileKey(t.q, t.r), t]));
        tmSig = terrainSignature(v);
      }
      return tmMap;
    };
    let reachKey: unknown[] = [];
    let reach: Set<string> | null = null;
    const getReach = (v: PlayerView, u: UnitView | undefined) => {
      if (reachKey[0] !== v || reachKey[1] !== u?.id) {
        reachKey = [v, u?.id];
        reach = u && u.owner === v.mySeatId && u.moves > 0 && !v.self.ready ? computeReachableTiles(v, getTileMap(), u) : null;
      }
      return reach;
    };

    /* ------------------------- Кэш рельефа ------------------------- */
    let cache: { img: HTMLCanvasElement; rect: WorldRect; zoom: number; key: string } | null = null;
    let zoomChangedAt = 0;
    let lastZoom = 0;
    const drawTerrain = (now: number, selCity: CityDetailView | undefined) => {
      const { view: v, camera: cam, layers, moveMode, selectedUnitId } = propsRef.current;
      const map = getTileMap();
      const grid = layers.grid || moveMode || Boolean(selectedUnitId);
      const key = `${tmSig}|${grid}|${layers.borders}|${layers.resources}|${layers.yields}|${selCity ? `${selCity.id}:${selCity.ownedTiles.length}` : ''}|${dpr}`;
      const vw = size.w / cam.zoom;
      const vh = size.h / cam.zoom;
      const vx = cam.x - vw / 2;
      const vy = cam.y - vh / 2;
      if (cam.zoom !== lastZoom) {
        lastZoom = cam.zoom;
        zoomChangedAt = now;
      }
      const covers = cache && vx >= cache.rect.x && vy >= cache.rect.y && vx + vw <= cache.rect.x + cache.rect.w && vy + vh <= cache.rect.y + cache.rect.h;
      const zoomSettled = now - zoomChangedAt > 110;
      if (!cache || cache.key !== key || !covers || (cache.zoom !== cam.zoom && zoomSettled)) {
        const m = 0.2;
        const rect = { x: vx - vw * m, y: vy - vh * m, w: vw * (1 + 2 * m), h: vh * (1 + 2 * m) };
        let scale = cam.zoom * dpr;
        scale *= Math.min(1, Math.sqrt(14e6 / (rect.w * scale * rect.h * scale)));
        const img = cache?.img ?? makeCanvas(1, 1);
        const cw = Math.ceil(rect.w * scale);
        const ch = Math.ceil(rect.h * scale);
        if (img.width !== cw || img.height !== ch) {
          img.width = cw;
          img.height = ch;
        }
        const c = img.getContext('2d', { alpha: false })!;
        c.setTransform(scale, 0, 0, scale, -rect.x * scale, -rect.y * scale);
        paintTerrain(c, v, map, rect, cam.zoom, {
          grid,
          resources: layers.resources,
          borders: layers.borders,
          yields: layers.yields,
          yieldCityTiles: selCity ? new Set(selCity.ownedTiles.map(([q, r]) => tileKey(q, r))) : null,
        });
        cache = { img, rect, zoom: cam.zoom, key };
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(cache.img, cache.rect.x, cache.rect.y, cache.rect.w, cache.rect.h);
      return !zoomSettled;
    };

    /* ------------------------- Подсветка и маршруты ------------------------- */
    const fillHex = (q: number, r: number, fill: string, stroke?: string, lw = 2, scale = 0.96) => {
      const p = axialToPixel(q, r);
      ctx.beginPath();
      addHex(ctx, p.x, p.y, scale);
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw;
        ctx.stroke();
      }
    };

    const drawRegion = (keys: Set<string>, fill: string, stroke: string) => {
      const area = new Path2D();
      const edge = new Path2D();
      for (const k of keys) {
        const [q, r] = k.split(',').map(Number) as [number, number];
        const p = axialToPixel(q, r);
        addHex(area, p.x, p.y, 1.002);
        HEX_DIRS.forEach(([dq, dr], d) => {
          if (keys.has(tileKey(q + dq, r + dr))) return;
          const e = dirToEdge(d);
          const a1 = (Math.PI / 180) * (60 * e - 30);
          const a2 = (Math.PI / 180) * (60 * e + 30);
          edge.moveTo(p.x + HEX_SIZE * Math.cos(a1), p.y + HEX_SIZE * Math.sin(a1));
          edge.lineTo(p.x + HEX_SIZE * Math.cos(a2), p.y + HEX_SIZE * Math.sin(a2));
        });
      }
      ctx.fillStyle = fill;
      ctx.fill(area);
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(10, 30, 40, 0.5)';
      ctx.lineWidth = 5;
      ctx.stroke(edge);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2.8;
      ctx.stroke(edge);
    };

    const drawRoute = (v: PlayerView, u: UnitView, goal: Coord, faded: boolean, k: number) => {
      const path = previewUnitPath(v, getTileMap(), u, goal);
      if (!path.length) return false;
      ctx.save();
      ctx.globalAlpha = faded ? 0.6 : 1;
      const s = axialToPixel(u.q, u.r);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const [w, c, dash] of [[6.5, 'rgba(10, 24, 30, 0.65)', []], [3.4, '#fff6cf', [1, 8]]] as [number, string, number[]][]) {
        ctx.lineWidth = w;
        ctx.strokeStyle = c;
        ctx.setLineDash(dash);
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        for (const st of path) {
          const p = axialToPixel(st.coord[0], st.coord[1]);
          ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
      const last = path[path.length - 1]!;
      const p = axialToPixel(last.coord[0], last.coord[1]);
      const r = 12 * k;
      ctx.fillStyle = '#fff6cf';
      ctx.strokeStyle = '#1b272d';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#1b272d';
      ctx.font = `800 ${14 * k}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(last.turnNum), p.x, p.y + 0.8);
      ctx.restore();
      return true;
    };

    /* ------------------------------ Города ------------------------------ */
    const drawCityArt = (v: PlayerView, tile: TileView) => {
      const city = tile.city!;
      const { x, y } = axialToPixel(tile.q, tile.r);
      const { color, trim } = nationColors(v, city.owner);
      const seat = v.seats.find((s) => s.id === city.owner);
      const era = city.owner === v.mySeatId ? v.self.era : Math.min(4, Math.floor((seat?.techCount ?? 0) / 3));
      ctx.globalAlpha = tile.state === 'explored' ? 0.65 : 1;
      stamp(ctx, citySprite(city.population, era, city.hasWalls, Boolean(city.originalCapitalOf), color, trim), x, y + 28, 0.92);
      ctx.globalAlpha = 1;
    };

    const drawCityBanner = (v: PlayerView, tile: TileView, k: number, now: number) => {
      const city = tile.city!;
      const own = city.owner === v.mySeatId;
      const detail = own ? v.cities.find((c) => c.id === city.id) : undefined;
      const { x, y } = axialToPixel(tile.q, tile.r);
      const { color, trim, nation } = nationColors(v, city.owner);
      const ink = inkOn(color);
      const cap = Boolean(city.originalCapitalOf);
      ctx.save();
      ctx.translate(x, y - 30 - 4 * k);
      ctx.scale(k, k);
      ctx.font = `700 14px ${FONT}`;
      const nameW = ctx.measureText(city.name).width;
      const w = 30 + (cap ? 17 : 0) + nameW + (own ? 34 : 26);
      const h = 24;
      const bx = -w / 2;
      const by = -h / 2;
      const selected = propsRef.current.selectedCityId === city.id;
      const relation = v.seats.find((s) => s.id === city.owner)?.relation;

      ctx.fillStyle = 'rgba(8, 14, 16, 0.4)';
      ctx.beginPath();
      ctx.roundRect(bx, by + 3, w, h, 12);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.strokeStyle = selected ? '#fff3b8' : relation === 'war' ? '#ff6a5c' : trim;
      ctx.lineWidth = selected || relation === 'war' ? 3 : 1.6;
      ctx.beginPath();
      ctx.roundRect(bx, by, w, h, 12);
      ctx.fill();
      ctx.stroke();

      const ring = (cx: number, pct: number, c: string) => {
        ctx.fillStyle = '#16221f';
        ctx.beginPath();
        ctx.arc(cx, 0, 14.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.beginPath();
        ctx.arc(cx, 0, 12.6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = c;
        ctx.beginPath();
        ctx.arc(cx, 0, 12.6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.02, Math.min(1, pct)));
        ctx.stroke();
      };
      // Слева население и рост
      ring(bx + 11, detail ? detail.foodStored / Math.max(1, detail.foodNeeded) : 0, '#8fe069');
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 14px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(city.population), bx + 11, 1);
      // Название
      let tx = bx + 30;
      if (cap) {
        ctx.fillStyle = ink;
        ctx.font = `700 15px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText('★', tx + 6, 1);
        tx += 17;
      }
      ctx.fillStyle = ink;
      ctx.font = `700 14px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(city.name, tx, 1);
      // Справа: у себя стройка, у чужих герб
      const order = detail?.queue[0] ?? detail?.autoBuilding;
      if (own) {
        const inv = detail?.queue[0] ? detail.queue[0].invested / Math.max(1, detail.queue[0].cost) : 0;
        ring(bx + w - 11, inv, '#f0a35a');
        drawIcon(ctx, order?.refId ?? 'gold', bx + w - 11, 0, 15.5, detail?.queue.length ? '#ffffff' : '#b9c1b6');
        ctx.font = `700 10.5px ${FONT}`;
        ctx.textAlign = 'center';
        const small = (text: string, cx: number, c: string) => {
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(12, 20, 20, 0.9)';
          ctx.strokeText(text, cx, 20);
          ctx.fillStyle = c;
          ctx.fillText(text, cx, 20);
        };
        if (city.turnsToGrow !== undefined && city.turnsToGrow !== null) small(`${city.turnsToGrow} х.`, bx + 11, '#b9f59a');
        if (order) small(`${order.turnsLeft} х.`, bx + w - 11, '#ffd0a0');
      } else {
        drawIcon(ctx, nation, bx + w - 14, 0, 17, ink);
      }
      if (city.hp < city.maxHp) {
        const pct = Math.max(0, city.hp / city.maxHp);
        ctx.fillStyle = '#1a1210';
        ctx.fillRect(bx + 22, by - 8, w - 44, 6);
        ctx.fillStyle = pct > 0.5 ? '#6fd45c' : pct > 0.25 ? '#f0b23c' : '#ee5a48';
        ctx.fillRect(bx + 23, by - 7, (w - 46) * pct, 4);
      }
      if (own && city.canShoot && getCityEnemiesInRange(v, { q: tile.q, r: tile.r }).length > 0) {
        const a = 0.5 + 0.5 * Math.sin(now * 0.006);
        ctx.fillStyle = `rgba(200, 48, 38, ${0.8 + 0.2 * a})`;
        ctx.beginPath();
        ctx.arc(0, by - 18, 12, 0, Math.PI * 2);
        ctx.fill();
        drawIcon(ctx, 'target', 0, by - 18, 18, '#ffffff');
      }
      ctx.restore();
    };

    /* ------------------------------ Отряды ------------------------------ */
    const drawUnit = (v: PlayerView, u: UnitView, idx: number, count: number, now: number, k: number, pulse: number) => {
      const target = axialToPixel(u.q, u.r);
      let base = target;
      const tw = tweensRef.current.get(u.id);
      if (tw) {
        const p = (now - tw.startTime) / tw.duration;
        if (p >= 1) tweensRef.current.delete(u.id);
        else {
          const e = 1 - Math.pow(1 - p, 3);
          tw.x = tw.fromX + (tw.toX - tw.fromX) * e;
          tw.y = tw.fromY + (tw.toY - tw.fromY) * e;
          base = { x: tw.x, y: tw.y };
        }
      }
      const inCity = Boolean(getTileMap().get(tileKey(u.q, u.r))?.city);
      const { selectedUnitId, awaitingUnits, routes } = propsRef.current;
      const own = u.owner === v.mySeatId;
      const selected = u.id === selectedUnitId;
      const awaiting = own && awaitingUnits.has(u.id);
      const spent = own && !selected && !awaiting;
      const { color, trim } = nationColors(v, u.owner);
      const war = v.seats.find((s) => s.id === u.owner)?.relation === 'war';
      const r = (inCity ? 13 : 16) * k;
      const x = base.x + (count > 1 ? (idx - (count - 1) / 2) * 30 * k : 0);
      const y = base.y + (inCity ? 22 : -2);

      ctx.save();
      ctx.fillStyle = 'rgba(12, 18, 16, 0.38)';
      ctx.beginPath();
      ctx.ellipse(x + 1.5, y + r * 1.25, r * 0.95, r * 0.34, 0, 0, Math.PI * 2);
      ctx.fill();

      if (selected || awaiting) {
        tokenPath(ctx, u, x, y, r + (selected ? 5 : 3.4 + pulse * 2) * k);
        ctx.fillStyle = selected ? 'rgba(255, 226, 110, 0.95)' : `rgba(255, 240, 180, ${0.35 + 0.4 * pulse})`;
        ctx.fill();
      }
      tokenPath(ctx, u, x, y, r + 1.8 * k);
      ctx.fillStyle = war ? '#e5352b' : '#121a1b';
      ctx.fill();
      tokenPath(ctx, u, x, y, r);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.fillRect(x - r * 1.3, y - r * 1.4, r * 2.6, r * 1.2);
      ctx.restore();
      tokenPath(ctx, u, x, y, r - 1.6 * k);
      ctx.strokeStyle = trim;
      ctx.lineWidth = 1.5 * k;
      ctx.stroke();
      drawIcon(ctx, u.type, x, y + (u.civilian || u.ranged > 0 ? 0 : 1 * k), r * 1.5, inkOn(color));
      if (spent) {
        tokenPath(ctx, u, x, y, r + 1.8 * k);
        ctx.fillStyle = 'rgba(28, 34, 34, 0.42)';
        ctx.fill();
      }
      if (u.hp < 100) {
        const w = r * 2;
        const pct = Math.max(0, u.hp / 100);
        ctx.fillStyle = '#12100e';
        ctx.fillRect(x - w / 2 - 1, y - r - 8 * k, w + 2, 5.4 * k);
        ctx.fillStyle = pct > 0.6 ? '#6fd45c' : pct > 0.3 ? '#f0b23c' : '#ee5a48';
        ctx.fillRect(x - w / 2, y - r - 7 * k, w * pct, 3.4 * k);
      }
      const badge = u.promotionsReady > 0 && own ? ['promote', '#f2c94c', '#1b1408']
        : u.fortified ? ['shield', '#2d4a66', '#ffffff']
        : own && routes.has(u.id) ? ['move', '#2f6b4a', '#ffffff']
        : own && u.autoExplore ? ['explore', '#2f6b4a', '#ffffff']
        : null;
      if (badge) {
        const bx = x + r * 0.95;
        const by = y - r * 0.85;
        ctx.fillStyle = badge[1]!;
        ctx.strokeStyle = '#f6efd9';
        ctx.lineWidth = 1.2 * k;
        ctx.beginPath();
        ctx.arc(bx, by, 7 * k, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        drawIcon(ctx, badge[0]!, bx, by, 9.5 * k, badge[2]!);
      }
      ctx.restore();
    };

    /* ------------------------------ Кадр ------------------------------ */
    let lastDraw = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const fx = tweensRef.current.size + popupsRef.current.length + projectilesRef.current.length + flashesRef.current.length + (pulseRef.current ? 1 : 0) > 0;
      // Без событий и анимаций достаточно 15 кадров в секунду ради мягкой пульсации
      if (!dirtyRef.current && !fx && now - lastDraw < 66) return;
      dirtyRef.current = false;
      lastDraw = now;

      const { view: v, camera: cam, selectedTile, selectedUnitId, selectedCityId, hoveredTile, cityShotMode, moveMode, routes, layers } = propsRef.current;
      const map = getTileMap();
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.005);
      const selUnit = selectedUnitId ? v.units.find((u) => u.id === selectedUnitId) : undefined;
      const selCity = selectedCityId ? v.cities.find((c) => c.id === selectedCityId) : undefined;
      // Жетоны и таблички не мельчают вместе с картой
      const k = Math.max(0.82, Math.min(1.35, cam.zoom)) / cam.zoom;
      const kToken = Math.max(0.72, Math.min(1.9, cam.zoom)) / cam.zoom;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = HIDDEN_COLOR;
      ctx.fillRect(0, 0, size.w, size.h);
      ctx.translate(size.w / 2 - cam.x * cam.zoom, size.h / 2 - cam.y * cam.zoom);
      ctx.scale(cam.zoom, cam.zoom);
      if (drawTerrain(now, selCity)) dirtyRef.current = true;

      const pad = HEX_SIZE * 3;
      const inView = (q: number, r: number) => {
        const p = axialToPixel(q, r);
        return Math.abs(p.x - cam.x) < size.w / (2 * cam.zoom) + pad && Math.abs(p.y - cam.y) < size.h / (2 * cam.zoom) + pad;
      };

      // Выбранный город: его земля, жители и клетки на продажу
      if (selCity) {
        drawRegion(new Set([...selCity.ownedTiles.map(([q, r]) => tileKey(q, r)), tileKey(selCity.q, selCity.r)]), 'rgba(255, 255, 255, 0.06)', '#fff3b8');
        const worked = new Set(selCity.workedTiles.map(([q, r]) => tileKey(q, r)));
        const locked = new Set(selCity.lockedTiles.map(([q, r]) => tileKey(q, r)));
        for (const [q, r] of selCity.ownedTiles) {
          const key = tileKey(q, r);
          if (!worked.has(key)) continue;
          const p = axialToPixel(q, r);
          ctx.fillStyle = locked.has(key) ? '#f2c94c' : '#4fae54';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 9.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          drawIcon(ctx, locked.has(key) ? 'lock' : 'citizen', p.x, p.y, 12, locked.has(key) ? '#2a1f05' : '#ffffff');
        }
      }

      // Доступные ходы и цели
      const reachable = getReach(v, selUnit);
      if (selUnit && inView(selUnit.q, selUnit.r)) fillHex(selUnit.q, selUnit.r, 'rgba(255, 226, 110, 0.28)', '#ffe26e', 3);
      if (reachable?.size && selUnit) drawRegion(new Set([...reachable, tileKey(selUnit.q, selUnit.r)]), moveMode ? 'rgba(120, 210, 255, 0.24)' : 'rgba(150, 220, 255, 0.12)', '#c9efff');

      if (selUnit && selUnit.owner === v.mySeatId && !selUnit.civilian && selUnit.moves > 0 && selUnit.lastAttackTurn !== v.turn) {
        const range = Math.max(1, selUnit.range);
        const war = new Set(v.seats.filter((s) => s.relation === 'war').map((s) => s.id));
        for (const eu of v.units) {
          if (war.has(eu.owner) && hexDist([selUnit.q, selUnit.r], [eu.q, eu.r]) <= range) fillHex(eu.q, eu.r, `rgba(235, 60, 45, ${0.25 + 0.15 * pulse})`, '#ff5a48', 3.4);
        }
        for (const t of v.tiles) {
          if (t.city && war.has(t.city.owner) && hexDist([selUnit.q, selUnit.r], [t.q, t.r]) <= range) fillHex(t.q, t.r, `rgba(235, 60, 45, ${0.2 + 0.15 * pulse})`, '#ff5a48', 3.4);
        }
      }

      const cityEnemies = selCity?.canShoot ? getCityEnemiesInRange(v, selCity) : [];
      if (selCity && cityShotMode) {
        for (const eu of cityEnemies) fillHex(eu.q, eu.r, `rgba(235, 60, 45, ${0.3 + 0.2 * pulse})`, '#ff5a48', 3.4);
      }

      let settle: { ok: boolean; reason?: string } | null = null;
      let settleAt: Coord | null = null;
      if (selUnit?.type === 'settler' && selUnit.owner === v.mySeatId) {
        settleAt = hoveredTile && reachable?.has(tileKey(hoveredTile[0], hoveredTile[1])) ? hoveredTile : [selUnit.q, selUnit.r];
        settle = previewSettleInfo(v, map, settleAt[0], settleAt[1]);
        if (settle.ok) {
          const ring = new Set<string>();
          for (const t of v.tiles) if (t.state !== 'hidden' && hexDist(settleAt, [t.q, t.r]) <= 1) ring.add(tileKey(t.q, t.r));
          drawRegion(ring, 'rgba(110, 220, 120, 0.2)', '#9af0a0');
        }
      }

      if (selectedTile && !selUnit && !(selCity && selectedTile[0] === selCity.q && selectedTile[1] === selCity.r)) {
        fillHex(selectedTile[0], selectedTile[1], 'rgba(255, 244, 190, 0.16)', '#ffe26e', 3);
      }
      if (hoveredTile) fillHex(hoveredTile[0], hoveredTile[1], 'rgba(255, 255, 255, 0.1)', cityShotMode ? '#ff7a6a' : 'rgba(255, 255, 255, 0.85)', 2);

      // Города, затем отряды, затем таблички: подписи всегда сверху
      const cityTiles = v.tiles.filter((t) => t.city && inView(t.q, t.r));
      for (const t of cityTiles) drawCityArt(v, t);

      // Маршрут выбранного отряда
      let forecastAt: { q: number; r: number; text: string } | null = null;
      if (selUnit && selUnit.owner === v.mySeatId) {
        const goal = routes.get(selUnit.id);
        const h = hoveredTile;
        const overOther = h && (h[0] !== selUnit.q || h[1] !== selUnit.r) ? h : null;
        if (overOther && !v.self.ready) {
          const enemy = v.units.find((u) => u.q === overOther[0] && u.r === overOther[1] && u.owner !== v.mySeatId);
          const ec = map.get(tileKey(overOther[0], overOther[1]))?.city;
          const enemyCity = ec && ec.owner !== v.mySeatId ? ec : null;
          if ((enemy || enemyCity) && !selUnit.civilian) {
            const fc = enemyCity
              ? previewCombatForecast(v, map, selUnit, 'city', enemyCity.id)
              : previewCombatForecast(v, map, selUnit, 'unit', enemy!.id);
            if (fc?.canAttack) {
              const a = axialToPixel(selUnit.q, selUnit.r);
              const b = axialToPixel(overOther[0], overOther[1]);
              ctx.strokeStyle = '#ff5a48';
              ctx.lineWidth = 4;
              ctx.setLineDash([2, 9]);
              ctx.lineCap = 'round';
              ctx.beginPath();
              ctx.moveTo(a.x, a.y);
              ctx.lineTo(b.x, b.y);
              ctx.stroke();
              ctx.setLineDash([]);
              forecastAt = { q: overOther[0], r: overOther[1], text: `−${fc.attackerDamage}` };
            }
          } else if (!enemyCity) drawRoute(v, selUnit, overOther, false, k);
        } else if (goal) drawRoute(v, selUnit, goal, true, k);
      }

      const buckets = new Map<string, UnitView[]>();
      for (const u of v.units) {
        if (!inView(u.q, u.r)) continue;
        const key = tileKey(u.q, u.r);
        (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(u);
      }
      if (layers.threats) {
        for (const u of v.units) {
          if (u.owner === v.mySeatId || v.seats.find((s) => s.id === u.owner)?.relation !== 'war') continue;
          if (inView(u.q, u.r) && v.cities.some((c) => hexDist([c.q, c.r], [u.q, u.r]) <= 3)) fillHex(u.q, u.r, `rgba(235, 60, 45, ${0.1 + 0.12 * pulse})`);
        }
      }
      for (const t of cityTiles) drawCityBanner(v, t, k, now);
      for (const list of [...buckets.values()].sort((a, b) => a[0]!.r - b[0]!.r)) list.forEach((u, i) => drawUnit(v, u, i, list.length, now, kToken, pulse));

      if (forecastAt) {
        const p = axialToPixel(forecastAt.q, forecastAt.r);
        label(ctx, forecastAt.text, p.x, p.y - 32 * kToken, 15 * k, '#8e1f16', '#ffb3a8');
      }
      for (const eu of cityShotMode && selCity ? cityEnemies : []) {
        const p = axialToPixel(eu.q, eu.r);
        label(ctx, `−${previewCityShotDamage(v, map, selCity!, eu)}`, p.x, p.y - 32 * kToken, 15 * k, '#8e1f16', '#ffb3a8');
      }
      // Советы, где основать город
      if (settle && selUnit) {
        if (sitesRef.current.view !== v || sitesRef.current.unit !== selUnit.id) {
          sitesRef.current = { view: v, unit: selUnit.id, sites: suggestCitySites(v, map, selUnit) };
        }
        for (const site of sitesRef.current.sites) {
          if (site[0] === selUnit.q && site[1] === selUnit.r) continue;
          const p = axialToPixel(site[0], site[1]);
          ctx.fillStyle = '#1f5a2c';
          ctx.strokeStyle = '#c9f7b0';
          ctx.lineWidth = 2.5 * k;
          ctx.beginPath();
          ctx.arc(p.x, p.y, (15 + 1.5 * pulse) * k, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          drawIcon(ctx, 'city', p.x, p.y, 19 * k, '#ffffff');
        }
      }
      // Отказ показываем только на клетке под курсором: на месте отряда его объясняет панель
      if (settle && settleAt && (settle.ok || !selUnit || settleAt[0] !== selUnit.q || settleAt[1] !== selUnit.r)) {
        const p = axialToPixel(settleAt[0], settleAt[1]);
        label(ctx, settle.ok ? 'Здесь можно основать город' : settle.reason ?? 'Нельзя', p.x, p.y + 36 * k + 8, 12.5 * k, settle.ok ? '#1f5a2c' : '#74261f', settle.ok ? '#9af0a0' : '#ffb3a8');
      }

      // Эффекты
      if (pulseRef.current) {
        const t = (now - pulseRef.current.startTime) / 1100;
        if (t >= 1) pulseRef.current = null;
        else {
          ctx.globalAlpha = 1 - t;
          ctx.strokeStyle = pulseRef.current.color;
          ctx.lineWidth = 5 - 3 * t;
          ctx.beginPath();
          ctx.arc(pulseRef.current.x, pulseRef.current.y, 18 + t * 46, 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }
      flashesRef.current = flashesRef.current.filter((fl) => {
        const p = (now - fl.startTime) / fl.duration;
        if (p >= 1) return false;
        ctx.globalAlpha = 1 - p;
        ctx.strokeStyle = fl.color;
        ctx.lineWidth = 5 * (1 - p);
        ctx.beginPath();
        ctx.arc(fl.x, fl.y, 14 + p * 26, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
        return true;
      });
      projectilesRef.current = projectilesRef.current.filter((pr) => {
        const p = (now - pr.startTime) / pr.duration;
        if (p >= 1) return false;
        const mx = (pr.fromX + pr.toX) / 2;
        const my = Math.min(pr.fromY, pr.toY) - 34;
        const qx = (1 - p) * (1 - p) * pr.fromX + 2 * (1 - p) * p * mx + p * p * pr.toX;
        const qy = (1 - p) * (1 - p) * pr.fromY + 2 * (1 - p) * p * my + p * p * pr.toY;
        ctx.fillStyle = '#fff5d1';
        ctx.strokeStyle = pr.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(qx, qy, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        return true;
      });
      popupsRef.current = popupsRef.current.filter((po) => {
        const p = (now - po.startTime) / po.duration;
        if (p >= 1) return false;
        ctx.globalAlpha = p < 0.7 ? 1 : (1 - p) / 0.3;
        ctx.font = `800 ${16 * k}px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#121a1b';
        ctx.lineWidth = 4 * k;
        ctx.strokeText(po.text, po.x, po.y - 10 - p * 30);
        ctx.fillStyle = po.color;
        ctx.fillText(po.text, po.x, po.y - 10 - p * 30);
        ctx.globalAlpha = 1;
        return true;
      });

      canvas.style.cursor = cityShotMode || forecastAt ? 'crosshair' : drag?.moved ? 'grabbing' : moveMode ? 'cell' : 'default';
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, []);

  return <canvas ref={canvasRef} className="map-canvas" aria-label="Карта мира" data-camera={`${props.camera.x},${props.camera.y},${props.camera.zoom}`} />;
}
