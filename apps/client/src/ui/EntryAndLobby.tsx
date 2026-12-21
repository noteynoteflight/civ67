import { useEffect, useState } from 'react';
import {
  BOT_DIFFICULTIES,
  MAP_SIZE_PRESETS,
  MAP_TYPES,
  MAX_TURNS,
  NATIONS,
  NATION_BY_ID,
  RESOURCE_DENSITIES,
  WATER_LEVELS,
  type NationId,
} from '@veka/content';
import type { GameModifiers, MapPreviewResponse, RoomLobbyInfo } from '@veka/protocol';
import { sfx } from '../audio/sfx';
import { Icon, NationCrest } from './Icons';
import { MapPreviewCanvas } from './MapPreviewCanvas';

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

function makeSeedCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)]!;
  return out;
}

function useMapPreview(seed: string, playerCount: number, modifiers: GameModifiers) {
  const [preview, setPreview] = useState<MapPreviewResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch('/api/preview-map', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ seed, playerCount, modifiers }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as MapPreviewResponse;
        if (alive) setPreview(data);
      } catch {
        // Ignore transient preview errors while offline
      } finally {
        if (alive) setLoading(false);
      }
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [
    seed,
    playerCount,
    modifiers.mapType,
    modifiers.mapSize,
    modifiers.waterLevel,
    modifiers.resourceDensity,
    modifiers.naturalWonders,
    modifiers.ruinsEnabled,
  ]);

  return { preview, loading };
}

export function EntryFolioScreen(p: EntryProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const activeNation = NATION_BY_ID[p.pickedNation];
  const { preview, loading } = useMapPreview(p.seed, p.botCount + 1, p.modifiers);
  const setMod = <K extends keyof GameModifiers>(k: K, v: GameModifiers[K]) => {
    p.setModifiers({ ...p.modifiers, [k]: v });
    sfx.click();
  };

  return (
    <div className="atlas-page">
      <svg className="atlas-compass-watermark" viewBox="0 0 240 240" aria-hidden="true">
        <circle cx="120" cy="120" r="106" fill="none" stroke="currentColor" strokeWidth="1" />
        <circle cx="120" cy="120" r="88" fill="none" stroke="currentColor" strokeWidth="0.7" strokeDasharray="3 5" />
        <circle cx="120" cy="120" r="14" fill="none" stroke="currentColor" strokeWidth="1" />
        <path d="M120 8 L131 109 L232 120 L131 131 L120 232 L109 131 L8 120 L109 109 Z" fill="none" stroke="currentColor" strokeWidth="1" />
        <path d="M120 34 L126 114 L206 120 L126 126 L120 206 L114 126 L34 120 L114 114 Z" fill="currentColor" opacity="0.1" />
      </svg>

      <div className="atlas-spread">
        {/* LEFT FOLIO: Masthead, ruler name, 16 nations, spotlight dossier */}
        <section className="atlas-folio">
          <header className="atlas-masthead">
            <div className="atlas-title-row">
              <h1>ВЕКА</h1>
              <span className="atlas-edition">Одновременная 4X-стратегия</span>
            </div>
            <p className="atlas-lead">
              От первых поселений до космической эпохи. {NATIONS.length} держав с уникальными бонусами, отрядами и постройками.
            </p>
          </header>

          <div className="atlas-row-inline">
            <label className="atlas-field" style={{ flex: 1 }}>
              <span>Имя правителя</span>
              <input
                className="atlas-input"
                value={p.playerName}
                onChange={(e) => p.setPlayerName(e.target.value)}
                maxLength={24}
              />
            </label>
            <div className="atlas-field" style={{ minWidth: 180 }}>
              <span>Темп (ходов)</span>
              <div className="atlas-pills">
                {[60, 90, 120, 200].map((v) => (
                  <button
                    key={v}
                    type="button"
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
            <span>Держава ({NATIONS.length})</span>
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
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap', fontSize: 11, color: '#5c4b34' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <span style={{ width: 10, height: 10, borderRadius: 2, background: activeNation.color, border: '1px solid #3d3122' }} />
                    <span style={{ width: 10, height: 10, borderRadius: 2, background: activeNation.secondaryColor, border: '1px solid #3d3122' }} />
                  </span>
                  <span>Города: {activeNation.capitalNames.slice(0, 4).join(', ')}</span>
                </div>
              </div>
            </div>
          )}

          <div className="atlas-join-strip">
            <span className="atlas-join-label">Войти по коду</span>
            <input
              className="atlas-input"
              style={{ width: 112 }}
              placeholder="Комната"
              value={p.joinRoomId}
              onChange={(e) => p.setJoinRoomId(e.target.value.toUpperCase())}
            />
            <input
              className="atlas-input"
              style={{ flex: 1, minWidth: 120 }}
              placeholder="Инвайт-код"
              value={p.joinInvite}
              onChange={(e) => p.setJoinInvite(e.target.value.toUpperCase())}
            />
            <button type="button" className="atlas-btn secondary" disabled={p.busy} onClick={p.onJoinExisting}>
              Войти
            </button>
          </div>
        </section>

        {/* RIGHT FOLIO: Live map preview, map generator, modifiers & primary CTAs */}
        <section className="atlas-folio atlas-folio-map">
          <div className="atlas-section-head">
            <span>Предпросмотр мира</span>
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
                title="Случайная карта"
                onClick={() => {
                  p.setSeed(makeSeedCode());
                  sfx.click();
                }}
              >
                <Icon name="compass" size={15} />
              </button>
            </div>
          </div>

          <MapPreviewCanvas preview={preview} loading={loading} height={172} />

          {preview && (
            <div className="atlas-map-stats tabular">
              <span>Суша <strong>{preview.stats.landPct}%</strong></span>
              <span>Горы <strong>{preview.stats.mountains}</strong></span>
              <span>Ресурсы <strong>{preview.stats.resources}</strong></span>
              <span>Чудеса <strong>{preview.stats.wonders}</strong></span>
              <span>Мин. дист. <strong>{preview.stats.minStartDist}</strong></span>
            </div>
          )}

          <div className="atlas-field">
            <span>Тип карты</span>
            <div className="atlas-maptype-grid">
              {MAP_TYPES.map((mt) => (
                <button
                  key={mt.id}
                  type="button"
                  title={mt.description}
                  className={`atlas-pill ${p.modifiers.mapType === mt.id ? 'active' : ''}`}
                  onClick={() => setMod('mapType', mt.id)}
                >
                  {mt.name}
                </button>
              ))}
            </div>
          </div>

          <div className="atlas-row-inline">
            <div className="atlas-field" style={{ flex: 1 }}>
              <span>Соперников-ботов: <strong className="tabular">{p.botCount}</strong></span>
              <input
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
                value={p.modifiers.botDifficulty}
                onChange={(e) => setMod('botDifficulty', e.target.value as GameModifiers['botDifficulty'])}
              >
                {BOT_DIFFICULTIES.map((d) => (
                  <option key={d.id} value={d.id}>{d.name} — {d.hint}</option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="button"
            className="atlas-link-btn"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => setShowAdvanced((s) => !s)}
          >
            <Icon name="settings" size={13} />
            <span>{showAdvanced ? 'Скрыть модификаторы правил' : 'Настроить карту и модификаторы'}</span>
          </button>

          {showAdvanced && (
            <div className="atlas-mods-panel">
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
                <label><input type="checkbox" checked={p.modifiers.victoryConquest} onChange={(e) => setMod('victoryConquest', e.target.checked)} /> Завоевание</label>
                <label><input type="checkbox" checked={p.modifiers.victoryScience} onChange={(e) => setMod('victoryScience', e.target.checked)} /> Наука</label>
                <label><input type="checkbox" checked={p.modifiers.victoryCulture} onChange={(e) => setMod('victoryCulture', e.target.checked)} /> Культура</label>
              </div>
            </div>
          )}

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
              Комната для друзей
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
  const { preview, loading } = useMapPreview(p.lobby.seed, Math.max(2, p.lobby.seats.length), mods);
  const mySeat = p.lobby.seats.find((s) => s.id === p.mySeatId);

  return (
    <div className="atlas-page">
      <div className="atlas-spread">
        <section className="atlas-folio">
          <div className="atlas-title-row">
            <h1 style={{ fontSize: 38 }}>Комната {p.lobby.roomId}</h1>
            <span className="atlas-edition" style={{ color: p.connected ? '#2e6b3d' : '#9c5c19' }}>
              {p.connected ? 'В сети' : 'Подключение...'}
            </span>
          </div>

          <div className="atlas-invite-bar">
            <span className="tabular">
              Приглашение: <strong>{p.inviteCode ?? '—'}</strong> · Зерно: <strong>{p.lobby.seed}</strong>
            </span>
            <button type="button" className="atlas-btn secondary" style={{ minHeight: 30, padding: '3px 10px', fontSize: 12 }} onClick={p.onCopyLink}>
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
                  <tr key={s.id}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        {s.displayName}
                        {s.id === p.lobby.hostSeatId && <Icon name="crown" size={13} style={{ color: '#8f2c22' }} />}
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
                    <td>{s.ready ? <strong style={{ color: '#2e6b3d' }}>Готов</strong> : 'Ожидает'}</td>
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

          <MapPreviewCanvas preview={preview} loading={loading} height={210} />

          {preview && (
            <div className="atlas-map-stats tabular">
              <span>Суша <strong>{preview.stats.landPct}%</strong></span>
              <span>Горы <strong>{preview.stats.mountains}</strong></span>
              <span>Ресурсы <strong>{preview.stats.resources}</strong></span>
              <span>Чудеса <strong>{preview.stats.wonders}</strong></span>
              <span>Мин. дист. <strong>{preview.stats.minStartDist}</strong></span>
            </div>
          )}

          {isHost ? (
            <div className="atlas-mods-panel">
              <div className="atlas-field">
                <span>Тип карты</span>
                <div className="atlas-maptype-grid">
                  {MAP_TYPES.map((mt) => (
                    <button
                      key={mt.id}
                      type="button"
                      className={`atlas-pill ${mods.mapType === mt.id ? 'active' : ''}`}
                      onClick={() => p.onConfig({ modifiers: { mapType: mt.id } })}
                    >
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
                    <option value={60}>60</option>
                    <option value={90}>90</option>
                    <option value={120}>120</option>
                    <option value={200}>200</option>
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
