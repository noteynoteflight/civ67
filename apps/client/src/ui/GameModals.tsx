import { useState } from 'react';
import {
  BUILDINGS,
  CITY_PROFILES,
  COURSES,
  ERAS,
  GOLD_BUY_MULTIPLIER,
  GREAT_PEOPLE,
  NATION_BY_ID,
  POLICY_BRANCHES,
  PROJECTS,
  RESOURCES,
  TECHS,
  UNIT_TYPES,
  WONDERS,
  getBuildingDisplayName,
  getUnitDisplayName,
  type CityProfileId,
  type NationId,
  type PolicyBranchId,
  type ResourceId,
} from '@veka/content';
import type { CityDetailView, Command, Coord, PlayerView } from '@veka/protocol';
import { sfx } from '../audio/sfx';

export type ModalId =
  | null
  | 'tech'
  | 'policy'
  | 'city'
  | 'empire'
  | 'army'
  | 'diplomacy'
  | 'victory'
  | 'chat'
  | 'settings'
  | 'help';

interface Props {
  modal: ModalId;
  view: PlayerView;
  selectedCity: CityDetailView | null;
  soundEnabled: boolean;
  hudScale: number;
  onToggleSound: (v: boolean) => void;
  onHudScale: (v: number) => void;
  onClose: () => void;
  onSend: (cmd: Omit<Command, 'id' | 'turn'>) => void;
  onJumpTo: (coord: Coord) => void;
  onSelectUnit: (unitId: string) => void;
  onSelectCity: (cityId: string) => void;
  onLeaveRoom: () => void;
}

export function GameModals({
  modal,
  view,
  selectedCity,
  soundEnabled,
  hudScale,
  onToggleSound,
  onHudScale,
  onClose,
  onSend,
  onJumpTo,
  onSelectUnit,
  onSelectCity,
  onLeaveRoom,
}: Props) {
  const [chatText, setChatText] = useState('');
  const [chatChannel, setChatChannel] = useState<'global' | 'private'>('global');
  const [chatTarget, setChatTarget] = useState<string>('');
  const [firstHalf, setFirstHalf] = useState(view.firstHalfSec);
  const [secondHalf, setSecondHalf] = useState(view.secondHalfSec);
  const [warConfirmSeat, setWarConfirmSeat] = useState<string | null>(null);
  const [onlyAvailable, setOnlyAvailable] = useState(true);
  const [cityTab, setCityTab] = useState<'all' | 'building' | 'unit' | 'wonder' | 'project'>('all');

  if (!modal) return null;

  const nation = view.self.nation as NationId;
  const seatMap = new Map(view.seats.map((s) => [s.id, s]));

  const titleMap: Record<Exclude<ModalId, null>, string> = {
    tech: 'Наука и эпохи',
    policy: 'Культура, курс и черты',
    city: selectedCity ? `Город: ${selectedCity.name}` : 'Город',
    empire: `Держава: ${NATION_BY_ID[nation]?.name ?? nation}`,
    army: 'Войска',
    diplomacy: 'Дипломатия и сделки',
    victory: 'Победы, чудеса и великие люди',
    chat: 'Чат и журнал событий',
    settings: 'Настройки и управление матчем',
    help: 'Цивилопедия и горячие клавиши',
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className={`modal-box ${modal === 'settings' || modal === 'chat' ? 'narrow' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2>{titleMap[modal]}</h2>
          <button className="btn btn-xs" onClick={onClose}>✕</button>
        </div>

        <div className="modal-body">
          {modal === 'tech' && (
            <>
              <div className="ctx-sub">
                Эпоха: <strong>{ERAS[view.self.era]?.name}</strong> · Наука: <strong>+{view.self.sciencePerTurn}/ход</strong> ·
                Для перехода в следующую эпоху достаточно 2 из 3 технологий текущей.
              </div>
              {ERAS.map((era) => {
                const eraTechs = TECHS.filter((t) => t.era === era.id);
                const unlocked = era.id <= view.self.era;
                return (
                  <div key={era.id} className="card-item">
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                      <span>{era.name}</span>
                      <span className="ctx-sub">Цена: {era.techCost}</span>
                    </div>
                    <div className="grid-3">
                      {eraTechs.map((t) => {
                        const done = view.self.techs.includes(t.id);
                        const active = view.self.currentTech === t.id;
                        const prog = view.self.techProgress[t.id] ?? 0;
                        return (
                          <button
                            key={t.id}
                            className={`card-item ${active ? 'active' : ''}`}
                            style={{ cursor: unlocked && !done ? 'pointer' : 'default', textAlign: 'left', opacity: unlocked || done ? 1 : 0.45 }}
                            disabled={!unlocked || done}
                            onClick={() => {
                              sfx.click();
                              onSend({ type: 'RESEARCH', tech: t.id } as Omit<Command, 'id' | 'turn'>);
                            }}
                          >
                            <div style={{ fontWeight: 700, fontSize: 13 }}>
                              {done ? '✓ ' : active ? '● ' : ''}{t.name}
                            </div>
                            <div className="ctx-sub" style={{ fontSize: 11 }}>{t.unlocksLabel}</div>
                            {!done && prog > 0 && (
                              <div className="ctx-sub" style={{ fontSize: 11 }}>Прогресс: {prog.toFixed(0)}/{t.cost}</div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </>
          )}

          {modal === 'policy' && (
            <>
              <div className="card-item">
                <div style={{ fontWeight: 700 }}>Стартовый курс (один бесплатный выбор)</div>
                <div className="grid-2">
                  {(['tradition', 'expansion'] as const).map((cid) => {
                    const c = COURSES[cid];
                    const chosen = view.self.course === cid;
                    return (
                      <button
                        key={cid}
                        className={`card-item ${chosen ? 'active' : ''}`}
                        style={{ cursor: !view.self.course ? 'pointer' : 'default', textAlign: 'left' }}
                        disabled={Boolean(view.self.course) && !chosen}
                        onClick={() => {
                          sfx.tech();
                          onSend({ type: 'COURSE', course: cid } as Omit<Command, 'id' | 'turn'>);
                        }}
                      >
                        <div style={{ fontWeight: 700 }}>{chosen ? '✓ ' : ''}{c.name}</div>
                        <div className="ctx-sub" style={{ fontSize: 12 }}>{c.description}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="ctx-sub">
                Запас культуры: <strong className="tabular">{view.self.cultureStored.toFixed(0)}</strong> (+{view.self.culturePerTurn}/ход) ·
                Следующая черта: <strong className="tabular">{view.self.nextPolicyCost}</strong> культуры.
              </div>

              <div className="grid-2">
                {POLICY_BRANCHES.map((branch) => {
                  const tier = view.self.policies[branch.id] ?? 0;
                  const canBuy = tier < 3 && view.self.cultureStored >= view.self.nextPolicyCost;
                  return (
                    <div key={branch.id} className="card-item">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong>{branch.name} ({tier}/3)</strong>
                        <button
                          className="btn btn-xs gold"
                          disabled={!canBuy}
                          onClick={() => {
                            sfx.tech();
                            onSend({ type: 'POLICY', branch: branch.id as PolicyBranchId } as Omit<Command, 'id' | 'turn'>);
                          }}
                        >
                          {tier >= 3 ? 'Завершено' : `Открыть (${view.self.nextPolicyCost})`}
                        </button>
                      </div>
                      {branch.tiers.map((desc, idx) => (
                        <div
                          key={idx}
                          style={{
                            fontSize: 12,
                            color: idx < tier ? '#a9e0a6' : 'var(--text-muted)',
                            fontWeight: idx < tier ? 600 : 400,
                          }}
                        >
                          {idx < tier ? '✓ ' : '○ '}{['I', 'II', 'III'][idx]}. {desc}
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {modal === 'city' && selectedCity && (() => {
            const effProd = Math.max(0.5, selectedCity.netProduction);
            const turnsFor = (cost: number) => Math.max(1, Math.ceil(cost / effProd));
            const growthTurns = selectedCity.netFood > 0
              ? Math.max(1, Math.ceil((selectedCity.foodNeeded - selectedCity.foodStored) / selectedCity.netFood))
              : null;
            const borderTurns = selectedCity.netCulture > 0
              ? Math.max(1, Math.ceil((selectedCity.cultureNeeded - selectedCity.cultureStored) / selectedCity.netCulture))
              : null;

            const recIds = new Set<string>();
            if (!selectedCity.buildings.includes('granary') && selectedCity.netFood < 4) recIds.add('building:granary');
            if (!selectedCity.buildings.includes('monument')) recIds.add('building:monument');
            if (!selectedCity.buildings.includes('library') && view.self.techs.includes('writing')) recIds.add('building:library');
            if (selectedCity.population >= 2 && view.cities.length < 3) recIds.add('unit:settler');
            if (view.units.filter((u) => u.owner === view.mySeatId && !u.civilian).length < 2) recIds.add('unit:warrior');
            if (!selectedCity.buildings.includes('market') && view.self.goldPerTurn < 5 && view.self.techs.includes('trade')) recIds.add('building:market');

            const profileDesc: Record<CityProfileId, string> = {
              growth: 'Максимум еды и быстрого роста населения',
              production: 'Максимум молотков для стройки и армии',
              science: 'Приоритет роста и науки',
              trade: 'Максимум золота и торговых клеток',
              defense: 'Упор на производство и защиту города',
              balance: 'Сбалансированный выбор клеток',
            };

            const showBuildings = cityTab === 'all' || cityTab === 'building';
            const showUnits = cityTab === 'all' || cityTab === 'unit';
            const showWonders = cityTab === 'all' || cityTab === 'wonder';
            const showProjects = cityTab === 'all' || cityTab === 'project';

            return (
              <>
                <div className="grid-2">
                  <div className="card-item">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                      <strong>Население: {selectedCity.population}</strong>
                      <span className="ctx-sub tabular">HP {selectedCity.hp}/{selectedCity.maxHp} · Сила {selectedCity.strength}</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                      <div className="ctx-sub tabular" style={{ fontSize: 11, display: 'flex', justifyContent: 'space-between' }}>
                        <span>Рост города ({selectedCity.netFood >= 0 ? `+${selectedCity.netFood}` : selectedCity.netFood} еды/х.)</span>
                        <span>{Math.floor(selectedCity.foodStored)}/{selectedCity.foodNeeded}{growthTurns ? ` · ${growthTurns} х.` : ' · стоп'}</span>
                      </div>
                      <div className="hp-bar">
                        <div style={{ width: `${Math.min(100, Math.round((selectedCity.foodStored / Math.max(1, selectedCity.foodNeeded)) * 100))}%`, background: '#58c47a' }} />
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                      <div className="ctx-sub tabular" style={{ fontSize: 11, display: 'flex', justifyContent: 'space-between' }}>
                        <span>Расширение границ (+{selectedCity.netCulture} кул./х.)</span>
                        <span>{Math.floor(selectedCity.cultureStored)}/{selectedCity.cultureNeeded}{borderTurns ? ` · ${borderTurns} х.` : ''}</span>
                      </div>
                      <div className="hp-bar">
                        <div style={{ width: `${Math.min(100, Math.round((selectedCity.cultureStored / Math.max(1, selectedCity.cultureNeeded)) * 100))}%`, background: '#b48ce2' }} />
                      </div>
                    </div>
                    <div className="ctx-sub tabular" style={{ fontSize: 12 }}>
                      ⚒ Пр. +{selectedCity.netProduction} · 💰 Зол. +{selectedCity.netGold} · 🧪 Нау. +{selectedCity.netScience}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2 }}>
                      <span className="ctx-sub" style={{ fontSize: 12, flexShrink: 0 }}>Фокус:</span>
                      <select
                        className="select"
                        style={{ flex: 1, minWidth: 0, maxWidth: '100%', fontSize: 12, padding: '3px 6px' }}
                        value={selectedCity.profile}
                        title={profileDesc[selectedCity.profile as CityProfileId]}
                        onChange={(e) =>
                          onSend({
                            type: 'PROFILE',
                            city: selectedCity.id,
                            profile: e.target.value as CityProfileId,
                          } as Omit<Command, 'id' | 'turn'>)
                        }
                      >
                        {CITY_PROFILES.map((p) => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="ctx-sub" style={{ fontSize: 11 }}>
                      {profileDesc[selectedCity.profile as CityProfileId]}
                    </div>
                    <div className="ctx-sub" style={{ fontSize: 11 }}>
                      💡 Закройте окно и кликните по своей клетке, чтобы закрепить жителя (зелёная точка — авто, золотая — закреплена).
                    </div>
                  </div>

                  <div className="card-item">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong>Очередь производства ({selectedCity.queue.length}/5)</strong>
                      <span className="ctx-sub tabular" style={{ fontSize: 11 }}>Казна: 💰 {Math.floor(view.self.gold)}</span>
                    </div>
                    {selectedCity.queue.length === 0 ? (
                      <div className="card-item" style={{ background: '#132427', borderStyle: 'dashed' }}>
                        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gold-bright)' }}>
                          {selectedCity.autoBuilding
                            ? `⚙ Авто-стройка: ${selectedCity.autoBuilding.name} (~${selectedCity.autoBuilding.turnsLeft} х.)`
                            : '⚙ Нет доступных построек — 2 пр. → 1 зол.'}
                        </div>
                        <div className="ctx-sub" style={{ fontSize: 11 }}>
                          Выберите любую карточку ниже, чтобы поставить её первой в очередь.
                        </div>
                      </div>
                    ) : (
                      selectedCity.queue.map((q, idx) => {
                        const pct = Math.min(100, Math.round((q.invested / Math.max(1, q.cost)) * 100));
                        const buyCost = q.cost * GOLD_BUY_MULTIPLIER;
                        const canRush = (q.kind === 'building' || q.kind === 'unit') && view.self.gold >= buyCost;
                        return (
                          <div key={`${q.kind}:${q.refId}:${idx}`} className="card-item" style={{ padding: '6px 8px', gap: 4 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                              <strong style={{ flex: 1 }}>
                                {idx + 1}. {q.name}
                              </strong>
                              <span className="ctx-sub tabular" style={{ fontSize: 11 }}>{q.turnsLeft} х.</span>
                              {(q.kind === 'building' || q.kind === 'unit') && (
                                <button
                                  className="btn btn-xs gold"
                                  disabled={!canRush}
                                  title={canRush ? 'Купить немедленно за золото' : `Нужно ${buyCost} золота`}
                                  onClick={() => {
                                    sfx.coin();
                                    onSend({ type: 'BUY_ORDER', city: selectedCity.id, order: { kind: q.kind, refId: q.refId } } as Omit<Command, 'id' | 'turn'>);
                                  }}
                                >
                                  💰 {buyCost}
                                </button>
                              )}
                              <button
                                className="btn btn-xs"
                                disabled={idx === 0}
                                onClick={() => onSend({ type: 'QUEUE', city: selectedCity.id, action: 'move_up', index: idx } as Omit<Command, 'id' | 'turn'>)}
                              >↑</button>
                              <button
                                className="btn btn-xs"
                                disabled={idx === selectedCity.queue.length - 1}
                                onClick={() => onSend({ type: 'QUEUE', city: selectedCity.id, action: 'move_down', index: idx } as Omit<Command, 'id' | 'turn'>)}
                              >↓</button>
                              <button
                                className="btn btn-xs danger"
                                onClick={() => onSend({ type: 'QUEUE', city: selectedCity.id, action: 'remove', index: idx } as Omit<Command, 'id' | 'turn'>)}
                              >✕</button>
                            </div>
                            <div className="hp-bar" style={{ height: 5 }}>
                              <div style={{ width: `${pct}%`, background: '#e5b142' }} />
                            </div>
                            <div className="ctx-sub tabular" style={{ fontSize: 10 }}>
                              Прогресс: {Math.floor(q.invested)}/{q.cost} пр. ({pct}%)
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {([
                      ['all', 'Все'],
                      ['building', 'Постройки'],
                      ['unit', 'Отряды'],
                      ['wonder', 'Чудеса'],
                      ['project', 'Проекты'],
                    ] as const).map(([id, label]) => (
                      <button
                        key={id}
                        className={`btn btn-xs ${cityTab === id ? 'gold' : ''}`}
                        onClick={() => setCityTab(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <label className="ctx-sub" style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 12 }}>
                    <input type="checkbox" checked={onlyAvailable} onChange={(e) => setOnlyAvailable(e.target.checked)} />
                    Только доступные
                  </label>
                </div>

                <div className="grid-3">
                  {showBuildings && BUILDINGS.filter((b) => {
                    if (selectedCity.buildings.includes(b.id)) return false;
                    if (!onlyAvailable) return true;
                    return (!b.tech || view.self.techs.includes(b.tech)) && (!b.requiresBuilding || selectedCity.buildings.includes(b.requiresBuilding));
                  }).map((b) => {
                    const buyCost = b.cost * GOLD_BUY_MULTIPLIER;
                    const techMissing = b.tech && !view.self.techs.includes(b.tech);
                    const reqMissing = b.requiresBuilding && !selectedCity.buildings.includes(b.requiresBuilding);
                    const canQueue = selectedCity.queue.length < 5 && !techMissing && !reqMissing;
                    const canBuy = view.self.gold >= buyCost && !techMissing && !reqMissing;
                    const isRec = recIds.has(`building:${b.id}`);
                    const disabledReason = techMissing
                      ? `Нужна технология`
                      : reqMissing
                        ? `Нужна постройка`
                        : view.self.gold < buyCost
                          ? `Для покупки: ещё ${Math.ceil(buyCost - view.self.gold)} зол.`
                          : '';
                    return (
                      <div key={b.id} className={`card-item ${isRec ? 'recommended' : ''}`}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                          <strong style={{ fontSize: 13 }}>{getBuildingDisplayName(b.id, nation)}</strong>
                          <span className="ctx-sub tabular" style={{ fontSize: 11, color: 'var(--gold-bright)' }}>{turnsFor(b.cost)} х.</span>
                        </div>
                        <div className="ctx-sub" style={{ fontSize: 11 }}>{b.effectLabel}</div>
                        <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                          {isRec && <span className="status-badge gold">★ Совет</span>}
                          <span className="ctx-sub tabular" style={{ fontSize: 10 }}>{b.cost} пр.</span>
                        </div>
                        <div style={{ display: 'flex', gap: 4, marginTop: 'auto' }}>
                          <button
                            className="btn btn-xs primary"
                            disabled={!canQueue}
                            onClick={() => {
                              sfx.click();
                              onSend({ type: 'QUEUE', city: selectedCity.id, action: 'add', order: { kind: 'building', refId: b.id } } as Omit<Command, 'id' | 'turn'>);
                            }}
                          >
                            В очередь
                          </button>
                          <button
                            className="btn btn-xs gold"
                            disabled={!canBuy}
                            title={disabledReason || 'Купить мгновенно'}
                            onClick={() => {
                              sfx.coin();
                              onSend({ type: 'BUY_ORDER', city: selectedCity.id, order: { kind: 'building', refId: b.id } } as Omit<Command, 'id' | 'turn'>);
                            }}
                          >
                            💰 {buyCost}
                          </button>
                        </div>
                        {disabledReason && (techMissing || reqMissing) && (
                          <div className="ctx-sub" style={{ fontSize: 10, color: '#f08a84' }}>{disabledReason}</div>
                        )}
                      </div>
                    );
                  })}

                  {showUnits && Object.values(UNIT_TYPES).filter((u) => {
                    if (!onlyAvailable) return true;
                    if (u.tech && !view.self.techs.includes(u.tech)) return false;
                    if (u.resource && (view.self.supply[u.resource]?.available ?? 0) < 1) return false;
                    return true;
                  }).map((u) => {
                    const buyCost = u.cost * GOLD_BUY_MULTIPLIER;
                    const techMissing = u.tech && !view.self.techs.includes(u.tech);
                    const resMissing = u.resource && (view.self.supply[u.resource]?.available ?? 0) < 1;
                    const popMissing = u.id === 'settler' && selectedCity.population < 2;
                    const canQueue = selectedCity.queue.length < 5 && !techMissing && !resMissing;
                    const canBuy = view.self.gold >= buyCost && !techMissing && !resMissing && !popMissing;
                    const isRec = recIds.has(`unit:${u.id}`) && !popMissing;
                    const lockText = techMissing
                      ? 'Нужна технология'
                      : resMissing
                        ? `Нет ресурса: ${RESOURCES[u.resource!]?.name}`
                        : popMissing
                          ? 'Для найма нужно нас. ≥ 2'
                          : '';
                    return (
                      <div key={u.id} className={`card-item ${isRec ? 'recommended' : ''}`}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                          <strong style={{ fontSize: 13 }}>{u.symbol} {getUnitDisplayName(u.id, nation)}</strong>
                          <span className="ctx-sub tabular" style={{ fontSize: 11, color: 'var(--gold-bright)' }}>{turnsFor(u.cost)} х.</span>
                        </div>
                        <div className="ctx-sub" style={{ fontSize: 11 }}>
                          {u.civilian ? 'Основать новый город (−1 житель)' : `Сила ${u.ranged > 0 ? `${u.melee}/${u.ranged}` : u.melee} · Ход ${u.moves}`}
                          {u.resource ? ` · ${RESOURCES[u.resource]?.name}` : ''}
                        </div>
                        <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                          {isRec && <span className="status-badge gold">★ Совет</span>}
                          <span className="ctx-sub tabular" style={{ fontSize: 10 }}>{u.cost} пр.</span>
                        </div>
                        <div style={{ display: 'flex', gap: 4, marginTop: 'auto' }}>
                          <button
                            className="btn btn-xs primary"
                            disabled={!canQueue}
                            onClick={() => {
                              sfx.click();
                              onSend({ type: 'QUEUE', city: selectedCity.id, action: 'add', order: { kind: 'unit', refId: u.id } } as Omit<Command, 'id' | 'turn'>);
                            }}
                          >
                            В очередь
                          </button>
                          <button
                            className="btn btn-xs gold"
                            disabled={!canBuy}
                            title={lockText || 'Нанять мгновенно'}
                            onClick={() => {
                              sfx.coin();
                              onSend({ type: 'BUY_ORDER', city: selectedCity.id, order: { kind: 'unit', refId: u.id } } as Omit<Command, 'id' | 'turn'>);
                            }}
                          >
                            💰 {buyCost}
                          </button>
                        </div>
                        {lockText && <div className="ctx-sub" style={{ fontSize: 10, color: '#f08a84' }}>{lockText}</div>}
                      </div>
                    );
                  })}

                  {showWonders && WONDERS.filter((w) => !view.wondersTaken[w.id] && (!onlyAvailable || view.self.era >= w.era)).map((w) => (
                    <button
                      key={w.id}
                      className="card-item"
                      style={{ cursor: 'pointer', textAlign: 'left', borderColor: 'var(--gold-bright)' }}
                      disabled={selectedCity.queue.length >= 5 || view.self.era < w.era}
                      onClick={() => {
                        sfx.click();
                        onSend({ type: 'QUEUE', city: selectedCity.id, action: 'add', order: { kind: 'wonder', refId: w.id } } as Omit<Command, 'id' | 'turn'>);
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
                        <strong style={{ fontSize: 13, color: 'var(--gold-bright)' }}>★ {w.name}</strong>
                        <span className="ctx-sub tabular" style={{ fontSize: 11 }}>{turnsFor(w.cost)} х.</span>
                      </div>
                      <div className="ctx-sub" style={{ fontSize: 11 }}>{w.effectLabel}</div>
                      <div className="ctx-sub tabular" style={{ fontSize: 10 }}>Чудо света · {w.cost} пр.</div>
                    </button>
                  ))}

                  {showProjects && PROJECTS.filter((p) => !onlyAvailable || p.techs.every((t) => view.self.techs.includes(t))).map((p) => (
                    <button
                      key={p.id}
                      className="card-item"
                      style={{ cursor: 'pointer', textAlign: 'left', borderColor: '#78c8e8' }}
                      disabled={selectedCity.queue.length >= 5 || !p.techs.every((t) => view.self.techs.includes(t))}
                      onClick={() => {
                        sfx.click();
                        onSend({ type: 'QUEUE', city: selectedCity.id, action: 'add', order: { kind: 'project', refId: p.id } } as Omit<Command, 'id' | 'turn'>);
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
                        <strong style={{ fontSize: 13, color: '#78c8e8' }}>◈ {p.name}</strong>
                        <span className="ctx-sub tabular" style={{ fontSize: 11 }}>{turnsFor(p.cost)} х.</span>
                      </div>
                      <div className="ctx-sub" style={{ fontSize: 11 }}>{p.effectLabel}</div>
                      <div className="ctx-sub tabular" style={{ fontSize: 10 }}>Проект · {p.cost} пр.</div>
                    </button>
                  ))}
                </div>
              </>
            );
          })()}

          {modal === 'empire' && (
            <>
              <div className="card-item">
                <div style={{ fontWeight: 700 }}>
                  {NATION_BY_ID[nation]?.emblem} {NATION_BY_ID[nation]?.name}: {NATION_BY_ID[nation]?.traitName}
                </div>
                <div className="ctx-sub">{NATION_BY_ID[nation]?.traitDescription}</div>
                <div className="ctx-sub tabular" style={{ marginTop: 4 }}>
                  Счастье: <strong>{view.self.happiness}</strong> (база {view.self.happinessBreakdown.base} + роскошь {view.self.happinessBreakdown.luxuries} + здания {view.self.happinessBreakdown.buildings} + черты {view.self.happinessBreakdown.traits} − нас. {view.self.happinessBreakdown.populationPenalty} − захват {view.self.happinessBreakdown.occupationPenalty})
                </div>
                <div className="ctx-sub tabular">
                  Снабжение:{' '}
                  {(['iron', 'horses', 'oil'] as ResourceId[]).map((r) => {
                    const s = view.self.supply[r];
                    return (
                      <span key={r} style={{ marginRight: 10 }}>
                        {RESOURCES[r].name}: <strong>{s?.available ?? 0}</strong>/{s?.total ?? 0}
                      </span>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span className="ctx-sub">Массовый профиль:</span>
                {CITY_PROFILES.map((p) => (
                  <button
                    key={p.id}
                    className="btn btn-xs"
                    onClick={() => onSend({ type: 'PROFILE', allCities: true, profile: p.id } as Omit<Command, 'id' | 'turn'>)}
                  >
                    {p.name}
                  </button>
                ))}
              </div>

              <table className="data-table">
                <thead>
                  <tr>
                    <th>Город</th><th>Нас.</th><th>Еда</th><th>Пр.</th><th>Зол.</th><th>Нау.</th><th>Кул.</th><th>Профиль</th><th>Очередь</th>
                  </tr>
                </thead>
                <tbody>
                  {view.cities.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <button
                          className="btn btn-xs"
                          onClick={() => {
                            onSelectCity(c.id);
                            onJumpTo([c.q, c.r]);
                            onClose();
                          }}
                        >
                          {c.originalCapitalOf ? '★ ' : ''}{c.name}
                        </button>
                      </td>
                      <td className="tabular">{c.population}</td>
                      <td className="tabular">{c.netFood >= 0 ? '+' : ''}{c.netFood}</td>
                      <td className="tabular">+{c.netProduction}</td>
                      <td className="tabular">+{c.netGold}</td>
                      <td className="tabular">+{c.netScience}</td>
                      <td className="tabular">+{c.netCulture}</td>
                      <td>{CITY_PROFILES.find((p) => p.id === c.profile)?.name ?? c.profile}</td>
                      <td>{c.queue[0]?.name ?? c.autoBuilding?.name ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {modal === 'army' && (
            <table className="data-table">
              <thead>
                <tr><th>Отряд</th><th>HP</th><th>Сила</th><th>Ход</th><th>XP</th><th>Статус</th><th>Действие</th></tr>
              </thead>
              <tbody>
                {view.units.filter((u) => u.owner === view.mySeatId).map((u) => {
                  const status = u.promotionsReady > 0
                    ? `▲ Повышение (${u.promotionsReady})`
                    : u.fortified
                      ? `⛨ +${u.fortifiedTurns >= 2 ? 40 : 20}%`
                      : u.autoExplore
                        ? '🧭 Авторазв.'
                        : u.moves > 0 && !u.skipped
                          ? 'Свободен'
                          : 'Готов';
                  return (
                    <tr key={u.id}>
                      <td>{u.displayName}</td>
                      <td className="tabular">{u.hp}/100</td>
                      <td className="tabular">{u.ranged > 0 ? `${u.melee}/${u.ranged}` : u.melee}</td>
                      <td className="tabular">{u.moves}/{u.maxMoves}</td>
                      <td className="tabular">{u.civilian ? '—' : u.nextPromoXp > 0 ? `${u.xp}/${u.nextPromoXp}` : `${u.xp}`}</td>
                      <td style={{ color: u.promotionsReady > 0 ? 'var(--gold-bright)' : undefined }}>{status}</td>
                      <td>
                        <button
                          className={`btn btn-xs ${u.promotionsReady > 0 ? 'gold' : ''}`}
                          onClick={() => {
                            onSelectUnit(u.id);
                            onJumpTo([u.q, u.r]);
                            onClose();
                          }}
                        >
                          {u.promotionsReady > 0 ? 'Повысить' : 'Перейти'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {modal === 'diplomacy' && (
            <>
              <div className="grid-2">
                {view.seats.filter((s) => s.id !== view.mySeatId).map((s) => {
                  const n = NATION_BY_ID[s.nation as NationId];
                  return (
                    <div key={s.id} className="card-item">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong>
                          <span style={{ color: n?.color }}>●</span> {n?.name ?? s.nation} ({s.displayName})
                        </strong>
                        <span className="ctx-sub">
                          {!s.alive ? 'Выбыл' : !s.met ? 'Не встречен' : s.relation === 'war' ? '⚔ Война' : 'Мир'}
                        </span>
                      </div>
                      <div className="ctx-sub tabular">
                        Городов: {s.cityCount} · Очки: {s.score} · {s.controller === 'bot' ? 'Бот' : s.connected ? 'В сети' : 'Не в сети'}
                      </div>
                      {s.alive && s.met && (
                        <div className="ctx-actions">
                          {s.relation === 'peace' ? (
                            <>
                              <button
                                className="btn btn-xs"
                                onClick={() =>
                                  onSend({ type: 'DEAL', action: 'propose', targetSeat: s.id, kind: 'open_borders' } as Omit<Command, 'id' | 'turn'>)
                                }
                              >
                                Границы (5 х.)
                              </button>
                              <button
                                className="btn btn-xs"
                                onClick={() =>
                                  onSend({ type: 'DEAL', action: 'propose', targetSeat: s.id, kind: 'non_aggression' } as Omit<Command, 'id' | 'turn'>)
                                }
                              >
                                Пакт (5 х.)
                              </button>
                              {warConfirmSeat === s.id ? (
                                <>
                                  <button
                                    className="btn btn-xs danger"
                                    onClick={() => {
                                      sfx.attack();
                                      onSend({ type: 'WAR', targetSeat: s.id } as Omit<Command, 'id' | 'turn'>);
                                      setWarConfirmSeat(null);
                                    }}
                                  >
                                    Подтвердить войну
                                  </button>
                                  <button className="btn btn-xs" onClick={() => setWarConfirmSeat(null)}>Отмена</button>
                                </>
                              ) : (
                                <button className="btn btn-xs danger" onClick={() => setWarConfirmSeat(s.id)}>
                                  Объявить войну
                                </button>
                              )}
                            </>
                          ) : (
                            <button
                              className="btn btn-xs primary"
                              onClick={() => onSend({ type: 'PEACE', targetSeat: s.id } as Omit<Command, 'id' | 'turn'>)}
                            >
                              Предложить мир
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {view.deals.filter((d) => d.state === 'pending' || d.state === 'active').length > 0 && (
                <div className="card-item">
                  <strong>Сделки</strong>
                  {view.deals.filter((d) => d.state === 'pending' || d.state === 'active').map((d) => {
                    const otherId = d.fromSeat === view.mySeatId ? d.toSeat : d.fromSeat;
                    const other = seatMap.get(otherId);
                    const incoming = d.toSeat === view.mySeatId && d.state === 'pending';
                    return (
                      <div key={d.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
                        <span>
                          {d.kind} с {other?.displayName ?? otherId} ({d.state === 'active' ? `активна до х.${d.expiresAfterTurn}` : 'ожидает'})
                        </span>
                        {incoming && (
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button
                              className="btn btn-xs primary"
                              onClick={() => onSend({ type: 'DEAL', action: 'accept', dealId: d.id } as Omit<Command, 'id' | 'turn'>)}
                            >
                              Принять
                            </button>
                            <button
                              className="btn btn-xs danger"
                              onClick={() => onSend({ type: 'DEAL', action: 'reject', dealId: d.id } as Omit<Command, 'id' | 'turn'>)}
                            >
                              Отклонить
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {modal === 'victory' && (
            <>
              <div className="grid-3">
                <div className="card-item">
                  <strong>Наука</strong>
                  <div className="ctx-sub">Космодром: {view.self.spaceportCityId ? '✓' : '—'}</div>
                  <div className="ctx-sub">Модули: {view.self.modulesDone.length}/3</div>
                </div>
                <div className="card-item">
                  <strong>Культура</strong>
                  <div className="ctx-sub">Ветки: {view.seats.find((s) => s.id === view.mySeatId)?.branchesDone ?? 0}/2</div>
                  <div className="ctx-sub">Выставка: {view.self.worldFairCityId ? '✓' : '—'}</div>
                </div>
                <div className="card-item">
                  <strong>Завоевание</strong>
                  <div className="ctx-sub">
                    Столицы: {view.seats.find((s) => s.id === view.mySeatId)?.capitalsHeld ?? 0}/
                    {Math.floor(view.seats.length / 2) + 1}
                  </div>
                </div>
              </div>

              <div className="grid-2">
                <div className="card-item">
                  <strong>Чудеса света</strong>
                  {WONDERS.map((w) => {
                    const taken = view.wondersTaken[w.id];
                    return (
                      <div key={w.id} className="ctx-sub">
                        ★ {w.name}: {taken ? `${taken.cityName}` : 'свободно'}
                      </div>
                    );
                  })}
                </div>
                <div className="card-item">
                  <strong>Великие люди</strong>
                  {Object.values(GREAT_PEOPLE).map((gp) => {
                    const taken = view.greatPeopleTaken[gp.id];
                    return (
                      <div key={gp.id} className="ctx-sub">
                        {gp.name} ({gp.condition}): {taken ? NATION_BY_ID[taken.nation as NationId]?.name : 'свободен'}
                      </div>
                    );
                  })}
                </div>
              </div>

              <table className="data-table">
                <thead><tr><th>Держава</th><th>Городов</th><th>Столиц</th><th>Техн.</th><th>Очки</th></tr></thead>
                <tbody>
                  {view.seats.slice().sort((a, b) => b.score - a.score).map((s) => (
                    <tr key={s.id}>
                      <td>{NATION_BY_ID[s.nation as NationId]?.name ?? s.nation}</td>
                      <td className="tabular">{s.cityCount}</td>
                      <td className="tabular">{s.capitalsHeld}</td>
                      <td className="tabular">{s.techCount}</td>
                      <td className="tabular">{s.score}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {modal === 'chat' && (
            <>
              <div className="chat-log">
                {view.feed.slice(-18).map((ev) => (
                  <div key={ev.id} className="ctx-sub" style={{ fontSize: 12 }}>
                    <span style={{ color: 'var(--gold-bright)' }}>[х.{ev.turn}]</span> {ev.text}
                  </div>
                ))}
                {view.chat.map((m) => (
                  <div key={m.id} style={{ fontSize: 13 }}>
                    <strong>{seatMap.get(m.fromSeat)?.displayName ?? m.fromSeat}</strong>
                    {m.channel === 'private' ? ' (лично)' : ''}: {m.text}
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <select className="select" value={chatChannel} onChange={(e) => setChatChannel(e.target.value as 'global' | 'private')}>
                  <option value="global">Общий</option>
                  <option value="private">Лично</option>
                </select>
                {chatChannel === 'private' && (
                  <select className="select" value={chatTarget} onChange={(e) => setChatTarget(e.target.value)}>
                    <option value="">Кому...</option>
                    {view.seats.filter((s) => s.id !== view.mySeatId).map((s) => (
                      <option key={s.id} value={s.id}>{s.displayName}</option>
                    ))}
                  </select>
                )}
              </div>
              <form
                style={{ display: 'flex', gap: 6 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  const text = chatText.trim();
                  if (!text) return;
                  onSend({
                    type: 'CHAT',
                    channel: chatChannel,
                    ...(chatChannel === 'private' && chatTarget ? { targetSeat: chatTarget } : {}),
                    text,
                  } as Omit<Command, 'id' | 'turn'>);
                  setChatText('');
                }}
              >
                <input
                  className="input"
                  style={{ flex: 1 }}
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  placeholder="Сообщение..."
                />
                <button className="btn primary" type="submit">Отправить</button>
              </form>
            </>
          )}

          {modal === 'settings' && (
            <>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={soundEnabled} onChange={(e) => onToggleSound(e.target.checked)} />
                Звуковые эффекты (Web Audio)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span>Масштаб HUD: {Math.round(hudScale * 100)}%</span>
                <input
                  type="range"
                  min={0.9}
                  max={1.25}
                  step={0.05}
                  value={hudScale}
                  onChange={(e) => onHudScale(Number(e.target.value))}
                />
              </label>
              <div className="ctx-actions">
                <button
                  className="btn"
                  disabled={view.extendsUsed >= 2}
                  onClick={() => onSend({ type: 'EXTEND' } as Omit<Command, 'id' | 'turn'>)}
                >
                  +30 сек к ходу ({2 - view.extendsUsed}/2)
                </button>
                <button
                  className="btn"
                  onClick={() => onSend({ type: 'PAUSE', paused: !view.paused } as Omit<Command, 'id' | 'turn'>)}
                >
                  {view.paused ? 'Возобновить матч' : 'Пауза'}
                </button>
              </div>
              {view.hostSeatId === view.mySeatId && (
                <div className="card-item">
                  <strong>Таймер (со следующего хода)</strong>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <label className="ctx-sub">1–{Math.ceil(view.maxTurns / 2)}: <input className="input" style={{ width: 64 }} type="number" min={15} max={300} value={firstHalf} onChange={(e) => setFirstHalf(Number(e.target.value))} /></label>
                    <label className="ctx-sub">{Math.ceil(view.maxTurns / 2) + 1}–{view.maxTurns}: <input className="input" style={{ width: 64 }} type="number" min={15} max={300} value={secondHalf} onChange={(e) => setSecondHalf(Number(e.target.value))} /></label>
                    <button
                      className="btn btn-xs gold"
                      onClick={() => onSend({ type: 'TIMER', firstHalfSec: firstHalf, secondHalfSec: secondHalf } as Omit<Command, 'id' | 'turn'>)}
                    >
                      Сохранить
                    </button>
                  </div>
                </div>
              )}
              <div className="ctx-actions">
                <button className="btn danger" onClick={onLeaveRoom}>Выйти в меню</button>
              </div>
            </>
          )}

          {modal === 'help' && (
            <>
              <div className="card-item">
                <strong>Механики «Века» (120 ходов · в стиле Civilization V)</strong>
                <div className="ctx-sub">• <strong>Древние руины</strong>: дают золото, культуру, науку, нового жителя или опыт.</div>
                <div className="ctx-sub">• <strong>Золотой век</strong>: избыточное счастье копится и даёт 10 ходов (+20% пр./кул., +1 зол. с золотых клеток; Персии 14 х.).</div>
                <div className="ctx-sub">• <strong>Фланги и укрепление</strong>: +10% атаки за каждого союзника рядом с врагом; укрепление даёт +20% (на 2-й ход +40%) защиты и ускоренное лечение.</div>
                <div className="ctx-sub">• <strong>Опыт и повышения</strong>: на 10/25/45/70 XP доступны «Штурм» (+15% атаки), «Окопы» (+15% защиты) или «Полевое лечение» (+50 HP).</div>
                <div className="ctx-sub">• <strong>Зона контроля (ZoC)</strong>: переход между клетками рядом с врагом тратит остаток движения.</div>
                <div className="ctx-sub">• <strong>Покупка за золото</strong>: здания и отряды в городе можно мгновенно купить за 3× их цены в производстве.</div>
                <div className="ctx-sub">• <strong>Обстрел с города</strong>: выберите город и нажмите «🎯 Выстрел» (или ПКМ по врагу в радиусе 2).</div>
                <div className="ctx-sub">• <strong>Жители и клетки</strong>: при выбранном городе кликните по своей клетке, чтобы закрепить или открепить жителя.</div>
              </div>
              <div className="card-item">
                <strong>Управление и горячие клавиши</strong>
                <div className="ctx-sub">• <strong>ЛКМ</strong> — выбрать / перетащить карту / выстрел города · <strong>Колесо</strong> — масштаб к курсору</div>
                <div className="ctx-sub">• <strong>ПКМ</strong> — атаковать, выстрелить городом или пройти по маршруту с расчётом ходов</div>
                <div className="ctx-sub">• <strong>Tab</strong> — следующий свободный отряд · <strong>Space</strong> — центрировать выбор</div>
                <div className="ctx-sub">• <strong>F / H</strong> — укрепить / лечить · <strong>E</strong> — авторазведка · <strong>B</strong> — основать город · <strong>S</strong> — пропустить · <strong>U</strong> — улучшить</div>
                <div className="ctx-sub">• <strong>Enter</strong> — готовность (вне полей ввода) · <strong>Esc</strong> — отменить прицел / закрыть окно / снять выбор</div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
