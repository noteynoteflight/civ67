import { useEffect, useRef, useState } from 'react';
import {
  BUILDINGS,
  CITY_PROFILES,
  COURSES,
  orderPrice,
  pacedCost,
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
  unitBaseMoves,
  WONDERS,
  getBuildingDisplayName,
  getUnitDisplayName,
  type CityProfileId,
  type NationId,
  type PolicyBranchId,
  type ResourceId,
} from '@veka/content';
import type { CityDetailView, Order, Coord, PlayerView } from '@veka/protocol';
import { sfx } from '../audio/sfx';
import { Icon, NationCrest, UnitGlyph, type IconName } from './Icons';

const techIcons: Record<string, IconName> = {
  craft:'production', writing:'scroll', masonry:'fortify', trade:'gold',
  citizenship_tech:'users', navigation:'compass', education:'culture', printing:'journal',
  mechanics:'upgrade', steam:'production', engine:'resource', ballistics:'target',
  rocketry:'project', computing:'yields', comms:'chat',
};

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
  clock: string;
  urgent: boolean;
  notice: string;
  view: PlayerView;
  selectedCity: CityDetailView | null;
  soundEnabled: boolean;
  hudScale: number;
  onToggleSound: (v: boolean) => void;
  onHudScale: (v: number) => void;
  onClose: () => void;
  onSend: (cmd: Order) => void;
  onJumpTo: (coord: Coord) => void;
  onSelectUnit: (unitId: string) => void;
  onSelectCity: (cityId: string) => void;
  onLeaveRoom: () => void;
}

export function GameModals({
  modal,
  clock,
  urgent,
  notice,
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

  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !modal) return;
    const opener = document.activeElement;
    const restoreFocus = opener?.matches(':focus-visible');
    dialog.focus({preventScroll:true});
    return () => {
      if (restoreFocus && opener instanceof HTMLElement && opener.isConnected) opener.focus({preventScroll:true});
    };
  }, [modal]);

  if (!modal) return null;

  const nation = view.self.nation as NationId;
  const nationDef = NATION_BY_ID[nation];
  const seatMap = new Map(view.seats.map((s) => [s.id, s]));

  const titleMeta: Record<Exclude<ModalId, null>, { label: string; icon: IconName }> = {
    tech: { label: 'Дерево технологий', icon: 'science' },
    policy: { label: 'Культура и курс', icon: 'culture' },
    city: { label: selectedCity ? selectedCity.name : 'Город', icon: 'city' },
    empire: { label: nationDef?.name ?? nation, icon: 'crown' },
    army: { label: 'Войска', icon: 'army' },
    diplomacy: { label: 'Дипломатия и сделки', icon: 'diplomacy' },
    victory: { label: 'Победы, чудеса и великие люди', icon: 'trophy' },
    chat: { label: 'Чат и летопись событий', icon: 'chat' },
    settings: { label: 'Настройки партии', icon: 'settings' },
    help: { label: 'Справка и управление', icon: 'help' },
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={dialogRef} tabIndex={-1}
        onKeyDown={e => {
          if (e.key !== 'Tab') return;
          const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(
            'button:enabled, input:enabled, select:enabled, textarea:enabled, summary, [tabindex="0"]'
          )).filter(el => el.getClientRects().length);
          const first = items[0], last = items[items.length - 1];
          if (!first || !last) return;
          if (e.shiftKey && (e.target === first || e.target === e.currentTarget)) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && e.target === last) {
            e.preventDefault();
            first.focus();
          }
        }}
        role="dialog" aria-modal="true" aria-label={titleMeta[modal].label} data-window={modal}
        className={`modal-box ${modal === 'settings' || modal === 'chat' ? 'narrow' : modal === 'city' ? 'city-workshop' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h2>
              <Icon name={titleMeta[modal].icon} size={20} style={{ color: 'var(--ok-bright)' }} />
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
                  <span className="ctx-sub tabular" style={{ fontSize: 14 }}>{curIdx + 1}/{view.cities.length}</span>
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
          <span className="dialog-clock tabular" data-urgent={urgent}>
            Ход {view.turn} <Icon name="timer" size={17}/><b role="timer">{clock}</b>
          </span>
          <button className="btn dialog-close" onClick={onClose} aria-label="Закрыть" title="Закрыть (Esc)">
            <span>Esc</span><Icon name="close" size={19} />
          </button>
        </div>

        {notice && <div className="dialog-notice" role="status">{notice}</div>}
        <div className="modal-body">
          {modal === 'tech' && (
            <>
              <div className="research-summary">
                <span><Icon name="science" size={20}/><b>+{view.self.sciencePerTurn}</b> науки за ход</span>
                {view.self.currentTech && <span>Изучается <b>{TECHS.find(t => t.id === view.self.currentTech)?.name}</b></span>}
                <span>{view.self.era < ERAS.length - 1
                  ? 'Для перехода в новую эпоху изучите любые две технологии текущей.'
                  : 'Все эпохи открыты.'}</span>
              </div>
              <div className="era-grid">
                {ERAS.map(era => {
                  const options = TECHS.filter(t => t.era === era.id);
                  const unlocked = era.id <= view.self.era;
                  const count = options.filter(t => view.self.techs.includes(t.id)).length;
                  return <section key={era.id} className={unlocked ? 'era-open' : 'era-locked'}>
                    <div className="era-heading">
                      <span>{unlocked ? era.id < view.self.era ? <Icon name="check" size={17}/> : era.id+1 : <Icon name="lock" size={15}/>}</span>
                      <h3>{era.name}</h3>
                      <small>{unlocked
                        ? era.id === view.self.era && ERAS[era.id+1]
                          ? `До перехода ${count === 1 ? '1 открытие' : '2 открытия'}`
                          : `Изучено ${count} из ${options.length}`
                        : 'Эпоха закрыта'}</small>
                    </div>
                    {options.map(t => {
                      const done = view.self.techs.includes(t.id);
                      const active = view.self.currentTech === t.id;
                      const cost = view.self.techCosts[t.id] ?? t.cost;
                      const progress = (view.self.techProgress[t.id] ?? 0) + view.self.scienceStored;
                      const turns = Math.max(1, Math.ceil((cost - progress) / Math.max(1,view.self.sciencePerTurn)));
                      return <button key={t.id} disabled={!unlocked || done || active}
                        className={'tech-node' + (active ? ' current' : done ? ' known' : '')}
                        onClick={() => { onSend({type:'RESEARCH', tech:t.id}); onClose(); }}>
                        <strong><Icon name={techIcons[t.id] ?? 'science'} size={19}/>{t.name}</strong>
                        <span>{t.unlocksLabel}</span>
                        <small>{done ? <><Icon name="check" size={14}/>Изучено</> :
                          <><Icon name="science" size={14}/>{unlocked ? Math.floor(progress) + '/' : ''}{cost}
                            {unlocked && <b>{active ? 'Ещё ' : ''}{turns} х.</b>}</>}</small>
                        {!done && unlocked && <progress value={Math.min(progress,cost)} max={cost}/>}
                      </button>;
                    })}
                  </section>;
                })}
              </div>
            </>
          )}

          {modal === 'policy' && (
            <>
              <div className="ruled-section">
                <div className="section-heading">
                  <span>Стартовый курс</span>
                  <span className="ctx-sub" style={{ fontFamily: 'var(--font-sans)', fontSize: 14, fontWeight: 400 }}>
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
                          onSend({ type: 'COURSE', course: cid });
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                          <strong style={{ fontSize: 14 }}>{c.name}</strong>
                          {chosen && <span className="status-badge ready">Избрано</span>}
                        </div>
                        <div className="ctx-sub" style={{ fontSize: 14 }}>{cid === 'tradition' ? 'Четыре старейших города получают на 25% больше излишков еды и производства зданий.' :
                          'Поселенцы строятся на 35% быстрее. Каждый новый город получает ' + pacedCost(view,18) + ' ед. производства на старте.'}</div>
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
                          {branch.name} <span className="tabular" style={{ fontFamily: 'var(--font-sans)', fontSize: 14, color: 'var(--text-muted)' }}>({tier}/3)</span>
                        </strong>
                        <button
                          className="btn btn-xs gold"
                          disabled={!canBuy}
                          onClick={() => {
                            sfx.tech();
                            onSend({ type: 'POLICY', branch: branch.id as PolicyBranchId });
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
                              fontSize: 14,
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
            type Kind = 'unit' | 'building' | 'wonder' | 'project';
            const turnsFor = (kind: Kind, item: { id: string; cost: number }) => {
              const stocks = selectedCity.productionByOrder;
              const bonus = selectedCity.queue.length ? 0 : (stocks['bonus:start'] ?? 0) + (stocks['bonus:great_architect'] ?? 0);
              const rate = selectedCity.productionRates[item.id === 'settler' ? 'settler' : kind];
              const remaining = orderPrice(view, kind, item.cost, item.id) - (stocks[kind + ':' + item.id] ?? 0) - bonus;
              return Math.max(1, Math.ceil(remaining / Math.max(.5, rate)));
            };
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
            const branches = view.seats.find(s => s.id === view.mySeatId)?.branchesDone ?? 0;

            return (
              <div className="city-workshop-layout">
                {/* LEFT SIDEBAR: Stats, Yield Grid, Focus & Build Queue */}
                <div className="city-sidebar">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <strong className="serif" style={{ fontSize: 20 }}>
                      <Icon name="users" size={18}/> Население {selectedCity.population}
                    </strong>
                    <span className="ctx-sub tabular">
                      <Icon name="shield" size={16}/> {selectedCity.hp}/{selectedCity.maxHp} · Сила {selectedCity.strength}
                    </span>
                  </div>

                  <div className="city-yield-grid tabular">
                    <div className="city-yield-cell" style={{ color: '#7ad97e' }}>
                      <strong>{selectedCity.netFood >= 0 ? `+${selectedCity.netFood}` : selectedCity.netFood}</strong>
                      <span>Еда</span>
                    </div>
                    <div className="city-yield-cell" style={{ color: '#e5a454' }}>
                      <strong>+{selectedCity.netProduction}</strong>
                      <span>Произв.</span>
                    </div>
                    <div className="city-yield-cell" style={{ color: '#f2d374' }}>
                      <strong>+{selectedCity.netGold}</strong>
                      <span>Золото</span>
                    </div>
                    <div className="city-yield-cell" style={{ color: 'var(--science-bright)' }}>
                      <strong>+{selectedCity.netScience}</strong>
                      <span>Наука</span>
                    </div>
                    <div className="city-yield-cell" style={{ color: 'var(--culture-bright)' }}>
                      <strong>+{selectedCity.netCulture}</strong>
                      <span>Культура</span>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <div className="ctx-sub tabular" style={{ fontSize: 14, display: 'flex', justifyContent: 'space-between' }}>
                      <span>Рост населения</span>
                      <span>{Math.floor(selectedCity.foodStored)}/{selectedCity.foodNeeded}{growthTurns ? ` · ${growthTurns} х.` : ' · стоп'}</span>
                    </div>
                    <div className="hp-bar" style={{ height: 6 }}>
                      <div style={{ width: `${Math.min(100, Math.round((selectedCity.foodStored / Math.max(1, selectedCity.foodNeeded)) * 100))}%`, background: 'var(--ok)' }} />
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <div className="ctx-sub tabular" style={{ fontSize: 14, display: 'flex', justifyContent: 'space-between' }}>
                      <span>Границы города</span>
                      <span>{Math.floor(selectedCity.cultureStored)}/{selectedCity.cultureNeeded}{borderTurns ? ` · ${borderTurns} х.` : ''}</span>
                    </div>
                    <div className="hp-bar" style={{ height: 6 }}>
                      <div style={{ width: `${Math.min(100, Math.round((selectedCity.cultureStored / Math.max(1, selectedCity.cultureNeeded)) * 100))}%`, background: 'var(--culture)' }} />
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span className="ctx-sub" style={{ fontSize: 14, fontWeight: 600 }}>Приоритет жителей</span>
                    <select
                      className="select"
                      style={{ width: '100%', fontSize: 14, padding: '7px 32px 7px 10px' }}
                      value={selectedCity.profile}
                      title={profileDesc[selectedCity.profile as CityProfileId]}
                      onChange={(e) =>
                        onSend({
                          type: 'PROFILE',
                          city: selectedCity.id,
                          profile: e.target.value as CityProfileId,
                        })
                      }
                    >
                      {CITY_PROFILES.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                    <div className="ctx-sub" style={{ fontSize: 14 }}>
                      {profileDesc[selectedCity.profile as CityProfileId]}
                    </div>
                  </div>

                  <div style={{ borderTop: '1px solid var(--brass-line)', paddingTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                      <strong className="serif" style={{ fontSize: 18 }}>
                        Очередь ({selectedCity.queue.length}/5)
                      </strong>
                      <span className="ctx-stat-chip tabular" style={{ fontSize: 14, color: 'var(--gold-bright)' }}>
                        <Icon name="gold" size={13} /> {Math.floor(view.self.gold)}
                      </span>
                    </div>

                    {selectedCity.queue.length === 0 ? (
                      <div className="ruled-row auto-order">
                        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--gold-bright)' }}>
                          {selectedCity.autoBuilding
                            ? `Авто: ${selectedCity.autoBuilding.name} (~${selectedCity.autoBuilding.turnsLeft} х.)`
                            : 'Свободно — 2 пр. → 1 зол.'}
                        </div>
                        <div className="ctx-sub" style={{ fontSize: 14 }}>
                          Добавьте заказ из списка, чтобы управлять очередью вручную.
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
                              <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 14 }}>
                                <strong style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {idx + 1}. {q.name}
                                </strong>
                                <span className="ctx-sub tabular" style={{ fontSize: 14 }}>{q.turnsLeft} х.</span>
                              </div>
                              <div className="hp-bar" style={{ height: 5 }}>
                                <div style={{ width: `${pct}%`, background: 'var(--amber)' }} />
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                                <span className="ctx-sub tabular" style={{ fontSize: 14 }}>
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
                                        onSend({ type: 'BUY_ORDER', city: selectedCity.id, queueIndex: idx, order: { kind: q.kind, refId: q.refId } });
                                      }}
                                    >
                                      <Icon name="gold" size={11} /> {buyCost}
                                    </button>
                                  )}
                                  <button
                                    className="btn btn-xs"
                                    disabled={idx === 0}
                                    aria-label="Выше"
                                    onClick={() => onSend({ type: 'QUEUE', city: selectedCity.id, action: 'move_up', index: idx })}
                                  >
                                    <Icon name="arrowUp" size={12} />
                                  </button>
                                  <button
                                    className="btn btn-xs"
                                    disabled={idx === selectedCity.queue.length - 1}
                                    aria-label="Ниже"
                                    onClick={() => onSend({ type: 'QUEUE', city: selectedCity.id, action: 'move_down', index: idx })}
                                  >
                                    <Icon name="arrowDown" size={12} />
                                  </button>
                                  <button
                                    className="btn btn-xs danger"
                                    aria-label="Убрать"
                                    onClick={() => onSend({ type: 'QUEUE', city: selectedCity.id, action: 'remove', index: idx })}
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
                <div className="city-catalog">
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
                          aria-pressed={cityTab === id}
                          onClick={() => setCityTab(id)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <label className="ctx-sub" style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 14, paddingBottom: 4 }}>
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
                      const buyCost = orderPrice(view, 'building', b.cost) * GOLD_BUY_MULTIPLIER;
                      const techMissing = b.tech && !view.self.techs.includes(b.tech);
                      const reqMissing = b.requiresBuilding && !selectedCity.buildings.includes(b.requiresBuilding);
                      const canQueue = selectedCity.queue.length < 5 && !techMissing && !reqMissing;
                      const canBuy = view.self.gold >= buyCost && !techMissing && !reqMissing;
                      const isRec = recIds.has(`building:${b.id}`);
                      const disabledReason = techMissing
                        ? `Нужна технология «${TECHS.find(t => t.id === b.tech)?.name}»`
                        : reqMissing
                          ? `Нужна постройка «${getBuildingDisplayName(b.requiresBuilding!, nation)}»`
                          : view.self.gold < buyCost
                            ? `Ещё ${Math.ceil(buyCost - view.self.gold)} зол.`
                            : '';
                      return (
                        <div key={b.id} className={`city-build-card ${isRec ? 'recommended' : ''}`}>
                          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                            <div className="city-build-icon">
                              <Icon name={b.id === 'granary' ? 'food' : b.id === 'monument' ? 'culture' : b.id === 'library' ? 'science' : 'city'} size={22} />
                            </div>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                                <strong style={{ fontSize: 17 }}>{getBuildingDisplayName(b.id, nation)}</strong>
                              </div>
                              <div className="ctx-sub" style={{ fontSize: 14, marginTop: 2 }}>{b.effectLabel}</div>
                              <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4, flexWrap: 'wrap' }}>
                                {isRec && (
                                  <span className="status-badge gold">
                                    <Icon name="capital" size={10} /> Совет
                                  </span>
                                )}
                                <span className="ctx-sub tabular" style={{ fontSize: 14 }}>{orderPrice(view, 'building', b.cost)} пр.</span>
                              </div>
                            </div>
                          </div>
                          <div className="city-build-actions">
                            <button
                              className="btn primary"
                              disabled={!canQueue}
                              onClick={() => {
                                sfx.click();
                                onSend({ type: 'QUEUE', city: selectedCity.id, action: 'add', order: { kind: 'building', refId: b.id } });
                              }}
                            >
                              В очередь · {turnsFor('building', b)} х.
                            </button>
                            <button
                              className="btn gold"
                              disabled={!canBuy}
                              title={disabledReason || 'Купить мгновенно за золото'}
                              onClick={() => {
                                sfx.coin();
                                onSend({ type: 'BUY_ORDER', city: selectedCity.id, order: { kind: 'building', refId: b.id } });
                              }}
                            >
                              <Icon name="gold" size={16} /> Купить · {buyCost}
                            </button>
                          </div>
                          {disabledReason && (techMissing || reqMissing) && (
                            <div style={{ fontSize: 14, color: 'var(--danger-bright)' }}>{disabledReason}</div>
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
                      const buyCost = orderPrice(view, 'unit', u.cost) * GOLD_BUY_MULTIPLIER;
                      const techMissing = u.tech && !view.self.techs.includes(u.tech);
                      const resMissing = u.resource && (view.self.supply[u.resource]?.available ?? 0) < 1;
                      const popMissing = u.id === 'settler' && selectedCity.population < 2;
                      const canQueue = selectedCity.queue.length < 5 && !techMissing && !resMissing;
                      const canBuy = view.self.gold >= buyCost && !techMissing && !resMissing && !popMissing;
                      const isRec = recIds.has(`unit:${u.id}`) && !popMissing;
                      const lockText = techMissing
                        ? `Нужна технология «${TECHS.find(t => t.id === u.tech)?.name}»`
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
                                <strong style={{ fontSize: 17 }}>{getUnitDisplayName(u.id, nation)}</strong>
                              </div>
                              <div className="ctx-sub" style={{ fontSize: 14, marginTop: 2 }}>
                                {u.civilian ? 'Основать новый город (−1 житель)' : `Сила ${u.ranged > 0 ? `${u.melee}/${u.ranged}` : u.melee} · Ход ${unitBaseMoves(view, u)}`}
                                {u.resource ? ` · ${RESOURCES[u.resource]?.name}` : ''}
                              </div>
                              <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4, flexWrap: 'wrap' }}>
                                {isRec && (
                                  <span className="status-badge gold">
                                    <Icon name="capital" size={10} /> Совет
                                  </span>
                                )}
                                <span className="ctx-sub tabular" style={{ fontSize: 14 }}>{orderPrice(view, 'unit', u.cost)} пр.</span>
                              </div>
                            </div>
                          </div>
                          <div className="city-build-actions">
                            <button
                              className="btn primary"
                              disabled={!canQueue}
                              onClick={() => {
                                sfx.click();
                                onSend({ type: 'QUEUE', city: selectedCity.id, action: 'add', order: { kind: 'unit', refId: u.id } });
                              }}
                            >
                              В очередь · {turnsFor('unit', u)} х.
                            </button>
                            <button
                              className="btn gold"
                              disabled={!canBuy}
                              title={lockText || 'Нанять мгновенно за золото'}
                              onClick={() => {
                                sfx.coin();
                                onSend({ type: 'BUY_ORDER', city: selectedCity.id, order: { kind: 'unit', refId: u.id } });
                              }}
                            >
                              <Icon name="gold" size={16} /> Купить · {buyCost}
                            </button>
                          </div>
                          {lockText && <div style={{ fontSize: 14, color: 'var(--danger-bright)' }}>{lockText}</div>}
                        </div>
                      );
                    })}

                    {showWonders && WONDERS.filter((w) => !view.wondersTaken[w.id] && (!onlyAvailable || view.self.era >= w.era)).map((w) => (
                      <div key={w.id} className="city-build-card">
                        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                          <div className="city-build-icon">
                            <Icon name="wonder" size={18} />
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                              <strong style={{ fontSize: 17, color: 'var(--gold-bright)' }}>{w.name}</strong>
                            </div>
                            <div className="ctx-sub" style={{ fontSize: 14, marginTop: 2 }}>{w.effectLabel}</div>
                            {view.self.era < w.era && <span className="requirement">Откроется в эпохе «{ERAS[w.era]?.name}»</span>}
                            <div className="ctx-sub tabular" style={{ fontSize: 14, marginTop: 4 }}>Чудо света · {orderPrice(view, 'wonder', w.cost)} пр.</div>
                          </div>
                        </div>
                        <button
                          className="btn primary"
                          style={{ justifySelf: 'start' }}
                          disabled={selectedCity.queue.length >= 5 || view.self.era < w.era}
                          onClick={() => {
                            sfx.click();
                            onSend({ type: 'QUEUE', city: selectedCity.id, action: 'add', order: { kind: 'wonder', refId: w.id } });
                          }}
                        >
                          В очередь · {turnsFor('wonder', w)} х.
                        </button>
                      </div>
                    ))}

                    {showProjects && PROJECTS.filter(p => {
                      if (p.id === 'world_fair' ? !view.victoryOptions.culture || view.self.worldFairCityId : !view.victoryOptions.science) return false;
                      if (p.id === 'spaceport' && view.self.spaceportCityId) return false;
                      if ((onlyAvailable && p.requiresSpaceport && !view.self.spaceportCityId) || view.self.modulesDone.includes(p.id)) return false;
                      if (view.cities.some(c => c.queue.some(q => q.kind === 'project' && q.refId === p.id))) return false;
                      return !onlyAvailable || (branches >= (p.requiresBranches ?? 0) && p.techs.every(t => view.self.techs.includes(t)));
                    }).map((p) => (
                      <div key={p.id} className="city-build-card">
                        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                          <div className="city-build-icon" style={{ color: 'var(--science-bright)' }}>
                            <Icon name="project" size={18} />
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                              <strong style={{ fontSize: 17, color: 'var(--science-bright)' }}>{p.name}</strong>
                            </div>
                            <div className="ctx-sub" style={{ fontSize: 14, marginTop: 2 }}>{p.effectLabel}</div>
                            {p.requiresBranches && branches < p.requiresBranches &&
                              <span className="requirement">Завершите ветки культуры · {branches}/{p.requiresBranches}</span>}
                            {p.requiresSpaceport && !view.self.spaceportCityId && <span className="requirement">Нужен космодром</span>}
                            {p.techs.some(t => !view.self.techs.includes(t)) &&
                              <span className="requirement">Нужно изучить {p.techs.filter(t => !view.self.techs.includes(t))
                                .map(id => TECHS.find(t => t.id === id)?.name).join(', ')}</span>}
                            <div className="ctx-sub tabular" style={{ fontSize: 14, marginTop: 4 }}>Проект · {orderPrice(view, 'project', p.cost, p.id)} пр.</div>
                          </div>
                        </div>
                        <button
                          className="btn primary"
                          style={{ justifySelf: 'start' }}
                          disabled={selectedCity.queue.length >= 5 || branches < (p.requiresBranches ?? 0) || (p.requiresSpaceport && !view.self.spaceportCityId) || !p.techs.every((t) => view.self.techs.includes(t))}
                          onClick={() => {
                            sfx.click();
                            onSend({ type: 'QUEUE', city: selectedCity.id, action: 'add', order: { kind: 'project', refId: p.id } });
                          }}
                        >
                          В очередь · {turnsFor('project', p)} х.
                        </button>
                      </div>
                    ))}
                    <div className="catalog-empty">
                      {onlyAvailable ? 'Доступных заказов нет. Отключите фильтр, чтобы увидеть требования.' : 'Для этого города в разделе нет заказов.'}
                    </div>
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
                <span className="ctx-sub">Приоритет для всех городов</span>
                {CITY_PROFILES.map((p) => (
                  <button
                    key={p.id}
                    className="btn btn-xs"
                    onClick={() => onSend({ type: 'PROFILE', allCities: true, profile: p.id })}
                  >
                    {p.name}
                  </button>
                ))}
              </div>

              <table className="data-table">
                <thead>
                  <tr>
                    <th>Город</th><th>Жители</th><th>Еда</th><th>Производство</th><th>Золото</th><th>Наука</th><th>Культура</th><th>Профиль</th><th>Строится</th>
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
                <tr><th>Отряд</th><th>Здоровье</th><th>Сила</th><th>Движение</th><th>Опыт</th><th>Статус</th><th>Действие</th></tr>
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
                          <div style={{ fontWeight: 600, fontSize: 17, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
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
                          <div className="ctx-sub tabular" style={{ fontSize: 14 }}>
                            Городов: {s.cityCount} · Очки: {s.score} · {s.controller === 'bot' ? 'Бот' : s.connected ? 'В сети' : 'Не в сети'}
                          </div>
                          {n && (
                            <div className="ctx-sub" style={{ fontSize: 14, color: 'var(--gold-bright)', marginTop: 2 }}>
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
                                  onSend({ type: 'DEAL', action: 'propose', targetSeat: s.id, kind: 'open_borders' })
                                }
                              >
                                Границы (5 х.)
                              </button>
                              <button
                                className="btn btn-xs"
                                onClick={() =>
                                  onSend({ type: 'DEAL', action: 'propose', targetSeat: s.id, kind: 'non_aggression' })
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
                                      onSend({ type: 'WAR', targetSeat: s.id });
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
                              onClick={() => onSend({ type: 'PEACE', targetSeat: s.id })}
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
                                onClick={() => onSend({ type: 'DEAL', action: 'accept', dealId: d.id })}
                              >
                                Принять
                              </button>
                              <button
                                className="btn btn-xs danger"
                                onClick={() => onSend({ type: 'DEAL', action: 'reject', dealId: d.id })}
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
              <div className="grid-3 victory-paths">
                <div className="tile-option">
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--science-bright)' }}>
                    <Icon name="science" size={18} /> Наука
                  </strong>
                  {!view.victoryOptions.science && <span className="ctx-sub">Победа отключена</span>}
                  <div className="ctx-sub">Космодром: {view.self.spaceportCityId ? 'Построен' : '—'}</div>
                  <div className="ctx-sub tabular">Модули: {view.self.modulesDone.length}/3</div>
                </div>
                <div className="tile-option">
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--culture-bright)' }}>
                    <Icon name="culture" size={18} /> Культура
                  </strong>
                  {!view.victoryOptions.culture && <span className="ctx-sub">Победа отключена</span>}
                  <div className="ctx-sub tabular">Ветки: {view.seats.find((s) => s.id === view.mySeatId)?.branchesDone ?? 0}/2</div>
                  <div className="ctx-sub">Выставка: {view.self.worldFairCityId ? 'Построена' : '—'}</div>
                </div>
                <div className="tile-option">
                  <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--danger-bright)' }}>
                    <Icon name="war" size={18} /> Завоевание
                  </strong>
                  {!view.victoryOptions.conquest && <span className="ctx-sub">Победа отключена</span>}
                  <div className="ctx-sub tabular">
                    Столицы: {view.seats.find((s) => s.id === view.mySeatId)?.capitalsHeld ?? 0}/
                    {Math.floor(view.seats.length / 2) + 1}
                  </div>
                </div>
              </div>

              <div className="grid-2 victory-history">
                <div>
                  <div className="section-heading"><span>Чудеса света</span></div>
                  <div className="ruled-list">
                    {WONDERS.map((w) => {
                      const taken = view.wondersTaken[w.id];
                      return (
                        <div key={w.id} className="ruled-row" style={{ flexDirection: 'row', justifyContent: 'space-between', fontSize: 14 }}>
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
                        <div key={gp.id} className="ruled-row" style={{ flexDirection: 'row', justifyContent: 'space-between', fontSize: 14 }}>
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
                  <span className="ctx-sub tabular" style={{ fontFamily: 'var(--font-sans)', fontSize: 14 }}>
                    {(view.self.discoveredWonders ?? []).length}/{NATURAL_WONDERS.length}
                  </span>
                </div>
                <div className="grid-2">
                  {NATURAL_WONDERS.map((nw) => {
                    const found = (view.self.discoveredWonders ?? []).includes(nw.id);
                    return (
                      <div key={nw.id} className="ruled-row" style={{ flexDirection: 'row', justifyContent: 'space-between', fontSize: 14, opacity: found ? 1 : 0.55 }}>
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
                  <div key={ev.id} className="ctx-sub" style={{ fontSize: 14 }}>
                    <span className="tabular" style={{ color: 'var(--gold-bright)', fontWeight: 600 }}>[х.{ev.turn}]</span> {ev.text}
                  </div>
                ))}
                {view.chat.map((m) => (
                  <div key={m.id} style={{ fontSize: 14 }}>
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
                  });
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
                Звуковые эффекты
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="tabular">Панели на карте · {Math.round(hudScale * 100)}%</span>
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
                  onClick={() => onSend({ type: 'EXTEND' })}
                >
                  +30 сек к ходу ({2 - view.extendsUsed}/2)
                </button>
                <button
                  className="btn"
                  onClick={() => onSend({ type: 'PAUSE', paused: !view.paused })}
                >
                  {view.paused ? 'Возобновить матч' : 'Пауза'}
                </button>
              </div>
              {view.hostSeatId === view.mySeatId && (
                <div className="ruled-section" style={{ borderTop: '1px solid var(--brass-line)', paddingTop: 10 }}>
                  <div className="section-heading"><span>Время на ход в секундах</span></div>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <label className="ctx-sub tabular">1–{Math.ceil(view.maxTurns / 2)}: <input className="input" style={{ width: 64 }} type="number" min={15} max={300} value={firstHalf} onChange={(e) => setFirstHalf(Number(e.target.value))} /></label>
                    <label className="ctx-sub tabular">{Math.ceil(view.maxTurns / 2) + 1}–{view.maxTurns}: <input className="input" style={{ width: 64 }} type="number" min={15} max={300} value={secondHalf} onChange={(e) => setSecondHalf(Number(e.target.value))} /></label>
                    <button
                      className="btn btn-xs gold"
                      onClick={() => onSend({ type: 'TIMER', firstHalfSec: firstHalf, secondHalfSec: secondHalf })}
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
              <div className="help-layout">
                <section>
                  <h3>Карта и приказы</h3>
                  {[
                    ['ЛКМ','Выбрать клетку или отряд. По противнику открывает прогноз боя.'],
                    ['ПКМ','Идти в указанную клетку или сразу атаковать врага.'],
                    ['Q','Показать цели и ожидаемый урон.'],
                    ['Esc','Закрыть окно, отменить прицел или снять выбор.'],
                    ['Tab','Выбрать следующий свободный отряд.'],
                    ['Пробел','Вернуться к выбранному объекту.'],
                    ['G','Перейти к столице.'],
                    ['Y','Показать еду, производство и золото на клетках.'],
                    ['Колесо','Приблизить или отдалить карту.'],
                    ['Стрелки','Сдвинуть карту. Можно тянуть её мышью или использовать WASD без выбранного отряда.'],
                    ['Enter','Завершить ход или отменить готовность.'],
                  ].map(([key,text]) => <p key={key}><kbd>{key}</kbd>{text}</p>)}
                </section>
                <section>
                  <h3>Отряды</h3>
                  <div className="unit-keys">
                    {['F Укрепить','H Лечить','E Разведка','B Основать город','S Пропустить ход','U Улучшить'].map(item =>
                      <p key={item}><kbd>{item[0]}</kbd>{item.slice(2)}</p>)}
                  </div>
                  <h3>Одновременный бой</h3>
                  <p>Приказы выполняются сразу. Если соперник успел изменить ситуацию, проверьте обновлённый прогноз перед ударом.</p>
                  <p>Для обстрела выберите город и цель в радиусе двух клеток. Проверьте урон и нажмите «Обстрелять».</p>
                  <p>Каждый союзник рядом с целью даёт +10% к атаке. Укрепление ускоряет лечение и повышает защиту на 20%, со второго хода на 40%.</p>
                  <p>На 10, 25, 45, 70 и 100 очках опыта выбирайте повышение. Штурм даёт +15% к атаке, окопы +15% к защите, полевое лечение восстанавливает 50 здоровья.</p>
                </section>
              </div>
              <details className="help-more">
                <summary>Державы, экономика и исследование карты</summary>
                <p>У каждой из 16 держав есть особый бонус. В обзоре державы можно проверить её свойства, счастье и доступные ресурсы.</p>
                <p>Заказ можно поставить в очередь или сразу купить отряд или здание за золото. Цена покупки втрое выше стоимости производства.</p>
                <p>Избыток счастья приближает золотой век. На 10 ходов (14 у Персии) производство и культура растут на 20%, а клетки с золотом дают ещё по одной монете.</p>
                <p>Открытие чуда природы приносит золото и постоянный бонус к счастью. Руины и события боя за пределами видимости скрыты от соперников.</p>
                <p>Нажмите уведомление справа, чтобы перейти к событию. Колокольчик открывает журнал с фильтрами.</p>
              </details>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
