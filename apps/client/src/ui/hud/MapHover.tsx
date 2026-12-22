import { useEffect, useState } from 'react';
import type { CombatForecast, PlayerView, TileView } from '@veka/protocol';
import { GameIcon } from '../GameIcon';
import { TileTooltip } from './TilePanel';

/** Всё, что ходит за курсором над картой: подсказка о клетке и прогноз боя. Свой слушатель мыши, чтобы не перерисовывать HUD. */
export function MapHover({ view, tile, forecast, shotDamage, enabled }: {
  view: PlayerView;
  tile: TileView | null;
  forecast: CombatForecast | null;
  shotDamage: number | null;
  enabled: boolean;
}) {
  const [pos, setPos] = useState({ x: 0, y: 0, buttons: 0, onMap: false });
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const move = (e: PointerEvent) =>
      setPos({ x: e.clientX, y: e.clientY, buttons: e.buttons, onMap: e.pointerType === 'mouse' && (e.target as HTMLElement).classList?.contains('map-canvas') });
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  }, []);
  const key = tile ? `${tile.q},${tile.r}` : '';
  useEffect(() => {
    setReady(false);
    if (!key) return;
    const id = window.setTimeout(() => setReady(true), 350);
    return () => window.clearTimeout(id);
  }, [key]);

  const viewport = { w: window.innerWidth, h: window.innerHeight };
  if (forecast) return <Forecast f={forecast} pos={pos.onMap ? pos : null} viewport={viewport} />;
  if (!enabled || !tile || tile.state === 'hidden' || !pos.onMap || pos.buttons) return null;
  if (shotDamage !== null) {
    return <div className="panel tile-tip" style={{ left: pos.x + 18, top: pos.y + 18 }}><p className="tip-strong"><GameIcon name="target" size={16} color="var(--red)" /> Урон около {shotDamage}</p><p className="muted">Нажмите, чтобы выстрелить</p></div>;
  }
  if (!ready) return null;
  return <TileTooltip view={view} tile={tile} x={pos.x + 18} y={pos.y + 18} viewport={viewport} />;
}

/** Прогноз боя. У курсора это подсказка, после касания — карточка с кнопками. */
export function Forecast({ f, pos, viewport, onAttack, onCancel }: {
  f: CombatForecast; pos?: { x: number; y: number } | null; viewport?: { w: number; h: number }; onAttack?: () => void; onCancel?: () => void;
}) {
  const verdict =
    f.defenderHpAfter <= 0 ? ['Победа', 'good']
    : f.attackerHpAfter <= 0 ? ['Поражение', 'bad']
    : f.attackerDamage >= f.defenderDamage * 1.4 ? ['Бой в вашу пользу', 'good']
    : f.attackerDamage >= f.defenderDamage * 0.8 ? ['Силы равны', 'even']
    : ['Бой не в вашу пользу', 'bad'];
  const notes = [
    f.terrainBonusPct > 0 && `${f.terrainLabel}: защита +${f.terrainBonusPct}%`,
    f.riverPenalty && 'Атака через реку: защита +20%',
    f.garrisonBonus && 'Гарнизон: защита +20%',
    f.fortifyBonusPct > 0 && `Враг укреплён: +${f.fortifyBonusPct}%`,
    f.flankingBonusPct > 0 && `Ваши рядом: атака +${f.flankingBonusPct}%`,
    f.siegeBonus && 'Осада: урон по городу ×2',
  ].filter(Boolean);
  const far = f.reason === 'Вне дальности';
  const style = pos && viewport
    ? {
        left: Math.max(8, Math.min(pos.x + 20, viewport.w - 330)),
        ...(pos.y + 230 > viewport.h ? { bottom: viewport.h - pos.y + 16 } : { top: pos.y + 20 }),
      }
    : onAttack ? undefined : { left: '50%', top: 130, transform: 'translateX(-50%)' };
  const side = (name: string, dmg: number, after: number) => (
    <div className="fc-side">
      <span className="fc-name"><b>{name}</b><em>−{dmg}</em></span>
      <span className="bar hp left"><span style={{ width: `${Math.max(0, Math.min(100, after))}%` }} /></span>
      <small>{after <= 0 ? 'погибнет' : `останется ${after}`}</small>
    </div>
  );
  return (
    <div className={`panel forecast ${onAttack ? 'touch' : ''}`} style={style}>
      <p className={`fc-verdict ${verdict[1]}`}>{verdict[0]}</p>
      <div className="fc-sides">
        {side(f.attackerName, f.defenderDamage, f.attackerHpAfter)}
        {side(f.targetName, f.attackerDamage, f.defenderHpAfter)}
      </div>
      {notes.length > 0 && <p className="muted">{notes.join('. ')}</p>}
      {onAttack ? (
        <div className="fc-actions">
          <button className="btn" onClick={onCancel}>Отмена</button>
          <button className="btn accent" onClick={onAttack}>{f.canAttack ? 'Атаковать' : far ? 'Подойти' : f.reason === 'Нужна война' ? 'Объявить войну' : 'Атаковать'}</button>
        </div>
      ) : null}
      {(!onAttack || (!f.canAttack && !far)) && <p className={f.canAttack || far ? 'fc-hint' : 'warn-text'}>{f.canAttack ? 'ПКМ: атаковать' : far ? 'Далеко. ПКМ: подойти' : f.reason}</p>}
    </div>
  );
}

/** Единая подсказка для всех элементов с data-tip. */
export function HudTips() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; up: boolean } | null>(null);
  useEffect(() => {
    let timer = 0;
    const show = (e: Event) => {
      const el = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-tip]');
      window.clearTimeout(timer);
      if (!el) { setTip(null); return; }
      timer = window.setTimeout(() => {
        const r = el.getBoundingClientRect();
        const up = r.top > window.innerHeight / 2;
        if (el.isConnected) setTip({ text: el.dataset.tip!, x: Math.min(window.innerWidth - 160, Math.max(160, r.left + r.width / 2)), y: up ? window.innerHeight - r.top + 8 : r.bottom + 8, up });
      }, 220);
    };
    const hide = () => { window.clearTimeout(timer); setTip(null); };
    document.addEventListener('pointerover', show);
    document.addEventListener('focusin', show);
    document.addEventListener('pointerdown', hide, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerover', show);
      document.removeEventListener('focusin', show);
      document.removeEventListener('pointerdown', hide, true);
    };
  }, []);
  if (!tip) return null;
  const [head, ...rest] = tip.text.split('\n');
  return (
    <div className="panel hud-tip" role="tooltip" style={{ left: tip.x, ...(tip.up ? { bottom: tip.y } : { top: tip.y }) }}>
      <b>{head}</b>
      {rest.map((l) => <span key={l}>{l}</span>)}
    </div>
  );
}
