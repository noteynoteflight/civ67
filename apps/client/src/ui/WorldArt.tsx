import { useEffect, useRef } from 'react';
import { drawLand, drawSettlement, drawWaves, terrainColors } from '../map/dusk';
import { axialToPixel, hexCorners, HEX_DIRS } from '../map/hexMath';

// Small illustrations of the six landforms. The server generates the actual
// world only once the match begins. No seed or undiscovered terrain is used.
const worlds: Record<string,string[]> = {
  continents: ['ffh......gg','gphg...hfg.','fggpf..phfg','.pfh...gf..','..g.....p..'],
  archipelago: ['..h...fg..p','.fg..g...hf','..p..gh...g','gf...f..p..','.h..g..fh..'],
  inland_sea: ['gffhgpfgfhg','phfg...gpff','fg.......gh','pfh....gggp','gpfhgfphffg'],
  highlands: ['ffhhfgphfhg','hhhpphfhhfg','fpghfggphhg','gfhhghhfpgf','gfhphgghhhg'],
  pangaea: ['....hfg....','..ggfhfpg..','.fghpgghfg.','.phffphgf..','...gfpg....'],
  twin_worlds: ['gfhg...fgpf','fghp..hfhpg','hfgp...hgff','fphg..phggf','.pg.....fh.'],
};
const land = {f:'forest',g:'grassland',p:'plains',h:'hills'} as const;
const sail = new Path2D('M0 -24 L0 1 L-17 1 Z M4 -20 Q19 -10 17 1 L4 1 Z');
const hull = new Path2D('M-21 4 H22 L14 12 H-14Z');

export function WorldArt({kind, flag}: {kind:string; flag:string}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    const rows = worlds[kind] ?? worlds.continents!;
    const at = (q:number,r:number) => rows[2+r]?.[5+q+Math.floor(r/2)] ?? '.';
    ctx.setTransform(2,0,0,2,720,280);
    ctx.fillStyle = terrainColors.ocean;
    ctx.fillRect(-360,-140,720,280);
    let capital = {x:0,y:0};
    for (let r=-3;r<=3;r++) for (let q=-7;q<=7;q++) {
      const {x,y} = axialToPixel(q,r);
      const code = at(q,r);
      const site = r === 0 && q === (kind === 'archipelago' ? 0 : kind === 'inland_sea' ? -4 : -3);
      const coastal = HEX_DIRS.some(([a,b])=>at(q+a,r+b)!=='.');
      const terrain = code === '.' ? (coastal ? 'coast' : 'ocean') : land[code as keyof typeof land];
      ctx.fillStyle = terrainColors[terrain];
      ctx.beginPath();
      for(const pt of hexCorners(x,y,38.3)) ctx.lineTo(pt.x,pt.y);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#07263740';
      ctx.lineWidth = .9;
      ctx.stroke();
      if (site) capital = {x,y};
      else if (terrain==='ocean' || terrain==='coast') drawWaves(ctx,x,y);
      else drawLand(ctx,terrain,x,y,.5,.5);
    }
    if (kind!=='highlands') {
      const sea = rows[2]!.split('').map((c,i)=>c==='.'?i-5:100).sort((a,b)=>Math.abs(a)-Math.abs(b))[0]!;
      ctx.save();
      ctx.translate(axialToPixel(sea,0).x,0);
      ctx.fillStyle = '#0a293d6b';
      ctx.beginPath();
      ctx.ellipse(2,13,22,4,0,0,Math.PI*2);
      ctx.fill();
      ctx.fillStyle = '#fff1c9';
      ctx.fill(sail);
      ctx.fillStyle = '#753f2e';
      ctx.fill(hull);
      ctx.fillRect(0,-25,3,30);
      ctx.fillStyle = flag;
      ctx.fillRect(2,-25,11,5);
      ctx.restore();
    }
    ctx.translate(capital.x,capital.y);
    ctx.scale(1.35,1.35);
    drawSettlement(ctx,5,5,flag);
  },[kind,flag]);
  return <canvas className="world-art" width={1440} height={560} ref={ref} aria-hidden="true"/>;
}
