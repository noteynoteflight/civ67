import { useState } from 'react';
import {
  CITY_PROFILES, COURSES, DEAL_KIND_LABELS, ERAS, GREAT_PEOPLE, NATION_BY_ID, NATURAL_WONDERS, POLICY_BRANCHES, RESOURCES, TECHS, WONDERS,
  type NationId, type PolicyBranchId, type ResourceId,
} from '@veka/content';
import type { PlayerView } from '@veka/protocol';
import { sfx } from '../audio/sfx';
import type { CommandInput } from '../state/commands';
import { GameIcon, YieldIcon } from './GameIcon';
import { Icon, NationCrest } from './Icons';

export type ModalId = null | 'tech' | 'policy' | 'empire' | 'army' | 'diplomacy' | 'victory' | 'chat' | 'settings' | 'help';

const TITLES: Record<Exclude<ModalId, null>, string> = {
  tech: 'Технологии',
  policy: 'Культура и курс',
  empire: 'Держава и города',
  army: 'Войска',
  diplomacy: 'Дипломатия',
  victory: 'Путь к победе',
  chat: 'Чат',
  settings: 'Меню',
  help: 'Справка',
};

/** Окна собраны в разделы: вверху экрана один вход, внутри вкладки. */
const GROUPS = {
  realm: ['empire', 'army', 'tech', 'policy', 'victory'],
  world: ['diplomacy', 'chat'],
  menu: ['settings', 'help'],
} as const satisfies Record<string, readonly Exclude<ModalId, null>[]>;
const TAB_LABELS: Record<Exclude<ModalId, null>, string> = {
  empire: 'Города', army: 'Войска', tech: 'Наука', policy: 'Культура', victory: 'Победа', diplomacy: 'Дипломатия', chat: 'Чат', settings: 'Настройки', help: 'Справка',
};
export type ModalGroup = keyof typeof GROUPS;
export function groupOf(modal: Exclude<ModalId, null>): ModalGroup {
  return (Object.keys(GROUPS) as ModalGroup[]).find((g) => (GROUPS[g] as readonly string[]).includes(modal))!;
}

const POLICY_ICONS: Record<PolicyBranchId, string> = {
  enlightenment: 'science', art: 'culture', citizenship: 'citizen', warfare: 'war', exchange: 'gold',
};

interface Props {
  modal: ModalId;
  view: PlayerView;
  soundEnabled: boolean;
  hudScale: number;
  onToggleSound: (v: boolean) => void;
  onHudScale: (v: number) => void;
  onClose: () => void;
  onTab: (modal: Exclude<ModalId, null>) => void;
  onSend: (cmd: CommandInput) => void;
  onSelectUnit: (unitId: string) => void;
  onSelectCity: (cityId: string) => void;
  onLeaveRoom: () => void;
}

export function GameModals({ modal, view, soundEnabled, hudScale, onToggleSound, onHudScale, onClose, onTab, onSend, onSelectUnit, onSelectCity, onLeaveRoom }: Props) {
  const [chatText, setChatText] = useState('');
  const [chatChannel, setChatChannel] = useState<'global' | 'private'>('global');
  const [chatTarget, setChatTarget] = useState<string>('');
  const [firstHalf, setFirstHalf] = useState(view.firstHalfSec);
  const [secondHalf, setSecondHalf] = useState(view.secondHalfSec);
  const [warConfirmSeat, setWarConfirmSeat] = useState<string | null>(null);

  if (!modal) return null;

  const nation = view.self.nation as NationId;
  const nationDef = NATION_BY_ID[nation];
  const me = view.seats.find((s) => s.id === view.mySeatId);
  const seatMap = new Map(view.seats.map((s) => [s.id, s]));
  const locked = view.self.ready || view.paused || view.phase !== 'active' || !view.self.alive;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className={`modal-box ${groupOf(modal)}`} role="dialog" aria-label={TITLES[modal]} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{TITLES[modal]}</h2>
          <div className="seg" role="tablist">
            {GROUPS[groupOf(modal)].map((id) => <button key={id} role="tab" aria-selected={modal === id} className={modal === id ? 'active' : ''} onClick={() => { sfx.click(); onTab(id); }}>{TAB_LABELS[id]}</button>)}
          </div>
          <button className="panel-close" onClick={onClose} aria-label="Закрыть"><Icon name="close" size={18} strokeWidth={2.4} /></button>
        </div>
        <div className="modal-body">
          {locked && view.self.ready && <p className="warn-text">Ход завершён. Чтобы что-то изменить, сначала отмените готовность.</p>}
          {modal === 'tech' && (
            <>
              <p className="modal-lead">
                <span><YieldIcon kind="science" size={20} /> <b>+{view.self.sciencePerTurn}</b> науки за ход</span>
                <span className="muted">Новая эпоха откроется, когда изучены 2 технологии из 3.</span>
              </p>
              <div className="tech-tree">
                {ERAS.map((era) => {
                  const unlocked = era.id <= view.self.era;
                  return (
                    <section key={era.id} className={`tech-era ${unlocked ? '' : 'locked'}`}>
                      <h3>{era.name}{!unlocked && <GameIcon name="lock" size={14} />}</h3>
                      {TECHS.filter((t) => t.era === era.id).map((t) => {
                        const done = view.self.techs.includes(t.id);
                        const active = !done && view.self.currentTech === t.id;
                        const prog = (view.self.techProgress[t.id] ?? 0) + (active ? view.self.scienceStored : 0);
                        const turns = view.self.sciencePerTurn > 0 ? Math.max(1, Math.ceil((t.cost - prog) / view.self.sciencePerTurn)) : null;
                        return (
                          <button
                            key={t.id}
                            className={`tech-card ${done ? 'done' : active ? 'active' : ''}`}
                            disabled={!unlocked || done || locked}
                            onClick={() => { sfx.click(); onSend({ type: 'RESEARCH', tech: t.id }); onClose(); }}
                          >
                            <span className="tech-icon"><GameIcon name={t.id} size={34} /></span>
                            <span className="tech-body">
                              <b>{t.name}</b>
                              <small>{t.unlocksLabel}</small>
                              <span className="tech-foot">
                                {done ? 'Изучено' : active ? `Изучается, ${turns ?? '?'} х.` : turns !== null ? `${turns} х.` : `${t.cost} науки`}
                              </span>
                              {!done && prog > 0 && <span className="bar science"><span style={{ width: `${Math.min(100, (prog / t.cost) * 100)}%` }} /></span>}
                            </span>
                          </button>
                        );
                      })}
                    </section>
                  );
                })}
              </div>
            </>
          )}

          {modal === 'policy' && (
            <>
              {!view.self.course ? (
                <>
                  <p className="modal-lead"><b>Выберите курс державы.</b><span className="muted">Он бесплатный и действует всю партию.</span></p>
                  <div className="course-cards">
                    {(['tradition', 'expansion'] as const).map((cid) => (
                      <button key={cid} className="course-card" disabled={locked} onClick={() => { sfx.tech(); onSend({ type: 'COURSE', course: cid }); onClose(); }}>
                        <GameIcon name={cid === 'tradition' ? 'capital' : 'found'} size={56} />
                        <b>{COURSES[cid].name}</b>
                        <span>{COURSES[cid].description}</span>
                        <em>{cid === 'tradition' ? 'Для сильной столицы и культуры' : 'Для множества городов'}</em>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="modal-lead">
                  <span>Курс: <b>{COURSES[view.self.course as keyof typeof COURSES]?.name}</b></span>
                  <span className="muted">{COURSES[view.self.course as keyof typeof COURSES]?.description}</span>
                </p>
              )}
              <p className="modal-lead">
                <span><YieldIcon kind="culture" size={20} /> <b>{Math.floor(view.self.cultureStored)}</b> из {view.self.nextPolicyCost} до новой черты</span>
                <span className="muted">+{view.self.culturePerTurn} за ход. Две полные ветки нужны для победы культурой.</span>
              </p>
              <div className="policy-grid">
                {POLICY_BRANCHES.map((branch) => {
                  const tier = view.self.policies[branch.id] ?? 0;
                  const canBuy = tier < 3 && view.self.cultureStored >= view.self.nextPolicyCost && !locked;
                  return (
                    <section key={branch.id} className={`policy-card ${tier >= 3 ? 'done' : ''}`}>
                      <h3><GameIcon name={POLICY_ICONS[branch.id]} size={26} />{branch.name}</h3>
                      <ol>
                        {branch.tiers.map((desc, i) => <li key={desc} className={i < tier ? 'have' : i === tier ? 'next' : ''}><span>{i < tier ? '✓' : i + 1}</span>{desc}</li>)}
                      </ol>
                      <button className={`btn ${canBuy ? 'primary' : ''}`} disabled={!canBuy} onClick={() => { sfx.tech(); onSend({ type: 'POLICY', branch: branch.id as PolicyBranchId }); }}>
                        {tier >= 3 ? 'Завершено' : 'Принять'}
                      </button>
                    </section>
                  );
                })}
              </div>
            </>
          )}

          {modal === 'empire' && (
            <>
              <div className="ruled-section">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  {nationDef && <NationCrest nation={nation} color={nationDef.color} size={28} />}
                  <div>
                    <div style={{ fontSize: 19, fontWeight: 700 }}>
                      {nationDef?.traitName}
                    </div>
                    <div className="ctx-sub">{nationDef?.traitDescription}</div>
                  </div>
                </div>
                <div className="ctx-sub tabular">
                  Счастье: <strong style={{ color: 'var(--ink)' }}>{view.self.happiness}</strong> (база {view.self.happinessBreakdown.base} + роскошь {view.self.happinessBreakdown.luxuries} + здания {view.self.happinessBreakdown.buildings} + черты {view.self.happinessBreakdown.traits} − нас. {view.self.happinessBreakdown.populationPenalty} − захват {view.self.happinessBreakdown.occupationPenalty})
                </div>
                <div className="ctx-stat-row tabular">
                  <span>Снабжение:</span>
                  {(['iron', 'horses', 'oil'] as ResourceId[]).map((r) => {
                    const s = view.self.supply[r];
                    return (
                      <span key={r}>
                        {RESOURCES[r].name}: <strong style={{ color: 'var(--ink)' }}>{s?.available ?? 0}</strong>/{s?.total ?? 0}
                      </span>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span className="ctx-sub">Чем заняться жителям всех городов:</span>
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
                    <th>Город</th><th>Жители</th>{(['food', 'production', 'gold', 'science', 'culture'] as const).map((k) => <th key={k}><YieldIcon kind={k} size={18} /></th>)}<th>Приоритет</th><th>Строится</th>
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
                          }}
                        >
                          {c.originalCapitalOf && <span className="star">★</span>}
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
                <tr><th>Отряд</th><th>Здоровье</th><th>Сила</th><th>Ход</th><th>Опыт</th><th>Статус</th><th>Действие</th></tr>
              </thead>
              <tbody>
                {view.units.filter((u) => u.owner === view.mySeatId).map((u) => (
                  <tr key={u.id}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <GameIcon name={u.type} size={22} />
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
                            width: 44,
                            height: 44,
                            borderRadius: '50%',
                            background: n?.color ?? '#4f5f59',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}
                        >
                          <NationCrest nation={s.nation as NationId} color="#fff" size={26} />
                        </span>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 16, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <span>{n?.name ?? s.nation} <span className="ctx-sub" style={{ fontWeight: 400 }}>({s.displayName})</span></span>
                            {!s.alive ? (
                              <span className="status-badge muted">Выбыл</span>
                            ) : !s.met ? (
                              <span className="status-badge muted">Не встречен</span>
                            ) : s.relation === 'war' ? (
                              <span className="status-badge war">
                                <Icon name="war" size={11} /> Война
                              </span>
                            ) : (
                              <span className="status-badge ready">Мир</span>
                            )}
                          </div>
                          <div className="ctx-sub tabular">
                            Городов: {s.cityCount} · Очки: {s.score} · {s.controller === 'bot' ? 'Бот' : s.connected ? 'В сети' : 'Не в сети'}
                          </div>
                          {n && (
                            <div className="ctx-sub" style={{ marginTop: 2 }}>
                              <strong>{n.traitName}:</strong> {n.traitDescription}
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
                                Открыть границы
                              </button>
                              <button
                                className="btn btn-xs"
                                onClick={() =>
                                  onSend({ type: 'DEAL', action: 'propose', targetSeat: s.id, kind: 'non_aggression' })
                                }
                              >
                                Не нападать 5 ходов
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
              <p className="modal-lead"><span>Побеждает тот, кто первым выполнит одно из условий и удержит его.</span></p>
              <div className="victory-cards">
                {[
                  { icon: 'science', color: 'var(--sci)', name: 'Наука', how: 'Постройте космодром и три модуля корабля', now: `Модули: ${view.self.modulesDone.length} из 3${view.self.spaceportCityId ? '' : ', космодрома нет'}` },
                  { icon: 'culture', color: 'var(--cul)', name: 'Культура', how: 'Завершите две ветки черт и постройте Всемирную выставку', now: `Ветки: ${me?.branchesDone ?? 0} из 2${view.self.worldFairCityId ? ', выставка есть' : ''}` },
                  { icon: 'war', color: 'var(--red)', name: 'Завоевание', how: 'Захватите и держите больше половины исходных столиц', now: `Столицы: ${me?.capitalsHeld ?? 0} из ${Math.floor(view.seats.length / 2) + 1}` },
                  { icon: 'trophy', color: 'var(--gold)', name: 'Очки', how: `Будьте первым по очкам на ходу ${view.maxTurns}`, now: `Вы на ${view.seats.filter((s) => s.score > (me?.score ?? 0)).length + 1} месте из ${view.seats.length}` },
                ].map((v) => (
                  <section key={v.name} className="victory-card">
                    <GameIcon name={v.icon} size={40} color={v.color} /><b>{v.name}</b><p>{v.how}</p><strong>{v.now}</strong>
                  </section>
                ))}
              </div>

              <table className="data-table">
                <thead><tr><th>Держава</th><th>Городов</th><th>Столиц</th><th>Технологий</th><th>Очки</th></tr></thead>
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

              <div className="grid-2 ruled-section">
                <div>
                  <div className="section-heading"><span>Чудеса света</span></div>
                  <div className="ruled-list">
                    {WONDERS.map((w) => {
                      const taken = view.wondersTaken[w.id];
                      return (
                        <div key={w.id} className="ruled-row" style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            <Icon name="wonder" size={13} style={{ color: 'var(--gold)' }} />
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
                        <div key={gp.id} className="ruled-row" style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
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
                  <span className="ctx-sub tabular" style={{ fontWeight: 400 }}>
                    {(view.self.discoveredWonders ?? []).length}/{NATURAL_WONDERS.length}
                  </span>
                </div>
                <div className="grid-2">
                  {NATURAL_WONDERS.map((nw) => {
                    const found = (view.self.discoveredWonders ?? []).includes(nw.id);
                    return (
                      <div key={nw.id} className="ruled-row" style={{ flexDirection: 'row', justifyContent: 'space-between', opacity: found ? 1 : 0.55 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <Icon name="landmark" size={14} style={{ color: found ? nw.color : 'var(--ink-2)' }} />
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

            </>
          )}

          {modal === 'chat' && (
            <>
              <div className="chat-log">
                {view.chat.length === 0 && <p className="muted">Сообщений пока нет.</p>}
                {view.chat.map((m) => (
                  <div key={m.id} >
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
                Звуки
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className="tabular">Размер интерфейса: {Math.round(hudScale * 100)}%</span>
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
                  Ещё 30 секунд на ход ({2 - view.extendsUsed}/2)
                </button>
                <button
                  className="btn"
                  onClick={() => onSend({ type: 'PAUSE', paused: !view.paused })}
                >
                  {view.paused ? 'Продолжить партию' : 'Пауза'}
                </button>
              </div>
              {view.hostSeatId === view.mySeatId && (
                <div className="ruled-section" >
                  <div className="section-heading"><span>Секунд на ход (со следующего хода)</span></div>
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
            <div className="help">
              <section>
                <h3>Как играть</h3>
                <ol>
                  <li><b>Жмите большую кнопку справа внизу.</b> Она сама ведёт по делам хода: исследование, постройка, отряды. Когда всё сделано, завершает ход.</li>
                  <li><b>Отряды.</b> Выберите отряд, затем ПКМ по клетке: он пойдёт или атакует. Дальний путь продолжится сам на следующих ходах.</li>
                  <li><b>Города.</b> Нажмите на город: справа откроется список построек. Клетки вокруг города улучшаются за золото, доход растёт сразу.</li>
                  <li><b>Новые города.</b> Постройте поселенцев и выберите их: хорошие места отмечены на карте зелёным. До соседнего города нужно 4 клетки.</li>
                  <li><b>Победа.</b> Космос, культура, захват столиц или больше всех очков на последнем ходу.</li>
                </ol>
              </section>
              <section>
                <h3>Что на карте</h3>
                <ul className="legend">
                  <li><i className="tok shield" />Щит: ближний бой</li>
                  <li><i className="tok round" />Круг: стрелки</li>
                  <li><i className="tok square" />Квадрат: мирный отряд</li>
                  <li><i className="res-dot lux" />Светлый круг: роскошь, +4 счастья</li>
                  <li><i className="res-dot str" />Тёмный знак: железо, лошади, нефть для отрядов</li>
                  <li><i className="res-dot on" />Зелёная точка: ресурс подключён</li>
                  <li><GameIcon name="ruins" size={20} color="var(--gold)" />Руины: награда первому, кто зайдёт</li>
                  <li><GameIcon name="found" size={20} color="var(--red)" />Цветная кайма: граница державы</li>
                </ul>
              </section>
              <section>
                <h3>Бой и развитие</h3>
                <ul>
                  <li>Наведите курсор на врага: прогноз покажет потери обеих сторон.</li>
                  <li>Каждый ваш отряд рядом с целью даёт +10% атаки. Лес и холм защищают.</li>
                  <li>Укреплённый отряд получает +20% защиты, со второго хода +40%, и быстрее лечится.</li>
                  <li>Город сам обстреливает врага в двух клетках по вашему приказу.</li>
                  <li>Избыток счастья копит Золотой век: +20% производства и культуры.</li>
                  <li>Постройки и отряды можно купить сразу за тройную цену в золоте.</li>
                </ul>
              </section>
              <section>
                <h3>Клавиши</h3>
                <dl className="keys">
                  {([['Enter', 'главная кнопка'], ['Shift+Enter', 'завершить ход сразу'], ['ПКМ', 'идти или атаковать'], ['M', 'выбрать, куда идти'], ['Tab', 'следующий отряд'], ['Пробел', 'пропустить ход отряда'], ['F', 'укрепить или усыпить'], ['E', 'авторазведка'], ['B', 'основать город'], ['U', 'перевооружить'], ['WASD, стрелки', 'двигать карту'], ['Колесо', 'масштаб'], ['C', 'к выбранному отряду'], ['G', 'открыть столицу'], ['T', 'технологии'], ['Y', 'доходы клеток'], ['L', 'летопись'], ['Esc', 'отмена или закрыть']] as const).map(([k, v]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>)}
                </dl>
              </section>
              <p className="muted credits">Значки: game-icons.net, авторы Lorc, Delapouite и другие, лицензия CC BY 3.0. Шрифт Onest, лицензия SIL OFL 1.1.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
