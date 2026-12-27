import { useState } from 'react';
import { WorldArt } from './WorldArt';
import {
  BOT_DIFFICULTIES,
  MAP_SIZE_PRESETS,
  MAP_TYPES,
  MAX_TURNS,
  TURN_PRESETS,
  NATIONS,
  NATION_BY_ID,
  RESOURCE_DENSITIES,
  WATER_LEVELS,
  type NationId,
} from '@veka/content';
import type { GameModifiers, RoomLobbyInfo } from '@veka/protocol';
import { sfx } from '../audio/sfx';
import { Icon, NationCrest } from './Icons';

interface EntryProps {
  playerName: string;
  setPlayerName: (v: string) => void;
  pickedNation: NationId;
  setPickedNation: (v: NationId) => void;
  botCount: number;
  setBotCount: (v: number) => void;
  maxTurns: number;
  setMaxTurns: (v: number) => void;
  seed: string;
  setSeed: (v: string) => void;
  modifiers: GameModifiers;
  setModifiers: (next: GameModifiers) => void;
  joinRoomId: string;
  setJoinRoomId: (v: string) => void;
  joinInvite: string;
  setJoinInvite: (v: string) => void;
  busy: boolean;
  entryError: string | null;
  onCreateRoom: (quickStart: boolean) => void;
  onJoinExisting: () => void;
}

// Engraved silhouettes distinguish the six world layouts, without revealing a generated seed.
const reliefs: Record<string,string> = {
  continents: 'M3 7L10 3L19 4L21 7L15 9L17 13L12 21L9 18L10 13L4 12Z M23 7L28 3L38 5L41 10L35 12L34 17L28 19L24 15L27 12L22 10Z',
  pangaea: 'M4 12L8 6L16 6L20 2L30 4L33 8L41 11L36 18L25 17L22 21L15 17L9 19L7 15Z',
  archipelago: 'M4 8L11 4L14 9L7 12Z M14 14L19 12L21 18L15 20Z M21 5L25 2L29 6L24 9Z M28 13L37 8L40 14L34 15L32 21L28 18Z M5 18L8 16L10 19L6 21Z',
  inland_sea: 'M4 5L16 3L26 5L36 3L40 9L38 19L29 21L17 18L9 21L3 16Z M13 9L22 7L33 10L30 15L23 14L16 16L10 12Z',
  highlands: 'M1 19L10 6L15 12L22 2L29 12L34 7L43 19Z M16 13L22 5L26 12L22 10L20 13L19 10Z',
  twin_worlds: 'M1 7L9 2L17 4L20 11L17 16L15 21L6 19L4 14Z M25 5L36 3L42 9L40 16L32 21L25 18L23 12L26 9Z',
};

function makeSeedCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)]!;
  return out;
}

export function EntryFolioScreen(p: EntryProps) {
  const [rules, setRules] = useState(false);
  const activeNation = NATION_BY_ID[p.pickedNation];
  const activeMapType = MAP_TYPES.find((m) => m.id === p.modifiers.mapType);
  const setMod = <K extends keyof GameModifiers>(k: K, v: GameModifiers[K]) => {
    p.setModifiers({ ...p.modifiers, [k]: v });
    sfx.click();
  };

  return (
    <div className="atlas-page">
      <div className="atlas-spread">
        <section className="atlas-folio">
          <header className="atlas-title-row">
            <h1>
              <svg viewBox="0 0 48 52" width="42" height="46" aria-hidden="true">
                <path fill="#99dfd0" d="M24 0 46 13V39L24 52 2 39V13Z"/>
                <path fill="#102737" d="M6 35 18 14 25 27 31 19 43 36 24 47Z"/>
                <path fill="#99dfd0" d="M18 21 23 31 18 28 13 31Z"/>
                <circle cx="29" cy="12" r="4" fill="#102737"/>
              </svg>Века
            </h1>
            <span className="atlas-edition">2–8 держав · Одновременные ходы</span>
          </header>
          <div className="atlas-row-inline">
            <label className="atlas-field" style={{ flex: 1 }}>
              <span>Имя правителя</span>
              <input
                className="atlas-input"
                autoComplete="nickname"
                value={p.playerName}
                onChange={(e) => p.setPlayerName(e.target.value)}
                maxLength={24}
              />
            </label>
            <div className="atlas-field" style={{ minWidth: 180 }}>
              <span>Лимит ходов</span>
              <div className="atlas-pills">
                {TURN_PRESETS.map((v) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={p.maxTurns === v}
                    className={`atlas-pill tabular ${p.maxTurns === v ? 'active' : ''}`}
                    onClick={() => {
                      p.setMaxTurns(v);
                      sfx.click();
                    }}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="atlas-section-head">
            <span>Ваша держава</span>
            <button
              type="button"
              className="atlas-link-btn"
              onClick={() => {
                const pick = NATIONS[Math.floor(Math.random() * NATIONS.length)]!;
                p.setPickedNation(pick.id);
                sfx.click();
              }}
            >
              <Icon name="spark" size={13} /> Случайная
            </button>
          </div>

          <div className="atlas-nation-grid">
            {NATIONS.map((n) => (
              <button
                key={n.id}
                type="button"
                aria-pressed={p.pickedNation === n.id}
                className={`atlas-nation-btn ${p.pickedNation === n.id ? 'selected' : ''}`}
                style={{ '--nation-col': n.color } as React.CSSProperties}
                onClick={() => {
                  p.setPickedNation(n.id);
                  sfx.click();
                }}
              >
                <span className="atlas-seal" style={{ background: n.color, borderColor: n.secondaryColor }}>
                  <NationCrest nation={n.id} color="#f8f2e4" size={15} />
                </span>
                <span className="atlas-nation-name">{n.name}</span>
              </button>
            ))}
          </div>

          {activeNation && (
            <div className="atlas-dossier">
              <div className="atlas-dossier-seal" style={{ background: activeNation.color, borderColor: activeNation.secondaryColor }}>
                <NationCrest nation={activeNation.id} color="#faf4e6" size={28} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="atlas-dossier-title">
                  <strong>{activeNation.name}</strong>
                  <span className="atlas-dossier-trait">{activeNation.traitName}</span>
                </div>
                <div className="atlas-dossier-desc">{activeNation.traitDescription}</div>
                <div className="atlas-capitals">{activeNation.capitalNames.slice(0, 4).join(' · ')}</div>
              </div>
            </div>
          )}

          <div className="atlas-join-strip">
            <span className="atlas-join-label">Войти по коду</span>
            <input
              className="atlas-input"
              style={{ width: 112 }}
              aria-label="Код комнаты" placeholder="Комната"
              value={p.joinRoomId}
              onChange={(e) => p.setJoinRoomId(e.target.value.toUpperCase())}
            />
            <input
              className="atlas-input"
              style={{ flex: 1, minWidth: 120 }}
              aria-label="Код приглашения" placeholder="Код приглашения"
              value={p.joinInvite}
              onChange={(e) => p.setJoinInvite(e.target.value.toUpperCase())}
            />
            <button type="button" className="atlas-btn secondary" disabled={p.busy} onClick={p.onJoinExisting}>
              Войти
            </button>
          </div>
        </section>

        <section className="atlas-folio atlas-folio-map">
          <div className="atlas-section-head">
            <div className="setup-tabs">
              <button aria-pressed={!rules} onClick={()=>setRules(false)}>Карта</button>
              <button aria-pressed={rules} onClick={()=>setRules(true)}>Правила</button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                className="atlas-input atlas-seed-input"
                value={p.seed}
                onChange={(e) => p.setSeed(e.target.value.toUpperCase().slice(0, 16))}
                placeholder="ЗЕРНО"
                aria-label="Зерно карты"
              />
              <button
                type="button"
                className="atlas-icon-btn"
                title="Случайное зерно карты"
                onClick={() => {
                  p.setSeed(makeSeedCode());
                  sfx.click();
                }}
              >
                <Icon name="compass" size={15} />
              </button>
            </div>
          </div>

          {!rules ? <>
          <WorldArt kind={p.modifiers.mapType} flag={activeNation.color}/>
          <div className="atlas-field">
            <div className="atlas-maptype-grid">
              {MAP_TYPES.map((mt) => (
                <button
                  key={mt.id}
                  type="button"
                  aria-pressed={p.modifiers.mapType === mt.id}
                  title={mt.description}
                  className={`atlas-pill ${p.modifiers.mapType === mt.id ? 'active' : ''}`}
                  onClick={() => setMod('mapType', mt.id)}
                >
                  <svg className="map-cut" viewBox="0 0 44 24" aria-hidden="true">
                    <path d={reliefs[mt.id]} fill="currentColor" fillRule="evenodd"/>
                  </svg>
                  {mt.name}
                </button>
              ))}
            </div>
            {activeMapType && (
              <div className="atlas-dossier-desc" style={{ marginTop: 4 }}>
                {activeMapType.description}
              </div>
            )}
          </div>

          <div className="atlas-row-inline">
            <div className="atlas-field" style={{ flex: 1 }}>
              <span>Соперники · боты <strong className="tabular">{p.botCount}</strong></span>
              <input
                aria-label="Число соперников"
                className="atlas-range"
                type="range"
                min={1}
                max={7}
                value={p.botCount}
                onChange={(e) => p.setBotCount(Number(e.target.value))}
              />
            </div>
            <div className="atlas-field" style={{ flex: 1 }}>
              <span>Сложность ботов</span>
              <select
                className="atlas-select"
                aria-label="Сложность ботов"
                value={p.modifiers.botDifficulty}
                onChange={(e) => setMod('botDifficulty', e.target.value as GameModifiers['botDifficulty'])}
              >
                {BOT_DIFFICULTIES.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </div>
          </div>

          </> : <div className="atlas-mods-panel">
            <h2>Параметры мира</h2>
            <div className="atlas-mods-row">
              <label className="atlas-field">
                <span>Размер карты</span>
                <select
                  className="atlas-select"
                  value={p.modifiers.mapSize}
                  onChange={(e) => setMod('mapSize', e.target.value as GameModifiers['mapSize'])}
                >
                  {MAP_SIZE_PRESETS.map((s) => (
                    <option key={s.id} value={s.id} title={s.hint}>{s.name}</option>
                  ))}
                </select>
              </label>
              <label className="atlas-field">
                <span>Уровень воды</span>
                <select
                  className="atlas-select"
                  value={p.modifiers.waterLevel}
                  onChange={(e) => setMod('waterLevel', e.target.value as GameModifiers['waterLevel'])}
                >
                  {WATER_LEVELS.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </label>
              <label className="atlas-field">
                <span>Ресурсы</span>
                <select
                  className="atlas-select"
                  value={p.modifiers.resourceDensity}
                  onChange={(e) => setMod('resourceDensity', e.target.value as GameModifiers['resourceDensity'])}
                >
                  {RESOURCE_DENSITIES.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </label>
            </div>
            <div className="atlas-mods-row">
              <label className="atlas-field">
                <span>Стартовое золото</span>
                <select
                  className="atlas-select"
                  value={p.modifiers.startingGold}
                  onChange={(e) => setMod('startingGold', Number(e.target.value))}
                >
                  <option value={45}>45 (база)</option>
                  <option value={100}>100 (бодро)</option>
                  <option value={200}>200 (изобилие)</option>
                </select>
              </label>
              <label className="atlas-field">
                <span>Чудеса природы</span>
                <select
                  className="atlas-select"
                  value={p.modifiers.naturalWonders}
                  onChange={(e) => setMod('naturalWonders', Number(e.target.value))}
                >
                  <option value={0}>Нет</option>
                  <option value={2}>2</option>
                  <option value={3}>3</option>
                  <option value={4}>4 (макс.)</option>
                </select>
              </label>
            </div>
            <div className="atlas-checks">
              <label><input type="checkbox" checked={p.modifiers.ruinsEnabled} onChange={(e) => setMod('ruinsEnabled', e.target.checked)} /> Руины</label>
              <label><input type="checkbox" checked={p.modifiers.extraScout} onChange={(e) => setMod('extraScout', e.target.checked)} /> +1 разведчик</label>
            </div>
            <h2>Условия победы</h2>
            <div className="atlas-checks">
              <label><input type="checkbox" checked={p.modifiers.victoryConquest} onChange={(e) => setMod('victoryConquest', e.target.checked)} /> Завоевание</label>
              <label><input type="checkbox" checked={p.modifiers.victoryScience} onChange={(e) => setMod('victoryScience', e.target.checked)} /> Наука</label>
              <label><input type="checkbox" checked={p.modifiers.victoryCulture} onChange={(e) => setMod('victoryCulture', e.target.checked)} /> Культура</label>
            </div>
            <p className="atlas-dossier-desc">Если к концу партии никто не победит, выиграет держава с наибольшим числом очков.</p>
          </div>}

          <div className="atlas-cta-row">
            <button
              type="button"
              className="atlas-btn wax"
              disabled={p.busy}
              onClick={() => p.onCreateRoom(true)}
            >
              <Icon name="play" size={16} /> Начать с ботами
            </button>
            <button
              type="button"
              className="atlas-btn maritime"
              disabled={p.busy}
              onClick={() => p.onCreateRoom(false)}
            >
              <Icon name="users" size={18}/> Комната для друзей
            </button>
          </div>

          {p.entryError && (
            <div className="atlas-error">
              <Icon name="alert" size={14} /> {p.entryError}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

interface LobbyProps {
  lobby: RoomLobbyInfo;
  mySeatId: string | null;
  inviteCode: string | null;
  connected: boolean;
  toast: string | null;
  onSelectNation: (n: NationId) => void;
  onConfig: (patch: {
    botCount?: number;
    maxTurns?: number;
    firstHalfSec?: number;
    seed?: string;
    modifiers?: Partial<GameModifiers>;
  }) => void;
  onToggleReady: (ready: boolean) => void;
  onStart: () => void;
  onLeave: () => void;
  onCopyLink: () => void;
}

export function CustomLobbyScreen(p: LobbyProps) {
  const isHost = p.mySeatId === p.lobby.hostSeatId;
  const lobbyMaxTurns = p.lobby.maxTurns ?? MAX_TURNS;
  const mods: GameModifiers = {
    mapType: p.lobby.modifiers?.mapType ?? 'continents',
    mapSize: p.lobby.modifiers?.mapSize ?? 'auto',
    waterLevel: p.lobby.modifiers?.waterLevel ?? 'normal',
    resourceDensity: p.lobby.modifiers?.resourceDensity ?? 'normal',
    naturalWonders: p.lobby.modifiers?.naturalWonders ?? 3,
    ruinsEnabled: p.lobby.modifiers?.ruinsEnabled ?? true,
    startingGold: p.lobby.modifiers?.startingGold ?? 45,
    extraScout: p.lobby.modifiers?.extraScout ?? false,
    botDifficulty: p.lobby.modifiers?.botDifficulty ?? 'normal',
    victoryScience: p.lobby.modifiers?.victoryScience ?? true,
    victoryCulture: p.lobby.modifiers?.victoryCulture ?? true,
    victoryConquest: p.lobby.modifiers?.victoryConquest ?? true,
  };
  const mySeat = p.lobby.seats.find((s) => s.id === p.mySeatId);

  return (
    <div className="atlas-page lobby">
      <div className="atlas-spread">
        <section className="atlas-folio">
          <div className="atlas-title-row">
            <h1>Комната {p.lobby.roomId}</h1>
            <span className="atlas-edition" style={{ color: p.connected ? 'var(--ok-bright)' : 'var(--amber)' }}>
              {p.connected ? 'В сети' : 'Подключение...'}
            </span>
          </div>

          <div className="atlas-invite-bar">
            <span className="tabular">
              Приглашение: <strong>{p.inviteCode ?? '—'}</strong> · Зерно: <strong>{p.lobby.seed}</strong>
            </span>
            <button type="button" className="atlas-btn secondary" onClick={p.onCopyLink}>
              <Icon name="copy" size={12} /> Копировать ссылку
            </button>
          </div>

          <table className="atlas-table">
            <thead>
              <tr><th>Участник</th><th>Держава</th><th>Тип</th><th>Статус</th></tr>
            </thead>
            <tbody>
              {p.lobby.seats.map((s) => {
                const nDef = NATION_BY_ID[s.nation as NationId];
                return (
                  <tr key={s.id} className={s.id===p.mySeatId ? 'self-seat' : undefined}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        {s.displayName}{s.id === p.mySeatId && ' (вы)'}
                        {s.id === p.lobby.hostSeatId && <Icon name="crown" size={13} style={{ color: 'var(--gold-bright)' }} />}
                      </span>
                    </td>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {nDef && (
                          <span className="atlas-seal sm" style={{ background: nDef.color, borderColor: nDef.secondaryColor }}>
                            <NationCrest nation={nDef.id} color="#f8f2e4" size={13} />
                          </span>
                        )}
                        {nDef?.name ?? s.nation}
                      </span>
                    </td>
                    <td>{s.controller === 'bot' ? 'Бот' : 'Игрок'}</td>
                    <td>{s.ready ? <strong style={{ color: 'var(--ok-bright)' }}>Готов</strong> : 'Ожидает'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="atlas-section-head"><span>Ваша держава</span></div>
          <div className="atlas-nation-grid">
            {NATIONS.map((n) => {
              const takenByOther = p.lobby.seats.some((s) => s.id !== p.mySeatId && s.controller === 'human' && s.nation === n.id);
              const mine = mySeat?.nation === n.id;
              return (
                <button
                  key={n.id}
                  type="button"
                  aria-pressed={mine}
                  disabled={takenByOther}
                  className={`atlas-nation-btn ${mine ? 'selected' : ''}`}
                  onClick={() => p.onSelectNation(n.id)}
                >
                  <span className="atlas-seal" style={{ background: n.color, borderColor: n.secondaryColor }}>
                    <NationCrest nation={n.id} color="#f8f2e4" size={15} />
                  </span>
                  <span className="atlas-nation-name">{n.name}</span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="atlas-folio atlas-folio-map">
          <div className="atlas-section-head">
            <span>Карта: {MAP_TYPES.find((m) => m.id === mods.mapType)?.name ?? mods.mapType}</span>
            {isHost && (
              <button
                type="button"
                className="atlas-link-btn"
                onClick={() => {
                  p.onConfig({ seed: makeSeedCode() });
                  sfx.click();
                }}
              >
                <Icon name="compass" size={13} /> Новое зерно
              </button>
            )}
          </div>

          <WorldArt kind={mods.mapType} flag={NATION_BY_ID[mySeat?.nation as NationId]?.color ?? '#96dfcf'}/>
          {(() => {
            const mt = MAP_TYPES.find((m) => m.id === mods.mapType);
            return mt ? <div className="atlas-dossier-desc">{mt.description}</div> : null;
          })()}

          {isHost ? (
            <div className="atlas-mods-panel">
              <div className="atlas-field">
                <span>Тип карты</span>
                <div className="atlas-maptype-grid">
                  {MAP_TYPES.map((mt) => (
                    <button
                      key={mt.id}
                      type="button"
                      aria-pressed={mods.mapType === mt.id}
                      className={`atlas-pill ${mods.mapType === mt.id ? 'active' : ''}`}
                      onClick={() => p.onConfig({ modifiers: { mapType: mt.id } })}
                    >
                      <svg className="map-cut" viewBox="0 0 44 24" aria-hidden="true">
                        <path d={reliefs[mt.id]} fill="currentColor" fillRule="evenodd"/>
                      </svg>
                      {mt.name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="atlas-mods-row">
                <label className="atlas-field">
                  <span>Боты</span>
                  <select className="atlas-select" value={p.lobby.seats.filter((s) => s.controller === 'bot').length} onChange={(e) => p.onConfig({ botCount: Number(e.target.value) })}>
                    {[0, 1, 2, 3, 4, 5, 6, 7].map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </label>
                <label className="atlas-field">
                  <span>Ходов</span>
                  <select className="atlas-select" value={lobbyMaxTurns} onChange={(e) => p.onConfig({ maxTurns: Number(e.target.value) })}>
                    {TURN_PRESETS.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </label>
                <label className="atlas-field">
                  <span>Таймер (с)</span>
                  <input className="atlas-input" type="number" min={15} max={300} value={p.lobby.firstHalfSec} onChange={(e) => p.onConfig({ firstHalfSec: Number(e.target.value) })} />
                </label>
              </div>
              <div className="atlas-mods-row">
                <label className="atlas-field">
                  <span>Сложность ИИ</span>
                  <select className="atlas-select" value={mods.botDifficulty} onChange={(e) => p.onConfig({ modifiers: { botDifficulty: e.target.value as GameModifiers['botDifficulty'] } })}>
                    {BOT_DIFFICULTIES.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </label>
                <label className="atlas-field">
                  <span>Вода</span>
                  <select className="atlas-select" value={mods.waterLevel} onChange={(e) => p.onConfig({ modifiers: { waterLevel: e.target.value as GameModifiers['waterLevel'] } })}>
                    {WATER_LEVELS.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </label>
                <label className="atlas-field">
                  <span>Ресурсы</span>
                  <select className="atlas-select" value={mods.resourceDensity} onChange={(e) => p.onConfig({ modifiers: { resourceDensity: e.target.value as GameModifiers['resourceDensity'] } })}>
                    {RESOURCE_DENSITIES.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                </label>
              </div>
              <div className="atlas-checks">
                <label><input type="checkbox" checked={mods.ruinsEnabled} onChange={(e) => p.onConfig({ modifiers: { ruinsEnabled: e.target.checked } })} /> Руины</label>
                <label><input type="checkbox" checked={mods.extraScout} onChange={(e) => p.onConfig({ modifiers: { extraScout: e.target.checked } })} /> +1 разведчик</label>
                <label><input type="checkbox" checked={mods.victoryConquest} onChange={(e) => p.onConfig({ modifiers: { victoryConquest: e.target.checked } })} /> Завоевание</label>
                <label><input type="checkbox" checked={mods.victoryScience} onChange={(e) => p.onConfig({ modifiers: { victoryScience: e.target.checked } })} /> Наука</label>
                <label><input type="checkbox" checked={mods.victoryCulture} onChange={(e) => p.onConfig({ modifiers: { victoryCulture: e.target.checked } })} /> Культура</label>
              </div>
            </div>
          ) : (
            <div className="atlas-mods-panel">
              <div className="atlas-dossier-desc">
                Ходов: <strong>{lobbyMaxTurns}</strong> · Таймер: <strong>{p.lobby.firstHalfSec} с</strong> · Сложность ИИ: <strong>{BOT_DIFFICULTIES.find((d) => d.id === mods.botDifficulty)?.name}</strong> · Стартовое золото: <strong>{mods.startingGold}</strong> · Чудеса природы: <strong>{mods.naturalWonders}</strong>
              </div>
            </div>
          )}

          <div className="atlas-cta-row" style={{ justifyContent: 'space-between' }}>
            <button type="button" className="atlas-btn secondary" onClick={p.onLeave}>Выйти</button>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="atlas-btn maritime" onClick={() => p.onToggleReady(!mySeat?.ready)}>
                {mySeat?.ready ? 'Снять готовность' : 'Я готов'}
              </button>
              {isHost && (
                <button type="button" className="atlas-btn wax" onClick={p.onStart}>
                  <Icon name="play" size={15} /> Начать матч
                </button>
              )}
            </div>
          </div>

          {p.toast && <div className="atlas-toast">{p.toast}</div>}
        </section>
      </div>
    </div>
  );
}
