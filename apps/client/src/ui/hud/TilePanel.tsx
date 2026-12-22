import {
  DISCOUNTED_IMPROVEMENT_COST, IMPROVEMENTS, IMPROVEMENT_COST, NATION_BY_ID, NATURAL_WONDER_BY_ID, RESOURCES, ROAD_COST, ROME_ROAD_COST, TERRAINS, TECH_BY_ID, UNIT_TYPES, getBuyTileCost,
  type ImprovementId, type NationId, type NaturalWonderId, type ResourceId, type TerrainId,
} from '@veka/content';
import type { CityDetailView, PlayerView, TileView } from '@veka/protocol';
import type { SendCommand } from '../../state/commands';
import { computeTileYields, hexDist } from '../../map/hexMath';
import { sfx } from '../../audio/sfx';
import { Icon } from '../Icons';
import { GameIcon, YIELD_LABELS, YieldIcon } from '../GameIcon';

export function resourceUse(id: ResourceId): string {
  const def = RESOURCES[id];
  if (def.kind === 'luxury') return 'роскошь, +4 счастья за новый вид';
  const users = Object.values(UNIT_TYPES).filter((u) => u.resource === id).map((u) => u.name.toLowerCase());
  return `нужен для отрядов: ${users.join(', ')}`;
}

export function TileYields({ tile, nation, golden }: { tile: TileView; nation: string; golden: boolean }) {
  const y = computeTileYields(tile, nation, golden);
  const items = (['food', 'production', 'gold'] as const).filter((k) => y[k] > 0);
  if (!items.length) return <span className="muted">Дохода нет</span>;
  return (
    <span className="yield-row">
      {items.map((k) => <span key={k} title={YIELD_LABELS[k]}><YieldIcon kind={k} size={18} /> {y[k]}</span>)}
    </span>
  );
}

export function tileTitle(tile: TileView): string {
  if (tile.naturalWonder) return NATURAL_WONDER_BY_ID[tile.naturalWonder as NaturalWonderId]?.name ?? '';
  return TERRAINS[tile.terrain as TerrainId]?.name ?? 'Неизвестно';
}

/** Подсказка у курсора: что это за клетка и кто на ней стоит. */
export function TileTooltip({ view, tile, x, y, viewport }: { view: PlayerView; tile: TileView; x: number; y: number; viewport: { w: number; h: number } }) {
  const def = TERRAINS[tile.terrain as TerrainId];
  if (!def) return null;
  const owner = tile.ownerSeat ? view.seats.find((s) => s.id === tile.ownerSeat) : null;
  const units = view.units.filter((u) => u.q === tile.q && u.r === tile.r);
  const res = tile.resource ? RESOURCES[tile.resource as ResourceId] : null;
  const left = x + 320 > viewport.w;
  const up = y + 210 > viewport.h;
  const relation = (id: string) => {
    const s = view.seats.find((z) => z.id === id);
    const n = NATION_BY_ID[s?.nation as NationId]?.name;
    return id === view.mySeatId ? 'ваш' : `${n}${s?.relation === 'war' ? ', война' : ''}`;
  };
  const notes = [
    def.moveCost > 1 && def.moveCost < 9 ? `движение ${def.moveCost}` : '',
    def.moveCost >= 9 ? 'непроходимо' : '',
    def.defenseBonus > 0 ? `защита +${Math.round(def.defenseBonus * 100)}%` : '',
    tile.rivers?.length ? 'река' : '',
    tile.road ? 'дорога' : '',
  ].filter(Boolean);
  return (
    <div className="panel tile-tip" style={{ left: left ? undefined : x, right: left ? viewport.w - x + 70 : undefined, top: up ? undefined : y, bottom: up ? viewport.h - y : undefined }}>
      {tile.city && <p className="tip-strong"><GameIcon name="city" size={16} /> {tile.city.name}, {relation(tile.city.owner)} · сила {tile.city.strength ?? '?'} · здоровье {tile.city.hp}/{tile.city.maxHp}</p>}
      {units.map((u) => <p key={u.id} className="tip-strong"><GameIcon name={u.type} size={16} /> {u.displayName}, {relation(u.owner)} · {u.civilian ? '' : `сила ${u.ranged > 0 ? `${u.melee}/${u.ranged}` : u.melee} · `}здоровье {u.hp}</p>)}
      <p className="tip-title">
        <b>{tileTitle(tile)}</b>
        <TileYields tile={tile} nation={view.self.nation} golden={view.self.goldenAgeTurns > 0 && tile.ownerSeat === view.mySeatId} />
      </p>
      {notes.length > 0 && <p className="muted">{notes.join(' · ')}</p>}
      {res && <p><GameIcon name={res.id} size={16} color="var(--gold)" /> <b>{res.name}</b>: {resourceUse(res.id)}{tile.improvement ? '' : '. Нужно улучшить клетку'}</p>}
      {tile.improvement && <p>{IMPROVEMENTS[tile.improvement as ImprovementId]?.name}</p>}
      {tile.ruins && <p><GameIcon name="ruins" size={16} color="var(--gold)" /> Древние руины: зайдите отрядом и получите награду</p>}
      {owner && !tile.city && <p className="muted">Земля: {NATION_BY_ID[owner.nation as NationId]?.name}</p>}
      {tile.state === 'explored' && <p className="muted">Сейчас не видно: отряды могли измениться</p>}
    </div>
  );
}

/** Карточка выбранной клетки с действиями. */
export function TilePanel({ view, tile, selectedCity, onClose, onDiplomacy, send }: {
  view: PlayerView;
  tile: TileView;
  selectedCity: CityDetailView | null;
  onClose: () => void;
  onDiplomacy: () => void;
  send: SendCommand;
}) {
  const def = TERRAINS[tile.terrain as TerrainId];
  if (!def) return null;
  const own = tile.ownerSeat === view.mySeatId;
  const owner = tile.ownerSeat ? view.seats.find((s) => s.id === tile.ownerSeat) : null;
  const locked = view.self.ready || view.phase !== 'active';
  const imp = def.improvement ? IMPROVEMENTS[def.improvement] : null;
  const impCost = (view.self.policies.citizenship ?? 0) >= 2 ? DISCOUNTED_IMPROVEMENT_COST : IMPROVEMENT_COST;
  const roadCost = view.self.nation === 'rome' ? ROME_ROAD_COST : ROAD_COST;
  const buyCost = getBuyTileCost(view.self.nation);
  const to: [number, number] = [tile.q, tile.r];
  const res = tile.resource ? RESOURCES[tile.resource as ResourceId] : null;
  const near = view.cities.filter((c) => hexDist([c.q, c.r], to) <= 2).sort((a, b) => hexDist([a.q, a.r], to) - hexDist([b.q, b.r], to));
  const buyer = selectedCity && near.includes(selectedCity) ? selectedCity : near[0];
  const bonus = imp ? (Object.entries(imp.bonus) as ['food' | 'production' | 'gold', number][]) : [];
  const price = (cost: number) => <span className={`price ${view.self.gold < cost ? 'short' : ''}`}><YieldIcon kind="gold" size={16} /> {cost}</span>;

  return (
    <section className="panel tile-panel" aria-label="Клетка">
      <header>
        <div>
          <h3>{tileTitle(tile)}{owner && <small>{own ? view.cities.find((c) => c.id === tile.ownerCity)?.name ?? 'ваша земля' : NATION_BY_ID[owner.nation as NationId]?.name}</small>}</h3>
          <TileYields tile={tile} nation={view.self.nation} golden={own && view.self.goldenAgeTurns > 0} />
        </div>
        <button className="panel-close" onClick={onClose} aria-label="Закрыть"><Icon name="close" size={16} strokeWidth={2.6} /></button>
      </header>
      {res && (
        <p className="tile-res"><GameIcon name={res.id} size={22} color="var(--gold)" /><span><b>{res.name}</b>: {resourceUse(res.id)}{res.revealedBy && !view.self.techs.includes(res.revealedBy) ? `. Нужна технология «${TECH_BY_ID[res.revealedBy].name}»` : own && tile.improvement ? '. Подключено' : own ? '. Улучшите клетку, чтобы подключить' : ''}</span></p>
      )}
      {own && (
        <div className="tile-actions">
          {imp && !tile.improvement && (
            <button className="tile-action main" disabled={locked || view.self.gold < impCost} onClick={() => { sfx.coin(); send({ type: 'IMPROVE', to, kind: 'improvement' }); }}>
              <GameIcon name={imp.id} size={26} />
              <span><b>Построить: {imp.name.toLowerCase()}</b><small>{bonus.map(([k, v]) => <span key={k}>+{v} <YieldIcon kind={k} size={14} /></span>)} сразу</small></span>
              {price(impCost)}
            </button>
          )}
          {!tile.road && def.passableLand && (
            <button className="tile-action" disabled={locked || view.self.gold < roadCost} onClick={() => { sfx.coin(); send({ type: 'IMPROVE', to, kind: 'road' }); }}>
              <GameIcon name="road" size={26} />
              <span><b>Проложить дорогу</b><small>Отряды идут вдвое быстрее</small></span>
              {price(roadCost)}
            </button>
          )}
          {tile.ownerCity && (
            <button className={`tile-action ${tile.lockedByCity ? 'active' : ''}`} disabled={locked} onClick={() => { sfx.click(); send({ type: 'ASSIGN', city: tile.ownerCity!, to, locked: !tile.lockedByCity }); }}>
              <GameIcon name={tile.lockedByCity ? 'lock' : 'citizen'} size={26} />
              <span>
                <b>{tile.lockedByCity ? 'Освободить жителя' : tile.workedByCity ? 'Закрепить жителя' : 'Послать жителя работать'}</b>
                <small>{tile.lockedByCity ? 'Работает по вашему приказу' : tile.workedByCity ? 'Сейчас работает, клетка приносит доход' : 'Сейчас пустует и дохода не даёт'}</small>
              </span>
            </button>
          )}
        </div>
      )}
      {!tile.ownerSeat && buyer && (
        <div className="tile-actions">
          <button className="tile-action main" disabled={locked || view.self.gold < buyCost} onClick={() => { sfx.coin(); send({ type: 'BUY_TILE', city: buyer.id, to }); }}>
            <GameIcon name="found" size={26} />
            <span><b>Купить клетку</b><small>Присоединить к городу {buyer.name}</small></span>
            {price(buyCost)}
          </button>
        </div>
      )}
      {!tile.ownerSeat && !buyer && <p className="muted">Ничья земля. Клетки покупаются в двух шагах от вашего города.</p>}
      {owner && !own && (
        <div className="panel-row"><span className="muted">{owner.relation === 'war' ? 'Вы воюете.' : 'Без войны или открытых границ сюда не пройти.'}</span><button className="btn" onClick={onDiplomacy}>Дипломатия</button></div>
      )}
    </section>
  );
}

/** Карточка чужого города. */
export function ForeignCityPanel({ view, tile, onClose, onDiplomacy }: { view: PlayerView; tile: TileView; onClose: () => void; onDiplomacy: () => void }) {
  const c = tile.city!;
  const seat = view.seats.find((s) => s.id === c.owner);
  const nation = NATION_BY_ID[seat?.nation as NationId];
  return (
    <section className="panel unit-panel" aria-label="Чужой город">
      <header>
        <span className="unit-portrait" style={{ background: nation?.color }}><GameIcon name={seat?.nation ?? 'city'} size={42} color="#fff" /></span>
        <div className="unit-info">
          <h3>{c.name}<small>{nation?.name}</small></h3>
          <span className={`unit-status ${seat?.relation === 'war' ? 'war' : ''}`}>{seat?.relation === 'war' ? 'Война' : 'Мир'}{c.originalCapitalOf ? ' · исходная столица' : ''}</span>
          <div className="unit-stats">
            <span><GameIcon name="population" size={16} /> {c.population}</span>
            <span><GameIcon name="heal" size={16} color="var(--food)" /> {c.hp}/{c.maxHp}</span>
            <span><GameIcon name="war" size={16} color="var(--ink-2)" /> {c.strength ?? '?'}</span>
            {c.hasWalls && <span><GameIcon name="walls" size={16} /> стены</span>}
          </div>
          {tile.state === 'explored' && <p className="muted">Сведения с хода {c.seenTurn}</p>}
        </div>
        <button className="panel-close" onClick={onClose} aria-label="Закрыть"><Icon name="close" size={16} strokeWidth={2.6} /></button>
      </header>
      <div className="panel-row"><span className="muted">{nation?.traitName}: {nation?.traitDescription}</span><button className="btn" onClick={onDiplomacy}>Дипломатия</button></div>
    </section>
  );
}
