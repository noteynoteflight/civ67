import { useMemo, useState } from 'react';
import {
  BUILDINGS, BUILDING_BY_ID, CITY_PROFILES, MAX_QUEUE_LENGTH, POLICY_BRANCHES, PROJECTS, RESOURCES, TECH_BY_ID, UNIT_TYPES, WONDERS, WONDER_BY_ID, getBuildingDisplayName, getBuildingStats, getBuyPrice, getUnitStats,
  type BuildingId, type CityProfileId, type NationId, type WonderId,
} from '@veka/content';
import type { CityDetailView, OrderKind, PlayerView } from '@veka/protocol';
import type { SendCommand } from '../../state/commands';
import { sfx } from '../../audio/sfx';
import { GameIcon, YIELD_LABELS, YieldIcon, type YieldKey } from '../GameIcon';
import { Icon } from '../Icons';
import { plural, turnsLabel } from '../plural';

interface Option {
  kind: OrderKind;
  id: string;
  name: string;
  effect: string;
  cost: number;
  blocked: string | null;
}

const PROFILE_SHORT: Record<CityProfileId, string> = {
  balance: 'Баланс', growth: 'Рост', production: 'Стройка', science: 'Наука', trade: 'Золото', defense: 'Оборона',
};
const TABS = [['all', 'Всё'], ['building', 'Здания'], ['unit', 'Отряды'], ['wonder', 'Чудеса']] as const;

function buildOptions(view: PlayerView, city: CityDetailView): Option[] {
  const nation = view.self.nation as NationId;
  const has = (t: string | null) => !t || view.self.techs.includes(t);
  const queued = new Set(city.queue.map((q) => `${q.kind}:${q.refId}`));
  const tech = (t: string | null) => (has(t) ? null : `Нужна технология «${TECH_BY_ID[t as keyof typeof TECH_BY_ID].name}»`);
  const out: Option[] = [];
  for (const b of BUILDINGS) {
    if (city.buildings.includes(b.id) || queued.has(`building:${b.id}`)) continue;
    const st = getBuildingStats(b.id, nation);
    const parts = ([['еды', st.food], ['производства', st.production], ['золота', st.gold], ['науки', st.science], ['культуры', st.culture], ['счастья', st.happiness]] as [string, number | undefined][])
      .filter(([, v]) => v).map(([n, v]) => `+${v} ${n}`);
    if (st.sciencePerPop) parts.push(`+${st.sciencePerPop} науки за жителя`);
    if (st.maxHpBonus) parts.push(`+${st.maxHpBonus} здоровья города`);
    const coastal = !b.coastalOnly || city.ownedTiles.some(([q, r]) => view.tiles.find((t) => t.q === q && t.r === r)?.terrain === 'coast');
    out.push({
      kind: 'building', id: b.id, name: st.displayName, effect: parts.join(', '), cost: b.cost,
      blocked: tech(b.tech)
        ?? (b.requiresBuilding && !city.buildings.includes(b.requiresBuilding) ? `Сначала ${getBuildingDisplayName(b.requiresBuilding, nation).toLowerCase()}` : null)
        ?? (coastal ? null : 'Нужен город у моря'),
    });
  }
  for (const u of Object.values(UNIT_TYPES)) {
    const st = getUnitStats(u.id, nation);
    const coastal = !u.coastalOnly || city.ownedTiles.some(([q, r]) => view.tiles.find((t) => t.q === q && t.r === r)?.terrain === 'coast');
    out.push({
      kind: 'unit', id: u.id, name: st.displayName, cost: u.cost,
      effect: u.id === 'settler' ? 'Основывает новый город, забирает 1 жителя' : `Сила ${st.ranged ? `${st.melee}, стрельба ${st.ranged}` : st.melee}, ход ${st.moves}`,
      blocked: tech(u.tech)
        ?? (u.resource && (view.self.supply[u.resource]?.available ?? 0) < 1 ? `Нужен ресурс: ${RESOURCES[u.resource].name.toLowerCase()}` : null)
        ?? (coastal ? null : 'Нужен город у моря')
        ?? (u.id === 'settler' && city.population < 2 ? 'Нужно 2 жителя' : null),
    });
  }
  for (const w of WONDERS) {
    if (view.wondersTaken[w.id] || queued.has(`wonder:${w.id}`)) continue;
    out.push({ kind: 'wonder', id: w.id, name: w.name, effect: `${w.effectLabel}. Чудо может построить только одна держава`, cost: w.cost, blocked: view.self.era < w.era ? 'Откроется в следующей эпохе' : null });
  }
  for (const p of PROJECTS) {
    if (city.projectsCompleted.includes(p.id) || view.self.modulesDone.includes(p.id) || queued.has(`project:${p.id}`)) continue;
    if (p.id === 'spaceport' && view.self.spaceportCityId) continue;
    if (p.id === 'world_fair' && view.self.worldFairCityId) continue;
    const missing = p.techs.find((t) => !has(t));
    const branches = POLICY_BRANCHES.filter((b) => (view.self.policies[b.id] ?? 0) >= 3).length;
    out.push({
      kind: 'project', id: p.id, name: p.name, effect: p.effectLabel, cost: p.cost,
      blocked: (missing ? tech(missing) : null)
        ?? (p.requiresSpaceport && !view.self.spaceportCityId ? 'Сначала космодром' : null)
        ?? (p.requiresBranches && branches < p.requiresBranches ? `Завершите ветки культуры: ${branches}/${p.requiresBranches}` : null),
    });
  }
  return out;
}

/** Не больше трёх советов: по одному на самую насущную нужду. */
function advise(view: PlayerView, city: CityDetailView, options: Option[]): Map<string, string> {
  const free = new Set(options.filter((o) => !o.blocked).map((o) => `${o.kind}:${o.id}`));
  const tips = new Map<string, string>();
  const add = (key: string, why: string) => { if (tips.size < 3 && free.has(key)) tips.set(key, why); };
  const army = view.units.filter((u) => u.owner === view.mySeatId && !u.civilian && u.type !== 'scout').length;
  const settlers = view.units.some((u) => u.owner === view.mySeatId && u.type === 'settler') || view.cities.some((c) => c.queue.some((q) => q.refId === 'settler'));
  if (army < view.cities.length) add('unit:warrior', 'Городу нужна защита');
  if (view.cities.length < 4 && !settlers) add('unit:settler', 'Больше городов — быстрее развитие');
  if (city.netFood < 3) add('building:granary', 'Город растёт медленно');
  if (view.self.happiness < 2) add('building:arena', 'Счастья почти не осталось');
  add('building:monument', 'Границы расширятся быстрее');
  if (view.self.goldPerTurn < 6) add('building:market', 'Мало золота');
  add('building:library', 'Ускорит науку');
  add('building:workshop', 'Ускорит стройку');
  return tips;
}

export function CityPanel({ view, city, auto, shotMode, enemies, onAuto, onShot, onSelect, onClose, send }: {
  view: PlayerView;
  city: CityDetailView;
  auto: boolean;
  shotMode: boolean;
  enemies: number;
  onAuto: (on: boolean) => void;
  onShot: () => void;
  onSelect: (city: CityDetailView) => void;
  onClose: () => void;
  send: SendCommand;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('all');
  const [showBlocked, setShowBlocked] = useState(false);
  const options = useMemo(() => buildOptions(view, city), [view, city]);
  const tips = useMemo(() => advise(view, city, options), [view, city, options]);
  const locked = view.self.ready || view.phase !== 'active';
  const prod = Math.max(0.5, city.netProduction);
  const turns = (cost: number) => Math.max(1, Math.ceil(cost / prod));
  const idx = view.cities.findIndex((c) => c.id === city.id);
  const go = (d: number) => { sfx.click(); onSelect(view.cities[(idx + d + view.cities.length) % view.cities.length]!); };
  const growth = city.netFood > 0 ? Math.max(1, Math.ceil((city.foodNeeded - city.foodStored) / city.netFood)) : null;
  const border = city.netCulture > 0 ? Math.max(1, Math.ceil((city.cultureNeeded - city.cultureStored) / city.netCulture)) : null;
  const full = city.queue.length >= MAX_QUEUE_LENGTH;
  const current = city.queue[0];
  const visible = options.filter((o) => (tab === 'all' || o.kind === tab || (tab === 'wonder' && o.kind === 'project')));
  const order = [...tips.keys()];
  const rank = (o: Option) => (tips.has(`${o.kind}:${o.id}`) ? order.indexOf(`${o.kind}:${o.id}`) : order.length);
  const free = visible.filter((o) => !o.blocked).sort((a, b) => rank(a) - rank(b));
  const blocked = visible.filter((o) => o.blocked);
  const yields: [YieldKey, number][] = [['food', city.netFood], ['production', city.netProduction], ['gold', city.netGold], ['science', city.netScience], ['culture', city.netCulture]];

  const buyButton = (kind: OrderKind, refId: string, price: number, label: string) => {
    if (kind !== 'building' && kind !== 'unit') return null;
    const missing = Math.ceil(price - view.self.gold);
    return (
      <button className="build-buy" disabled={locked || missing > 0} aria-label={`${label} за ${price} золота`} title={missing > 0 ? `Не хватает ${missing} золота` : label} onClick={() => { sfx.coin(); send({ type: 'BUY_ORDER', city: city.id, order: { kind, refId } }); }}>
        <YieldIcon kind="gold" size={15} /> {price}
      </button>
    );
  };

  const row = (o: Option) => {
    const key = `${o.kind}:${o.id}`;
    const price = getBuyPrice(o.cost, city.invested[key]);
    const tip = tips.get(key);
    const off = Boolean(o.blocked) || locked || full;
    const build = () => { sfx.click(); send({ type: 'QUEUE', city: city.id, action: 'add', order: { kind: o.kind, refId: o.id } }); };
    return (
      <div key={key} className={`build-row ${o.blocked ? 'blocked' : ''} ${tip ? 'tip' : ''}`}>
        <button className="build-main" disabled={off} onClick={build}>
          <span className="build-icon"><GameIcon name={o.id} size={30} /></span>
          <span className="build-text">
            <b>{o.name}</b>
            <small>{o.blocked ?? o.effect}</small>
            {tip && <em>{tip}</em>}
          </span>
        </button>
        {!o.blocked && (
          <span className="build-side">
            <button className="build-turns" disabled={off} tabIndex={-1} title="Построить" onClick={build}>{turnsLabel(turns(o.cost))}</button>
            {buyButton(o.kind, o.id, price, 'Купить сразу')}
          </span>
        )}
      </div>
    );
  };

  return (
    <aside className="panel city-panel" aria-label={`Город ${city.name}`}>
      <header>
        <div>
          <h2>{city.originalCapitalOf && <span className="star" title="Столица">★</span>}{city.name}</h2>
          <p>{plural(city.population, 'житель', 'жителя', 'жителей')}, {growth ? `ещё один через ${turnsLabel(growth)}` : 'еды на рост не хватает'}</p>
        </div>
        {view.cities.length > 1 && <button className="round-btn" onClick={() => go(-1)} aria-label="Предыдущий город"><Icon name="chevronLeft" size={20} strokeWidth={2.4} /></button>}
        {view.cities.length > 1 && <button className="round-btn" onClick={() => go(1)} aria-label="Следующий город"><Icon name="chevronRight" size={20} strokeWidth={2.4} /></button>}
        <button className="round-btn" onClick={onClose} aria-label="Закрыть город"><Icon name="close" size={18} strokeWidth={2.6} /></button>
      </header>
      <div className="city-scroll">
        <div className="city-yields">
          {yields.map(([k, v]) => <span key={k} data-tip={`${YIELD_LABELS[k]} за ход`}><YieldIcon kind={k} size={22} /><b className={v < 0 ? 'neg' : ''}>{v > 0 ? '+' : ''}{v}</b></span>)}
        </div>
        <div className="city-bars">
          {([
            ['Рост', growth ? `${growth} х.` : 'нет', 'food', city.foodStored / Math.max(1, city.foodNeeded), `Запас еды: ${Math.floor(city.foodStored)} из ${city.foodNeeded}\nКогда наберётся, появится новый житель`],
            ['Границы', border ? `${border} х.` : 'нет', 'culture', city.cultureStored / Math.max(1, city.cultureNeeded), `Культура: ${Math.floor(city.cultureStored)} из ${city.cultureNeeded}\nКогда наберётся, город займёт новую клетку`],
            ['Оборона', `${city.strength}`, 'hp', city.hp / Math.max(1, city.maxHp), `Сила обороны ${city.strength}\nЗдоровье города: ${city.hp} из ${city.maxHp}`],
          ] as const).map(([label, value, tone, part, tip]) => (
            <div key={label} data-tip={tip} tabIndex={0}>
              <span>{label}<b>{value}</b></span>
              <span className={`bar ${tone}`}><span style={{ width: `${Math.min(100, part * 100)}%` }} /></span>
            </div>
          ))}
        </div>
        {enemies > 0 && city.canShoot && (
          <button className="btn danger" disabled={locked} onClick={onShot}><GameIcon name="target" size={18} /> {shotMode ? 'Выберите цель на карте' : 'Обстрелять врага'}</button>
        )}
        <div className="seg city-focus" role="group" aria-label="Чем заняты жители">
          {CITY_PROFILES.slice().sort((a) => (a.id === 'balance' ? -1 : 0)).map((p) => (
            <button key={p.id} className={city.profile === p.id ? 'active' : ''} disabled={locked} onClick={() => { sfx.click(); send({ type: 'PROFILE', city: city.id, profile: p.id }); }}>
              {PROFILE_SHORT[p.id]}
            </button>
          ))}
        </div>

        {current ? (
          <>
            <h4>Сейчас строится</h4>
            {city.queue.map((q, i) => (
              <div key={`${q.kind}:${q.refId}:${i}`} className={`queue-row ${i === 0 ? 'current' : ''}`}>
                <span className="build-icon"><GameIcon name={q.refId} size={i === 0 ? 30 : 20} /></span>
                <span className="queue-text">
                  <b>{q.name}</b>
                  {i === 0 && <span className="bar production"><span style={{ width: `${Math.min(100, (q.invested / Math.max(1, q.cost)) * 100)}%` }} /></span>}
                </span>
                <span className="queue-turns">{turnsLabel(q.turnsLeft)}</span>
                {i === 0 && buyButton(q.kind, q.refId, getBuyPrice(q.cost, q.invested), 'Достроить сразу')}
                {i > 0 && <button className="round-btn" disabled={locked} aria-label="Построить раньше" title="Раньше" onClick={() => send({ type: 'QUEUE', city: city.id, action: 'move_up', index: i })}><Icon name="arrowUp" size={14} strokeWidth={2.4} /></button>}
                <button className="round-btn" disabled={locked} aria-label="Убрать из очереди" title="Убрать" onClick={() => send({ type: 'QUEUE', city: city.id, action: 'remove', index: i })}><Icon name="close" size={14} strokeWidth={2.4} /></button>
              </div>
            ))}
          </>
        ) : (
          <div className="queue-empty">
            <p>{city.autoBuilding ? <>Советник строит: <b>{city.autoBuilding.name}</b>, {turnsLabel(city.autoBuilding.turnsLeft)}</> : 'Город меняет производство на золото.'}</p>
          </div>
        )}

        <div className="build-head">
          <h4>{current ? 'Добавить в очередь' : 'Что построить?'}</h4>
          <span className="muted">{full ? 'Очередь заполнена' : `${city.queue.length}/${MAX_QUEUE_LENGTH}`}</span>
        </div>
        <div className="seg" role="tablist">
          {TABS.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>{label}</button>)}
        </div>
        {free.map(row)}
        {blocked.length > 0 && <button className="link-btn" onClick={() => setShowBlocked((s) => !s)}>{showBlocked ? 'Скрыть недоступное' : `Пока недоступно: ${blocked.length}`}</button>}
        {showBlocked && blocked.map(row)}

        {(city.buildings.length > 0 || city.wonders.length > 0) && (
          <>
            <h4>Построено</h4>
            <div className="built">
              {city.wonders.map((w) => <span key={w} className="wonder" data-tip={`${WONDER_BY_ID[w as WonderId]?.name}\n${WONDER_BY_ID[w as WonderId]?.effectLabel}`}><GameIcon name={w} size={22} /></span>)}
              {city.buildings.map((b) => <span key={b} data-tip={`${getBuildingDisplayName(b as BuildingId, view.self.nation as NationId)}\n${BUILDING_BY_ID[b as BuildingId]?.effectLabel}`}><GameIcon name={b} size={22} /></span>)}
            </div>
          </>
        )}
        <p className="muted city-foot">Нажмите на клетку вокруг города, чтобы улучшить её, купить или назначить жителя.</p>
      </div>
      {!current && (
        <footer><button className={`btn ${auto ? 'primary' : ''}`} aria-pressed={auto} onClick={() => { sfx.click(); onAuto(!auto); }}>{auto ? 'Строит советник. Вернуть управление' : 'Доверить стройку советнику'}</button></footer>
      )}
    </aside>
  );
}
