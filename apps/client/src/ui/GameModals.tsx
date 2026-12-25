import { useState } from 'react';
import {
  BUILDINGS,
  CITY_PROFILES,
  COURSES,
  DEAL_KIND_LABELS,
  ERAS,
  GOLD_BUY_MULTIPLIER,
  GREAT_PEOPLE,
  NATION_BY_ID,
  NATURAL_WONDERS,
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
import { Icon, NationCrest, UnitGlyph, type IconName } from './Icons';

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
  const nationDef = NATION_BY_ID[nation];
  const seatMap = new Map(view.seats.map((s) => [s.id, s]));

  const titleMeta: Record<Exclude<ModalId, null>, { label: string; icon: IconName }> = {
    tech: { label: 'Наука и эпохи', icon: 'science' },
    policy: { label: 'Культура, курс и черты', icon: 'culture' },
    city: { label: selectedCity ? selectedCity.name : 'Город', icon: 'city' },
    empire: { label: nationDef?.name ?? nation, icon: 'crown' },
    army: { label: 'Войска', icon: 'army' },
    diplomacy: { label: 'Дипломатия и сделки', icon: 'diplomacy' },
    victory: { label: 'Победы, чудеса и великие люди', icon: 'trophy' },
    chat: { label: 'Чат и летопись событий', icon: 'chat' },
    settings: { label: 'Настройки и управление матчем', icon: 'settings' },
    help: { label: 'Цивилопедия и управление', icon: 'help' },
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className={`modal-box ${modal === 'settings' || modal === 'chat' ? 'narrow' : modal === 'city' ? 'city-workshop' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2>
              <Icon name={titleMeta[modal].icon} size={20} style={{ color: 'var(--gold-bright)' }} />
              <span>{titleMeta[modal].label}</span>
            </h2>
            {modal === 'city' && selectedCity && view.cities.length > 1 && (() => {
              const curIdx = view.cities.findIndex((c) => c.id === selectedCity.id);
              const prevCity = view.cities[(curIdx - 1 + view.cities.length) % view.cities.length]!;
              const nextCity = view.cities[(curIdx + 1) % view.cities.length]!;
              return (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <button
                    className="city-cycle-btn"
                    title={`Предыдущий город: ${prevCity.name}`}
                    onClick={() => {
                      sfx.click();
                      onSelectCity(prevCity.id);
                      onJumpTo([prevCity.q, prevCity.r]);
                    }}
                  >
                    <Icon name="chevronLeft" size={14} />
                  </button>
                  <span className="ctx-sub tabular" style={{ fontSize: 11.5 }}>{curIdx + 1}/{view.cities.length}</span>
                  <button
                    className="city-cycle-btn"
                    title={`Следующий город: ${nextCity.name}`}
                    onClick={() => {
                      sfx.click();
                      onSelectCity(nextCity.id);
                      onJumpTo([nextCity.q, nextCity.r]);
                    }}
                  >
                    <Icon name="chevronRight" size={14} />
                  </button>
                </div>
              );
            })()}
          </div>
          <button className="btn btn-xs" onClick={onClose} aria-label="Закрыть">
            <Icon name="close" size={14} />
          </button>
        </div>

        <div className="modal-body">
          {modal === 'tech' && (
            <>
              <div className="ctx-stat-row" style={{ paddingBottom: 8, borderBottom: '1px solid var(--brass-line)' }}>
                <span>Эпоха: <strong style={{ color: 'var(--text-main)' }}>{ERAS[view.self.era]?.name}</strong></span>
                <span className="ctx-stat-chip" style={{ color: 'var(--science-bright)' }}>
                  <Icon name="science" size={14} />
                  <strong className="tabular">+{view.self.sciencePerTurn}/ход</strong>
                </span>
                <span className="ctx-sub">Для перехода в следующую эпоху достаточно 2 из 3 технологий текущей.</span>
              </div>

              {ERAS.map((era) => {
                const eraTechs = TECHS.filter((t) => t.era === era.id);
                const unlocked = era.id <= view.self.era;
                return (
                  <div key={era.id} className="ruled-section">
                    <div className="section-heading">
                      <span style={{ color: unlocked ? 'var(--gold-bright)' : 'var(--text-faint)' }}>{era.name}</span>
                      <span className="ctx-sub tabular" style={{ fontFamily: 'var(--font-sans)', fontSize: 12, fontWeight: 500 }}>
                        Цена: {era.techCost}
                      </span>
                    </div>
                    <div className="grid-3">
                      {eraTechs.map((t) => {
                        const done = view.self.techs.includes(t.id);
                        const active = view.self.currentTech === t.id;
                        const prog = (view.self.techProgress[t.id] ?? 0) + (active ? view.self.scienceStored : 0);
                        const pct = Math.min(100, Math.round((prog / Math.max(1, t.cost)) * 100));
                        return (
                          <button
                            key={t.id}
                            className={`tile-option ${done ? 'done' : active ? 'active' : ''}`}
                            style={{ cursor: unlocked && !done ? 'pointer' : 'default', opacity: unlocked || done ? 1 : 0.48 }}
                            disabled={!unlocked || done}
                            onClick={() => {
                              sfx.click();
                              onSend({ type: 'RESEARCH', tech: t.id } as Omit<Command, 'id' | 'turn'>);
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 6 }}>
                              <strong style={{ fontSize: 13, color: done ? 'var(--ok-bright)' : active ? 'var(--gold-bright)' : 'var(--text-main)' }}>
                                {t.name}
                              </strong>
                              {done && <Icon name="check" size={14} style={{ color: 'var(--ok-bright)' }} />}
                              {active && !done && <span className="status-badge info">В работе</span>}
                            </div>
                            <div className="ctx-sub" style={{ fontSize: 11.5 }}>{t.unlocksLabel}</div>
                            {!done && (active || prog > 0) && (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 2 }}>
                                <div className="hp-bar" style={{ height: 4 }}>
                                  <div style={{ width: `${pct}%`, background: 'var(--science)' }} />
                                </div>
                                <div className="ctx-sub tabular" style={{ fontSize: 10.5 }}>
                                  {Math.floor(prog)}/{t.cost} ({pct}%)
                                </div>
                              </div>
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
              <div className="ruled-section">
                <div className="section-heading">
                  <span>Стартовый курс</span>
                  <span className="ctx-sub" style={{ fontFamily: 'var(--font-sans)', fontSize: 12, fontWeight: 400 }}>
                    один бесплатный выбор
                  </span>
                </div>
                <div className="grid-2">
                  {(['tradition', 'expansion'] as const).map((cid) => {
                    const c = COURSES[cid];
                    const chosen = view.self.course === cid;
                    return (
                      <button
                        key={cid}
                        className={`tile-option ${chosen ? 'done' : ''}`}
                        style={{ cursor: !view.self.course ? 'pointer' : 'default' }}
                        disabled={Boolean(view.self.course) && !chosen}
                        onClick={() => {
                          sfx.tech();
                          onSend({ type: 'COURSE', course: cid } as Omit<Command, 'id' | 'turn'>);
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                          <strong style={{ fontSize: 14 }}>{c.name}</strong>
                          {chosen && <span className="status-badge ready">Избрано</span>}
                        </div>
                        <div className="ctx-sub" style={{ fontSize: 12 }}>{c.description}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="ctx-stat-row">
                <span className="ctx-stat-chip" style={{ color: 'var(--culture-bright)' }}>
                  <Icon name="culture" size={14} />
                  <strong className="tabular">{Math.floor(view.self.cultureStored)}</strong>
                  <span>(+{view.self.culturePerTurn}/ход)</span>
                </span>
                <span>Следующая черта: <strong className="tabular">{view.self.nextPolicyCost}</strong> культуры</span>
              </div>

              <div className="grid-2">
                {POLICY_BRANCHES.map((branch) => {
                  const tier = view.self.policies[branch.id] ?? 0;
                  const canBuy = tier < 3 && view.self.cultureStored >= view.self.nextPolicyCost;
                  return (
                    <div key={branch.id} className="ruled-section" style={{ borderBottom: '1px solid var(--brass-line)', paddingBottom: 10 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <strong className="serif" style={{ fontSize: 18, color: tier >= 3 ? 'var(--gold-bright)' : 'var(--text-main)' }}>
                          {branch.name} <span className="tabular" style={{ fontFamily: 'var(--font-sans)', fontSize: 12, color: 'var(--text-muted)' }}>({tier}/3)</span>
                        </strong>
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
                      <div className="ruled-list">
                        {branch.tiers.map((desc, idx) => (
                          <div
                            key={idx}
                            style={{
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: 6,
                              padding: '4px 0',
                              fontSize: 12,
                              color: idx < tier ? 'var(--ok-bright)' : 'var(--text-muted)',
                            }}
                          >
                            {idx < tier
                              ? <Icon name="check" size={13} style={{ marginTop: 2, color: 'var(--ok-bright)' }} />
                              : <span style={{ width: 13, textAlign: 'center', color: 'var(--text-faint)' }}>—</span>}
                            <span><strong>{['I', 'II', 'III'][idx]}.</strong> {desc}</span>
                          </div>
                        ))}
                      </div>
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
              production: 'Максимум производства для стройки и армии',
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
              <div className="city-workshop-layout">
                {/* LEFT SIDEBAR: Stats, Yield Grid, Focus & Build Queue */}
                <div className="city-sidebar">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <strong className="serif" style={{ fontSize: 20 }}>
                      Население: {selectedCity.population}
                    </strong>
                    <span className="ctx-sub tabular">
                      HP {selectedCity.hp}/{selectedCity.maxHp} · Сила {selectedCity.strength}
                    </span>
                  </div>

                  <div className="city-yield-grid tabular">
                    <div className="city-yield-cell" style={{ color: '#7ad97e' }}>
                      <strong>{selectedCity.netFood >= 0 ? `+${selectedCity.netFood}` : selectedCity.netFood}</strong>
                      <span>Еда</span>
                    </div>
                    <div className="city-yield-cell" style={{ color: '#e5a454' }}>
                      <strong>+{selectedCity.netProduction}</strong>
                      <span>Пр.</span>
                    </div>
                    <div className="city-yield-cell" style={{ color: '#f2d374' }}>
                      <strong>+{selectedCity.netGold}</strong>
                      <span>Зол.</span>
                    </div>
                    <div className="city-yield-cell" style={{ color: 'var(--science-bright)' }}>
                      <strong>+{selectedCity.netScience}</strong>
                      <span>Нау.</span>
                    </div>
                    <div className="city-yield-cell" style={{ color: 'var(--culture-bright)' }}>
                      <strong>+{selectedCity.netCulture}</strong>
                      <span>Кул.</span>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <div className="ctx-sub tabular" style={{ fontSize: 11.5, display: 'flex', justifyContent: 'space-between' }}>
                      <span>Рост населения</span>
                      <span>{Math.floor(selectedCity.foodStored)}/{selectedCity.foodNeeded}{growthTurns ? ` · ${growthTurns} х.` : ' · стоп'}</span>
                    </div>
                    <div className="hp-bar" style={{ height: 6 }}>
                      <div style={{ width: `${Math.min(100, Math.round((selectedCity.foodStored / Math.max(1, selectedCity.foodNeeded)) * 100))}%`, background: 'var(--ok)' }} />
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <div className="ctx-sub tabular" style={{ fontSize: 11.5, display: 'flex', justifyContent: 'space-between' }}>
                      <span>Границы города</span>
                      <span>{Math.floor(selectedCity.cultureStored)}/{selectedCity.cultureNeeded}{borderTurns ? ` · ${borderTurns} х.` : ''}</span>
                    </div>
                    <div className="hp-bar" style={{ height: 6 }}>
                      <div style={{ width: `${Math.min(100, Math.round((selectedCity.cultureStored / Math.max(1, selectedCity.cultureNeeded)) * 100))}%`, background: 'var(--culture)' }} />
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span className="ctx-sub" style={{ fontSize: 11.5, fontWeight: 600 }}>Приоритет жителей</span>
                    <select
                      className="select"
                      style={{ width: '100%', fontSize: 13, padding: '7px 32px 7px 10px' }}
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
                    <div className="ctx-sub" style={{ fontSize: 11 }}>
                      {profileDesc[selectedCity.profile as CityProfileId]}
                    </div>
                  </div>

                  <div style={{ borderTop: '1px solid var(--brass-line)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                      <strong className="serif" style={{ fontSize: 18 }}>
                        Очередь ({selectedCity.queue.length}/5)
                      </strong>
                      <span className="ctx-stat-chip tabular" style={{ fontSize: 12.5, color: 'var(--gold-bright)' }}>
                        <Icon name="gold" size={13} /> {Math.floor(view.self.gold)}
                      </span>
                    </div>

                    {selectedCity.queue.length === 0 ? (
                      <div className="ruled-row" style={{ background: 'rgba(196, 162, 98, 0.08)', padding: '9px 10px', borderLeft: '2px solid var(--brass)' }}>
                        <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--gold-bright)' }}>
                          {selectedCity.autoBuilding
                            ? `Авто: ${selectedCity.autoBuilding.name} (~${selectedCity.autoBuilding.turnsLeft} х.)`
                            : 'Свободно — 2 пр. → 1 зол.'}
                        </div>
                        <div className="ctx-sub" style={{ fontSize: 11 }}>
                          Нажмите «Строить» справа, чтобы задать свой заказ.
                        </div>
                      </div>
                    ) : (
                      <div className="ruled-list">
                        {selectedCity.queue.map((q, idx) => {
                          const pct = Math.min(100, Math.round((q.invested / Math.max(1, q.cost)) * 100));
                          const buyCost = q.cost * GOLD_BUY_MULTIPLIER;
                          const canRush = (q.kind === 'building' || q.kind === 'unit') && view.self.gold >= buyCost;
                          return (
                            <div key={`${q.kind}:${q.refId}:${idx}`} className="ruled-row">
                              <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12.5 }}>
                                <strong style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {idx + 1}. {q.name}
                                </strong>
                                <span className="ctx-sub tabular" style={{ fontSize: 11.5 }}>{q.turnsLeft} х.</span>
                              </div>
                              <div className="hp-bar" style={{ height: 5 }}>
                                <div style={{ width: `${pct}%`, background: 'var(--amber)' }} />
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                                <span className="ctx-sub tabular" style={{ fontSize: 10.5 }}>
                                  {Math.floor(q.invested)}/{q.cost} пр. ({pct}%)
                                </span>
                                <div style={{ display: 'flex', gap: 3 }}>
                                  {(q.kind === 'building' || q.kind === 'unit') && (
                                    <button
                                      className="btn btn-xs gold"
                                      disabled={!canRush}
                                      title={canRush ? 'Купить немедленно за золото' : `Нужно ${buyCost} зол.`}
                                      onClick={() => {
                                        sfx.coin();
                                        onSend({ type: 'BUY_ORDER', city: selectedCity.id, order: { kind: q.kind, refId: q.refId } } as Omit<Command, 'id' | 'turn'>);
                                      }}
                                    >
                                      <Icon name="gold" size={11} /> {buyCost}
                                    </button>
                                  )}
                                  <button
                                    className="btn btn-xs"
                                    disabled={idx === 0}
                                    aria-label="Выше"
                                    onClick={() => onSend({ type: 'QUEUE', city: selectedCity.id, action: 'move_up', index: idx } as Omit<Command, 'id' | 'turn'>)}
                                  >
                                    <Icon name="arrowUp" size={12} />
                                  </button>
                                  <button
                                    className="btn btn-xs"
                                    disabled={idx === selectedCity.queue.length - 1}
                                    aria-label="Ниже"
                                    onClick={() => onSend({ type: 'QUEUE', city: selectedCity.id, action: 'move_down', index: idx } as Omit<Command, 'id' | 'turn'>)}
                                  >
                                    <Icon name="arrowDown" size={12} />
                                  </button>
                                  <button
                                    className="btn btn-xs danger"
                                    aria-label="Убрать"
                                    onClick={() => onSend({ type: 'QUEUE', city: selectedCity.id, action: 'remove', index: idx } as Omit<Command, 'id' | 'turn'>)}
                                  >
                                    <Icon name="close" size={12} />
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* RIGHT WORKSPACE: Big clear category tabs & spacious build cards */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
                  <div className="tab-bar">
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {([
                        ['all', 'Всё'],
                        ['building', 'Постройки'],
                        ['unit', 'Отряды'],
                        ['wonder', 'Чудеса'],
                        ['project', 'Проекты'],
                      ] as const).map(([id, label]) => (
                        <button
                          key={id}
                          className={`btn tab ${cityTab === id ? 'active' : ''}`}
                          style={{ fontSize: 13, padding: '6px 12px' }}
                          onClick={() => setCityTab(id)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <label className="ctx-sub" style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 12, paddingBottom: 4 }}>
                      <input type="checkbox" checked={onlyAvailable} onChange={(e) => setOnlyAvailable(e.target.checked)} />
                      Только доступные
                    </label>
                  </div>

                  <div className="city-build-grid">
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
                        ? 'Нужна технология'
                        : reqMissing
                          ? 'Нужна постройка'
                          : view.self.gold < buyCost
                            ? `Ещё ${Math.ceil(buyCost - view.self.gold)} зол.`
                            : '';
                      return (
                        <div key={b.id} className={`city-build-card ${isRec ? 'recommended' : ''}`}>
                          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                            <div className="city-build-icon">
                              <Icon name="city" size={18} />
                            </div>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                                <strong style={{ fontSize: 14 }}>{getBuildingDisplayName(b.id, nation)}</strong>
                                <span className="tabular" style={{ fontSize: 12.5, color: 'var(--gold-bright)', fontWeight: 700 }}>{turnsFor(b.cost)} х.</span>
                              </div>
                              <div className="ctx-sub" style={{ fontSize: 12, marginTop: 2 }}>{b.effectLabel}</div>
                              <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4, flexWrap: 'wrap' }}>
                                {isRec && (
                                  <span className="status-badge gold">
                                    <Icon name="capital" size={10} /> Совет
                                  </span>
                                )}
                                <span className="ctx-sub tabular" style={{ fontSize: 11 }}>{b.cost} пр.</span>
                              </div>
                            </div>
                          </div>
                          <div className="city-build-actions">
                            <button
                              className="btn primary"
                              disabled={!canQueue}
                              onClick={() => {
                                sfx.click();
                                onSend({ type: 'QUEUE', city: selectedCity.id, action: 'add', order: { kind: 'building', refId: b.id } } as Omit<Command, 'id' | 'turn'>);
                              }}
                            >
                              Строить ({turnsFor(b.cost)} х.)
                            </button>
                            <button
                              className="btn gold"
                              disabled={!canBuy}
                              title={disabledReason || 'Купить мгновенно за золото'}
                              onClick={() => {
                                sfx.coin();
                                onSend({ type: 'BUY_ORDER', city: selectedCity.id, order: { kind: 'building', refId: b.id } } as Omit<Command, 'id' | 'turn'>);
                              }}
                            >
                              <Icon name="gold" size={13} /> {buyCost}
                            </button>
                          </div>
                          {disabledReason && (techMissing || reqMissing) && (
                            <div style={{ fontSize: 11, color: 'var(--danger-bright)' }}>{disabledReason}</div>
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
                            ? 'Нужно нас. ≥ 2'
                            : '';
                      return (
                        <div key={u.id} className={`city-build-card ${isRec ? 'recommended' : ''}`}>
                          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                            <div className="city-build-icon" style={{ color: 'var(--text-main)' }}>
                              <UnitGlyph type={u.id} size={20} />
                            </div>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                                <strong style={{ fontSize: 14 }}>{getUnitDisplayName(u.id, nation)}</strong>
                                <span className="tabular" style={{ fontSize: 12.5, color: 'var(--gold-bright)', fontWeight: 700 }}>{turnsFor(u.cost)} х.</span>
                              </div>
                              <div className="ctx-sub" style={{ fontSize: 12, marginTop: 2 }}>
                                {u.civilian ? 'Основать новый город (−1 житель)' : `Сила ${u.ranged > 0 ? `${u.melee}/${u.ranged}` : u.melee} · Ход ${u.moves}`}
                                {u.resource ? ` · ${RESOURCES[u.resource]?.name}` : ''}
                              </div>
                              <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4, flexWrap: 'wrap' }}>
                                {isRec && (
                                  <span className="status-badge gold">
                                    <Icon name="capital" size={10} /> Совет
                                  </span>
                                )}
                                <span className="ctx-sub tabular" style={{ fontSize: 11 }}>{u.cost} пр.</span>
                              </div>
                            </div>
                          </div>
                          <div className="city-build-actions">
                            <button
                              className="btn primary"
                              disabled={!canQueue}
                              onClick={() => {
                                sfx.click();
                                onSend({ type: 'QUEUE', city: selectedCity.id, action: 'add', order: { kind: 'unit', refId: u.id } } as Omit<Command, 'id' | 'turn'>);
                              }}
                            >
                              Нанять ({turnsFor(u.cost)} х.)
                            </button>
                            <button
                              className="btn gold"
                              disabled={!canBuy}
                              title={lockText || 'Нанять мгновенно за золото'}
                              onClick={() => {
                                sfx.coin();
                                onSend({ type: 'BUY_ORDER', city: selectedCity.id, order: { kind: 'unit', refId: u.id } } as Omit<Command, 'id' | 'turn'>);
                              }}
                            >
                              <Icon name="gold" size={13} /> {buyCost}
                            </button>
                          </div>
                          {lockText && <div style={{ fontSize: 11, color: 'var(--danger-bright)' }}>{lockText}</div>}
                        </div>
                      );
                    })}

                    {showWonders && WONDERS.filter((w) => !view.wondersTaken[w.id] && (!onlyAvailable || view.self.era >= w.era)).map((w) => (
                      <div key={w.id} className="city-build-card" style={{ borderColor: 'var(--gold-bright)' }}>
                        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                          <div className="city-build-icon">
                            <Icon name="wonder" size={18} />
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                              <strong style={{ fontSize: 14, color: 'var(--gold-bright)' }}>{w.name}</strong>
                              <span className="tabular" style={{ fontSize: 12.5, color: 'var(--gold-bright)', fontWeight: 700 }}>{turnsFor(w.cost)} х.</span>
                            </div>
                            <div className="ctx-sub" style={{ fontSize: 12, marginTop: 2 }}>{w.effectLabel}</div>
                            <div className="ctx-sub tabular" style={{ fontSize: 11, marginTop: 4 }}>Чудо света · {w.cost} пр.</div>
                          </div>
                        </div>
                        <button
                          className="btn gold"
                          style={{ minHeight: 34, fontSize: 12.5, fontWeight: 700 }}
                          disabled={selectedCity.queue.length >= 5 || view.self.era < w.era}
                          onClick={() => {
                            sfx.click();
                            onSend({ type: 'QUEUE', city: selectedCity.id, action: 'add', order: { kind: 'wonder', refId: w.id } } as Omit<Command, 'id' | 'turn'>);
                          }}
                        >
                          Возвести чудо ({turnsFor(w.cost)} х.)
                        </button>
                      </div>
                    ))}

                    {showProjects && PROJECTS.filter((p) => !onlyAvailable || p.techs.every((t) => view.self.techs.includes(t))).map((p) => (
                      <div key={p.id} className="city-build-card" style={{ borderColor: 'var(--science)' }}>
                        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                          <div className="city-build-icon" style={{ color: 'var(--science-bright)' }}>
                            <Icon name="project" size={18} />
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                              <strong style={{ fontSize: 14, color: 'var(--science-bright)' }}>{p.name}</strong>
                              <span className="tabular" style={{ fontSize: 12.5, color: 'var(--science-bright)', fontWeight: 700 }}>{turnsFor(p.cost)} х.</span>
                            </div>
                            <div className="ctx-sub" style={{ fontSize: 12, marginTop: 2 }}>{p.effectLabel}</div>
                            <div className="ctx-sub tabular" style={{ fontSize: 11, marginTop: 4 }}>Проект · {p.cost} пр.</div>
                          </div>
                        </div>
                        <button
                          className="btn primary"
                          style={{ minHeight: 34, fontSize: 12.5, fontWeight: 700 }}
                          disabled={selectedCity.queue.length >= 5 || !p.techs.every((t) => view.self.techs.includes(t))}
                          onClick={() => {
                            sfx.click();
                            onSend({ type: 'QUEUE', city: selectedCity.id, action: 'add', order: { kind: 'project', refId: p.id } } as Omit<Command, 'id' | 'turn'>);
                          }}
                        >
                          Начать проект ({turnsFor(p.cost)} х.)
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}

          {modal === 'empire' && (
            <>
              <div className="ruled-section">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {nationDef && <NationCrest nation={nation} color={nationDef.color} size={28} />}
                  <div>
                    <div className="serif" style={{ fontSize: 20, fontWeight: 700, color: 'var(--gold-bright)' }}>
                      {nationDef?.traitName}
                    </div>
                    <div className="ctx-sub">{nationDef?.traitDescription}</div>
                  </div>
                </div>
                <div className="ctx-sub tabular">
                  Счастье: <strong style={{ color: 'var(--text-main)' }}>{view.self.happiness}</strong> (база {view.self.happinessBreakdown.base} + роскошь {view.self.happinessBreakdown.luxuries} + здания {view.self.happinessBreakdown.buildings} + черты {view.self.happinessBreakdown.traits} − нас. {view.self.happinessBreakdown.populationPenalty} − захват {view.self.happinessBreakdown.occupationPenalty})
                </div>
                <div className="ctx-stat-row tabular">
                  <span>Снабжение:</span>
                  {(['iron', 'horses', 'oil'] as ResourceId[]).map((r) => {
                    const s = view.self.supply[r];
                    return (
                      <span key={r}>
                        {RESOURCES[r].name}: <strong style={{ color: 'var(--text-main)' }}>{s?.available ?? 0}</strong>/{s?.total ?? 0}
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
                    <th>Город</th><th>Нас.</th><th>Еда</th><th>Пр.</th><th>Зол.</th><th>Нау.</th><th>Кул.</th><th>Профиль</th><th>Строится</th>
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
                          {c.originalCapitalOf && <Icon name="capital" size={11} style={{ color: 'var(--gold-bright)' }} />}
                          <span>{c.name}</span>
                        </button>
                      </td>
                      <td className="tabular">{c.population}</td>
                      <td className="tabular">{c.netFood >= 0 ? '+' : ''}{c.netFood}</td>
                      <td className="tabular">+{c.netProduction}</td>
                      <td className="tabular">+{c.netGold}</td>
                      <td className="tabular">+{c.netScience}</td>
                      <td className="tabular">+{c.netCulture}</td>
                      <td>{CITY_PROFILES.find((p) => p.id === c.profile)?.name ?? c.profile}</td>
                      <td className="ctx-sub">{c.queue[0]?.name ?? c.autoBuilding?.name ?? '—'}</td>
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
                {view.units.filter((u) => u.owner === view.mySeatId).map((u) => (
                  <tr key={u.id}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <UnitGlyph type={u.type} size={15} />
                        {u.displayName}
                      </span>
                    </td>
                    <td className="tabular">{u.hp}/100</td>
                    <td className="tabular">{u.ranged > 0 ? `${u.melee}/${u.ranged}` : u.melee}</td>
                    <td className="tabular">{u.moves}/{u.maxMoves}</td>
                    <td className="tabular">{u.civilian ? '—' : u.nextPromoXp > 0 ? `${u.xp}/${u.nextPromoXp}` : `${u.xp}`}</td>
                    <td>
                      {u.promotionsReady > 0 ? (
                        <span className="status-badge gold"><Icon name="promote" size={11} /> Повышение ({u.promotionsReady})</span>
                      ) : u.fortified ? (
                        <span className="status-badge"><Icon name="shield" size={11} /> +{u.fortifiedTurns >= 2 ? 40 : 20}%</span>
                      ) : u.autoExplore ? (
                        <span className="status-badge info"><Icon name="compass" size={11} /> Авторазв.</span>
                      ) : u.moves > 0 && !u.skipped ? (
                        <span className="status-badge ready">Свободен</span>
                      ) : (
                        <span className="status-badge muted">Готов</span>
                      )}
                    </td>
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
                ))}
              </tbody>
            </table>
          )}

          {modal === 'diplomacy' && (
            <>
              <div className="ruled-list">
                {view.seats.filter((s) => s.id !== view.mySeatId).map((s) => {
                  const n = NATION_BY_ID[s.nation as NationId];
                  return (
                    <div key={s.id} className="ruled-row" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                        <span
                          style={{
                            width: 36,
                            height: 36,
                            borderRadius: '50%',
                            background: n?.color ?? '#c4a262',
                            border: `2px solid ${n?.secondaryColor ?? '#f2e8d4'}`,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}
                        >
                          <NationCrest nation={s.nation as NationId} color="#faf4e6" size={20} />
                        </span>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <span>{n?.name ?? s.nation} <span className="ctx-sub" style={{ fontWeight: 400 }}>({s.displayName})</span></span>
                            {!s.alive ? (
                              <span className="status-badge muted">Выбыл</span>
                            ) : !s.met ? (
                              <span className="status-badge muted">Не встречен</span>
                            ) : s.relation === 'war' ? (
                              <span className="status-badge" style={{ borderColor: 'var(--danger)', color: 'var(--danger-bright)' }}>
                                <Icon name="war" size={11} /> Война
                              </span>
                            ) : (
                              <span className="status-badge ready">Мир</span>
                            )}
                          </div>
                          <div className="ctx-sub tabular" style={{ fontSize: 11.5 }}>
                            Городов: {s.cityCount} · Очки: {s.score} · {s.controller === 'bot' ? 'Бот' : s.connected ? 'В сети' : 'Не в сети'}
                          </div>
                          {n && (
                            <div className="ctx-sub" style={{ fontSize: 11.5, color: 'var(--gold-bright)', marginTop: 2 }}>
                              <strong>{n.traitName}:</strong> <span style={{ color: 'var(--text-muted)' }}>{n.traitDescription}</span>
                            </div>
                          )}
                        </div>
                      </div>
                      {s.alive && s.met && (
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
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
                                  <Icon name="war" size={12} /> Война
                                </button>
                              )}
                            </>
                          ) : (
                            <button
                              className="btn btn-xs primary"
                              onClick={() => onSend({ type: 'PEACE', targetSeat: s.id } as Omit<Command, 'id' | 'turn'>)}
                            >
                              <Icon name="peace" size={12} /> Предложить мир
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {view.deals.filter((d) => d.state === 'pending' || d.state === 'active').length > 0 && (
                <div className="ruled-section">
                  <div className="section-heading"><span>Сделки</span></div>
                  <div className="ruled-list">
                    {view.deals.filter((d) => d.state === 'pending' || d.state === 'active').map((d) => {
                      const otherId = d.fromSeat === view.mySeatId ? d.toSeat : d.fromSeat;
                      const other = seatMap.get(otherId);
                      const incoming = d.toSeat === view.mySeatId && d.state === 'pending';
                      return (
                        <div key={d.id} className="ruled-row" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span>
                            {DEAL_KIND_LABELS[d.kind] ?? d.kind} с <strong>{other?.displayName ?? otherId}</strong>{' '}
                            <span className="ctx-sub">({d.state === 'active' ? `до х.${d.expiresAfterTurn}` : 'ожидает'})</span>
                          </span>
                          {incoming && (
                            <div style={{ display: 'flex', gap: 5 }}>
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
                </div>
              )}
            </>
          )}

          {modal === 'victory' && (
            <>
              <div className="grid-3 ruled-section">
                <div className="tile-option">
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--science-bright)' }}>
                    <Icon name="science" size={14} /> Наука
                  </strong>
                  <div className="ctx-sub">Космодром: {view.self.spaceportCityId ? 'Построен' : '—'}</div>
                  <div className="ctx-sub tabular">Модули: {view.self.modulesDone.length}/3</div>
                </div>
                <div className="tile-option">
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--culture-bright)' }}>
                    <Icon name="culture" size={14} /> Культура
                  </strong>
                  <div className="ctx-sub tabular">Ветки: {view.seats.find((s) => s.id === view.mySeatId)?.branchesDone ?? 0}/2</div>
                  <div className="ctx-sub">Выставка: {view.self.worldFairCityId ? 'Построена' : '—'}</div>
                </div>
                <div className="tile-option">
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--danger-bright)' }}>
                    <Icon name="war" size={14} /> Завоевание
                  </strong>
                  <div className="ctx-sub tabular">
                    Столицы: {view.seats.find((s) => s.id === view.mySeatId)?.capitalsHeld ?? 0}/
                    {Math.floor(view.seats.length / 2) + 1}
                  </div>
                </div>
              </div>

              <div className="grid-2 ruled-section">
                <div>
                  <div className="section-heading"><span>Чудеса света</span></div>
                  <div className="ruled-list">
                    {WONDERS.map((w) => {
                      const taken = view.wondersTaken[w.id];
                      return (
                        <div key={w.id} className="ruled-row" style={{ flexDirection: 'row', justifyContent: 'space-between', fontSize: 12.5 }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            <Icon name="wonder" size={13} style={{ color: 'var(--gold-bright)' }} />
                            {w.name}
                          </span>
                          <span className="ctx-sub">{taken ? taken.cityName : 'свободно'}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <div className="section-heading"><span>Великие люди</span></div>
                  <div className="ruled-list">
                    {Object.values(GREAT_PEOPLE).map((gp) => {
                      const taken = view.greatPeopleTaken[gp.id];
                      return (
                        <div key={gp.id} className="ruled-row" style={{ flexDirection: 'row', justifyContent: 'space-between', fontSize: 12.5 }}>
                          <span>{gp.name} <span className="ctx-sub">({gp.condition})</span></span>
                          <span className="ctx-sub">{taken ? NATION_BY_ID[taken.nation as NationId]?.name : 'свободен'}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="ruled-section">
                <div className="section-heading">
                  <span>Открытые чудеса природы</span>
                  <span className="ctx-sub tabular" style={{ fontFamily: 'var(--font-sans)', fontSize: 12 }}>
                    {(view.self.discoveredWonders ?? []).length}/{NATURAL_WONDERS.length}
                  </span>
                </div>
                <div className="grid-2">
                  {NATURAL_WONDERS.map((nw) => {
                    const found = (view.self.discoveredWonders ?? []).includes(nw.id);
                    return (
                      <div key={nw.id} className="ruled-row" style={{ flexDirection: 'row', justifyContent: 'space-between', fontSize: 12.5, opacity: found ? 1 : 0.55 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <Icon name="landmark" size={14} style={{ color: found ? nw.color : 'var(--text-faint)' }} />
                          <span>{found ? nw.name : 'Не открыто'}</span>
                        </span>
                        <span className="ctx-sub tabular">
                          {found ? `+${nw.happiness} сч.` : '—'}
                        </span>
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
                      <td className="tabular"><strong>{s.score}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}

          {modal === 'chat' && (
            <>
              <div className="chat-log">
                {view.feed.slice(-24).map((ev) => (
                  <div key={ev.id} className="ctx-sub" style={{ fontSize: 12 }}>
                    <span className="tabular" style={{ color: 'var(--gold-bright)', fontWeight: 600 }}>[х.{ev.turn}]</span> {ev.text}
                  </div>
                ))}
                {view.chat.map((m) => (
                  <div key={m.id} style={{ fontSize: 12.5 }}>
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
              <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="tabular">Масштаб HUD: {Math.round(hudScale * 100)}%</span>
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
                <div className="ruled-section" style={{ borderTop: '1px solid var(--brass-line)', paddingTop: 10 }}>
                  <div className="section-heading"><span>Таймер (со следующего хода)</span></div>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <label className="ctx-sub tabular">1–{Math.ceil(view.maxTurns / 2)}: <input className="input" style={{ width: 64 }} type="number" min={15} max={300} value={firstHalf} onChange={(e) => setFirstHalf(Number(e.target.value))} /></label>
                    <label className="ctx-sub tabular">{Math.ceil(view.maxTurns / 2) + 1}–{view.maxTurns}: <input className="input" style={{ width: 64 }} type="number" min={15} max={300} value={secondHalf} onChange={(e) => setSecondHalf(Number(e.target.value))} /></label>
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
              <div className="ruled-section">
                <div className="section-heading"><span>Механики партии</span></div>
                <div className="ruled-list">
                  <div className="ruled-row"><strong>16 держав с уникальными чертами:</strong> <span className="ctx-sub">Рим, Египет, Эллада, Персия, Китай, Япония, Мали, Англия, Россия, Германия, Франция, Аравия, Вавилон, Корея, Ацтеки и Америка — у каждой свой бонус, уникальный отряд или здание.</span></div>
                  <div className="ruled-row"><strong>Чудеса природы и руины:</strong> <span className="ctx-sub">Открытие чуда природы даёт единовременную награду золотом и постоянный бонус к счастью; клетка даёт особые доходы. Руины и бои скрыты туманом войны и не раскрывают координаты соперникам.</span></div>
                  <div className="ruled-row"><strong>Золотой век:</strong> <span className="ctx-sub">Избыточное счастье копится и даёт 10 ходов (+20% пр./кул., +1 зол. с золотых клеток; Персии — 14 ходов).</span></div>
                  <div className="ruled-row"><strong>Фланги и укрепление:</strong> <span className="ctx-sub">+10% атаки за каждого союзника рядом с врагом; укрепление даёт +20% (на 2-й ход +40%) защиты и ускоренное лечение.</span></div>
                  <div className="ruled-row"><strong>Опыт и повышения:</strong> <span className="ctx-sub">На 10/25/45/70 XP доступны «Штурм» (+15% атаки), «Окопы» (+15% защиты) или «Полевое лечение» (+50 HP).</span></div>
                  <div className="ruled-row"><strong>Обстрел с города и покупка:</strong> <span className="ctx-sub">Выберите город и нажмите кнопку «Выстрел» (или ПКМ по врагу в радиусе 2). Постройки и отряды можно купить мгновенно за 3× стоимости производства.</span></div>
                  <div className="ruled-row"><strong>Летопись и уведомления:</strong> <span className="ctx-sub">Круглые медальоны справа ведут к событию, городу без ручной очереди или нужному окну. Колокольчик в правом верхнем углу открывает полный журнал с фильтрами по категориям.</span></div>
                </div>
              </div>
              <div className="ruled-section">
                <div className="section-heading"><span>Горячие клавиши</span></div>
                <div className="ruled-list">
                  <div className="ruled-row"><span><span className="kbd">WASD</span> / <span className="kbd">Стрелки</span> плавный сдвиг камеры · <span className="kbd">ЛКМ</span> выбрать / перетащить · <span className="kbd">Колесо</span> масштаб</span></div>
                  <div className="ruled-row"><span><span className="kbd">ПКМ</span> атаковать, выстрелить городом или пройти по маршруту · <span className="kbd">Q</span> режим атаки отряда</span></div>
                  <div className="ruled-row"><span><span className="kbd">Tab</span> следующий свободный отряд · <span className="kbd">Space</span> центрировать выбор · <span className="kbd">G</span> к столице</span></div>
                  <div className="ruled-row"><span><span className="kbd">Y</span> слой доходов клеток · <span className="kbd">F</span> укрепить · <span className="kbd">H</span> лечить · <span className="kbd">E</span> авторазведка · <span className="kbd">B</span> основать город · <span className="kbd">S</span> пропустить · <span className="kbd">U</span> улучшить</span></div>
                  <div className="ruled-row"><span><span className="kbd">Enter</span> готовность · <span className="kbd">Esc</span> отмена прицела / закрыть окно / снять выбор</span></div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
