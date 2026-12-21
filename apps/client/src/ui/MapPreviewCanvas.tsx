import { useEffect, useRef, useState } from 'react';
import { TERRAINS, type TerrainId } from '@veka/content';
import type { MapPreviewResponse } from '@veka/protocol';
import { axialToPixel } from '../map/hexMath';

interface Props {
  preview: MapPreviewResponse | null;
  loading?: boolean;
  height?: number;
}

export function MapPreviewCanvas({ preview, loading = false, height = 220 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [sizeTick, setSizeTick] = useState(0);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setSizeTick((t) => t + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cssW = canvas.clientWidth || 420;
    const cssH = height;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(cssW * dpr));
    canvas.height = Math.max(1, Math.floor(cssH * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Antique nautical chart background
    const bg = ctx.createLinearGradient(0, 0, 0, cssH);
    bg.addColorStop(0, '#1d3c4e');
    bg.addColorStop(1, '#142c3b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cssW, cssH);

    // Subtle rhumb/graticule lines
    ctx.strokeStyle = 'rgba(232, 214, 174, 0.08)';
    ctx.lineWidth = 0.8;
    for (let x = 40; x < cssW; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, cssH);
      ctx.stroke();
    }
    for (let y = 36; y < cssH; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(cssW, y);
      ctx.stroke();
    }

    if (!preview || preview.tiles.length === 0) return;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const t of preview.tiles) {
      const p = axialToPixel(t.q, t.r);
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const pad = 44;
    const worldW = Math.max(1, maxX - minX + pad * 2);
    const worldH = Math.max(1, maxY - minY + pad * 2);
    const scale = Math.min(cssW / worldW, cssH / worldH);
    const ox = (cssW - worldW * scale) / 2 - (minX - pad) * scale;
    const oy = (cssH - worldH * scale) / 2 - (minY - pad) * scale;

    const hexR = Math.max(2.2, 42 * scale);

    // Terrain hexes
    for (const t of preview.tiles) {
      const p = axialToPixel(t.q, t.r);
      const sx = p.x * scale + ox;
      const sy = p.y * scale + oy;
      const td = TERRAINS[(t.t ?? 'ocean') as TerrainId] ?? TERRAINS.ocean;

      ctx.fillStyle = td.color;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (-Math.PI / 6) + (i * Math.PI) / 3;
        const px = sx + Math.cos(a) * (hexR + 0.35);
        const py = sy + Math.sin(a) * (hexR + 0.35);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();

      if (t.rv) {
        ctx.fillStyle = 'rgba(130, 212, 248, 0.65)';
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(0.8, hexR * 0.25), 0, Math.PI * 2);
        ctx.fill();
      }
      if (t.rs) {
        ctx.fillStyle = 'rgba(245, 224, 152, 0.85)';
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(0.9, hexR * 0.24), 0, Math.PI * 2);
        ctx.fill();
      }
      if (t.nw) {
        ctx.fillStyle = '#f5d47a';
        ctx.strokeStyle = '#1d140c';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(2.5, hexR * 0.68), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Starting capital pins
    preview.starts.forEach(([sq, sr], idx) => {
      const p = axialToPixel(sq, sr);
      const sx = p.x * scale + ox;
      const sy = p.y * scale + oy;
      ctx.fillStyle = idx === 0 ? '#a82c22' : '#f2e8d4';
      ctx.strokeStyle = '#1b140d';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(4.5, hexR * 1.15), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = idx === 0 ? '#f7efe0' : '#1b140d';
      ctx.font = '700 8px "IBM Plex Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(idx + 1), sx, sy + 0.4);
    });

    // Subtle antique inner vignette frame
    ctx.strokeStyle = 'rgba(232, 214, 174, 0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(4, 4, cssW - 8, cssH - 8);
  }, [preview, height, sizeTick]);

  return (
    <div className="atlas-preview-frame" style={{ height }}>
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
      {loading && <div className="atlas-preview-loading">Чертим карту...</div>}
    </div>
  );
}
