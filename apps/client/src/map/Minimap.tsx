import { useEffect, useRef } from 'react';
import { NATION_BY_ID, TERRAINS, type NationId, type TerrainId } from '@veka/content';
import type { PlayerView } from '@veka/protocol';
import type { CameraState } from './HexMapCanvas';
import { axialToPixel } from './hexMath';

interface Props {
  view: PlayerView;
  camera: CameraState;
  viewportW: number;
  viewportH: number;
  onJump: (x: number, y: number) => void;
}

export function Minimap({ view, camera, viewportW, viewportH, onJump }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boundsRef = useRef({ minX: 0, minY: 0, width: 1, height: 1 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cssW = 186;
    const cssH = 102;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.floor(cssW * dpr) || canvas.height !== Math.floor(cssH * dpr)) {
      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Subtle ocean-atlas background
    const bg = ctx.createLinearGradient(0, 0, 0, cssH);
    bg.addColorStop(0, '#0d161b');
    bg.addColorStop(1, '#121f25');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cssW, cssH);

    // Faint cartographic grid
    ctx.strokeStyle = 'rgba(196, 162, 98, 0.06)';
    ctx.lineWidth = 0.7;
    for (let gx = 31; gx < cssW; gx += 31) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, cssH);
      ctx.stroke();
    }
    for (let gy = 25; gy < cssH; gy += 25) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(cssW, gy);
      ctx.stroke();
    }

    if (view.tiles.length === 0) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const t of view.tiles) {
      const p = axialToPixel(t.q, t.r);
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const pad = 42;
    minX -= pad;
    maxX += pad;
    minY -= pad;
    maxY += pad;
    const worldW = Math.max(1, maxX - minX);
    const worldH = Math.max(1, maxY - minY);
    boundsRef.current = { minX, minY, width: worldW, height: worldH };

    const sx = (x: number) => ((x - minX) / worldW) * cssW;
    const sy = (y: number) => ((y - minY) / worldH) * cssH;
    const cellW = Math.max(3.6, (56 / worldW) * cssW);
    const cellH = Math.max(3.6, (52 / worldH) * cssH);
    const seatMap = new Map(view.seats.map((s) => [s.id, s]));

    // Terrain & explored tiles
    for (const t of view.tiles) {
      if (t.state === 'hidden') continue;
      const p = axialToPixel(t.q, t.r);
      const td = TERRAINS[(t.terrain ?? 'plains') as TerrainId];
      const cx = sx(p.x);
      const cy = sy(p.y);
      ctx.globalAlpha = t.state === 'explored' ? 0.56 : 0.96;
      ctx.fillStyle = td.color;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(cellW, cellH) * 0.58, 0, Math.PI * 2);
      ctx.fill();

      if (t.ownerSeat) {
        const seat = seatMap.get(t.ownerSeat);
        const col = seat ? NATION_BY_ID[seat.nation as NationId]?.color ?? '#dfc282' : '#dfc282';
        ctx.globalAlpha = t.state === 'explored' ? 0.45 : 0.62;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(cellW, cellH) * 0.54, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = col;
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
      if (t.naturalWonder) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#f2dba0';
        ctx.beginPath();
        ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Visible units as tiny crisp dots
    ctx.globalAlpha = 1;
    for (const u of view.units) {
      const seat = seatMap.get(u.owner);
      const col = seat ? NATION_BY_ID[seat.nation as NationId]?.color ?? '#fff' : '#fff';
      const p = axialToPixel(u.q, u.r);
      ctx.fillStyle = '#0c1317';
      ctx.beginPath();
      ctx.arc(sx(p.x), sy(p.y), 2.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = u.owner === view.mySeatId ? '#f5f0e2' : col;
      ctx.beginPath();
      ctx.arc(sx(p.x), sy(p.y), 1.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Cities & capitals
    for (const t of view.tiles) {
      if (!t.city) continue;
      const p = axialToPixel(t.q, t.r);
      const cx = sx(p.x);
      const cy = sy(p.y);
      const seat = seatMap.get(t.city.owner);
      const col = seat ? NATION_BY_ID[seat.nation as NationId]?.color ?? '#dfc282' : '#dfc282';
      const isCap = Boolean(t.city.originalCapitalOf);
      ctx.fillStyle = '#0b1216';
      ctx.beginPath();
      ctx.arc(cx, cy, isCap ? 4 : 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isCap ? '#f5d47a' : '#f3ecd8';
      ctx.beginPath();
      ctx.arc(cx, cy, isCap ? 2.8 : 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    // Brass camera viewport frame
    const vw = viewportW / camera.zoom;
    const vh = viewportH / camera.zoom;
    ctx.strokeStyle = 'rgba(223, 194, 130, 0.9)';
    ctx.lineWidth = 1.3;
    ctx.strokeRect(sx(camera.x - vw / 2), sy(camera.y - vh / 2), (vw / worldW) * cssW, (vh / worldH) * cssH);
  }, [view, camera, viewportW, viewportH]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    const b = boundsRef.current;
    onJump(b.minX + nx * b.width, b.minY + ny * b.height);
  };

  return (
    <canvas
      ref={canvasRef}
      style={{ width: 186, height: 102 }}
      onClick={handleClick}
      className="minimap-canvas"
      title="Мини-карта (клик — переход)"
    />
  );
}
