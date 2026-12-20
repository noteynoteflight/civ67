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

    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#0f1b1e';
    ctx.fillRect(0, 0, w, h);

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
    const pad = 40;
    minX -= pad;
    maxX += pad;
    minY -= pad;
    maxY += pad;
    const worldW = Math.max(1, maxX - minX);
    const worldH = Math.max(1, maxY - minY);
    boundsRef.current = { minX, minY, width: worldW, height: worldH };

    const sx = (x: number) => ((x - minX) / worldW) * w;
    const sy = (y: number) => ((y - minY) / worldH) * h;
    const seatMap = new Map(view.seats.map((s) => [s.id, s]));

    for (const t of view.tiles) {
      if (t.state === 'hidden') continue;
      const p = axialToPixel(t.q, t.r);
      const td = TERRAINS[(t.terrain ?? 'plains') as TerrainId];
      if (t.ownerSeat) {
        const seat = seatMap.get(t.ownerSeat);
        ctx.fillStyle = seat ? NATION_BY_ID[seat.nation as NationId]?.color ?? td.color : td.color;
      } else {
        ctx.fillStyle = td.color;
      }
      ctx.globalAlpha = t.state === 'explored' ? 0.65 : 1;
      ctx.fillRect(sx(p.x) - 2.4, sy(p.y) - 2.4, 4.8, 4.8);
      if (t.city) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#f3ecd8';
        ctx.fillRect(sx(p.x) - 2.5, sy(p.y) - 2.5, 5, 5);
      }
    }
    ctx.globalAlpha = 1;

    // Camera viewport rect
    const vw = viewportW / camera.zoom;
    const vh = viewportH / camera.zoom;
    ctx.strokeStyle = '#f3ecd8';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(sx(camera.x - vw / 2), sy(camera.y - vh / 2), (vw / worldW) * w, (vh / worldH) * h);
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
      width={186}
      height={102}
      onClick={handleClick}
      className="minimap-canvas"
      title="Мини-карта (клик — переход)"
    />
  );
}
