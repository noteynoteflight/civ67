import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BUY_TILE_COST,
  CITY_PROFILES,
  DISCOUNTED_IMPROVEMENT_COST,
  IMPROVEMENTS,
  IMPROVEMENT_COST,
  MAX_TURNS,
  NATIONS,
  NATION_BY_ID,
  PROMOTIONS,
  RESOURCES,
  ROAD_COST,
  ROME_ROAD_COST,
  TECH_BY_ID,
  TERRAINS,
  UNIT_TYPES,
  formatGameYear,
  type CityProfileId,
  type NationId,
  type PromotionId,
  type ResourceId,
  type TechId,
  type TerrainId,
} from '@veka/content';
import type { Command, Coord, PlayerView, RoomLobbyInfo, ServerWsMessage } from '@veka/protocol';
import { sfx } from './audio/sfx';
import { HexMapCanvas, type CameraState, type MapLayers, type MapPulse } from './map/HexMapCanvas';
import { Minimap } from './map/Minimap';
import { axialToPixel, getCityEnemiesInRange, hexDist, previewCombatForecast, tileKey } from './map/hexMath';
import { VekaWsClient } from './network/wsClient';
import { GameModals, type ModalId } from './ui/GameModals';

interface NotifItem {
  id: string;
  text: string;
  kind: string;
  coord?: Coord;
}

const STORAGE_TOKEN = 'veka_session_token';
const STORAGE_ROOM = 'veka_room_id';
const STORAGE_INVITE = 'veka_invite_code';

export function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(STORAGE_TOKEN));
  const [roomId, setRoomId] = useState<string | null>(() => localStorage.getItem(STORAGE_ROOM));
  const [inviteCode, setInviteCode] = useState<string | null>(() => localStorage.getItem(STORAGE_INVITE));
  const [mySeatId, setMySeatId] = useState<string | null>(null);
  const [lobby, setLobby] = useState<RoomLobbyInfo | null>(null);
  const [view, setView] = useState<PlayerView | null>(null);
  const [connected, setConnected] = useState(false);

  // Entry form state
  const [playerName, setPlayerName] = useState('Игрок');
  const [pickedNation, setPickedNation] = useState<NationId>('rome');
  const [botCount, setBotCount] = useState(3);
  const [maxTurns, setMaxTurns] = useState<number>(MAX_TURNS);
  const [joinRoomId, setJoinRoomId] = useState(() => new URLSearchParams(window.location.search).get('room') ?? '');
  const [joinInvite, setJoinInvite] = useState(() => new URLSearchParams(window.location.search).get('invite') ?? '');
  const [busy, setBusy] = useState(false);
  const [entryError, setEntryError] = useState<string | null>(null);

  // HUD & selection state
  const [selectedTile, setSelectedTile] = useState<Coord | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [selectedCityId, setSelectedCityId] = useState<string | null>(null);
  const [hoveredTile, setHoveredTile] = useState<Coord | null>(null);
  const [cityShotMode, setCityShotMode] = useState(false);
  const [focusPulse, setFocusPulse] = useState<MapPulse | null>(null);
  const [notifications, setNotifications] = useState<NotifItem[]>([]);
  const [disbandConfirmId, setDisbandConfirmId] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalId>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [hudScale, setHudScale] = useState(1);
  const [layers, setLayers] = useState<MapLayers>({ borders: true, resources: true, yields: false, threats: true });
  const [camera, setCamera] = useState<CameraState>({ x: 0, y: 0, zoom: 1 });
  const [viewportSize, setViewportSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [nowTick, setNowTick] = useState(() => Date.now());

  const wsRef = useRef<VekaWsClient | null>(null);
  const cmdCounterRef = useRef(1);
  const pulseCounterRef = useRef(1);
  const centeredOnceRef = useRef(false);
  const lastTurnRef = useRef<number>(0);
  const seenFeedIdsRef = useRef<Set<string>>(new Set());
  const feedSeededRef = useRef(false);

  const showToast = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((cur) => (cur === text ? null : cur)), 2600);
  }, []);

  useEffect(() => {
    sfx.enabled = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);

  // Connect WebSocket when token exists
  useEffect(() => {
    if (!token) {
      wsRef.current?.close();
      wsRef.current = null;
      return;
    }

    const client = new VekaWsClient(
      token,
      (msg: ServerWsMessage) => {
        if (msg.kind === 'LOBBY') {
          setLobby(msg.lobby);
          setMySeatId(msg.mySeatId);
        } else if (msg.kind === 'SNAPSHOT' || msg.kind === 'PATCH') {
          setView(msg.view);
          setMySeatId(msg.view.mySeatId);
          setLobby(null);
          if (!centeredOnceRef.current) {
            const cap = msg.view.cities.find((c) => c.isCapital) ?? msg.view.cities[0];
            if (cap) {
              const p = axialToPixel(cap.q, cap.r);
              setCamera({ x: p.x, y: p.y, zoom: 1.05 });
              centeredOnceRef.current = true;
            }
          }
          if (msg.kind === 'PATCH' && feedSeededRef.current) {
            const added: NotifItem[] = [];
            for (const ev of msg.view.feed) {
              if (seenFeedIdsRef.current.has(ev.id)) continue;
              const low = ev.text.toLowerCase();
              if (low.includes('руин')) sfx.ruins();
              else if (low.includes('золотой век')) sfx.goldenAge();
              else if (low.includes('обстрелял')) sfx.cityShot();
              else if (low.includes('куплено') || low.includes('нанят') || low.includes('построил')) sfx.build();
              else if (low.includes('вырос') || low.includes('исследова')) sfx.notify();
              if (ev.kind === 'combat' || ev.kind === 'city' || ev.kind === 'wonder' || ev.kind === 'victory' || ev.kind === 'diplomacy' || ev.kind === 'great_person') {
                added.push({
                  id: ev.id,
                  text: ev.text,
                  kind: ev.kind,
                  ...(ev.coord ? { coord: ev.coord } : {}),
                });
              }
            }
            if (added.length > 0) {
              setNotifications((prev) => [...added.reverse(), ...prev].slice(0, 4));
            }
          }
          for (const ev of msg.view.feed) seenFeedIdsRef.current.add(ev.id);
          feedSeededRef.current = true;

          if (lastTurnRef.current > 0 && msg.view.turn > lastTurnRef.current) {
            sfx.turn();
          }
          if (msg.view.phase === 'ended' && lastTurnRef.current > 0 && msg.view.result) {
            sfx.victory();
          }
          lastTurnRef.current = msg.view.turn;
        } else if (msg.kind === 'RECEIPT') {
          if (!msg.receipt.ok) {
            sfx.error();
            showToast(msg.receipt.message ?? msg.receipt.error ?? 'Команда отклонена');
          }
        } else if (msg.kind === 'ERROR') {
          if (msg.code === 'UNAUTHORIZED') {
            localStorage.removeItem(STORAGE_TOKEN);
            setToken(null);
            setView(null);
            setLobby(null);
          } else {
            sfx.error();
            showToast(msg.message);
          }
        } else if (msg.kind === 'REPLACED') {
          showToast(msg.message);
        }
      },
      (isConn) => setConnected(isConn),
    );
    wsRef.current = client;
    return () => {
      client.close();
      wsRef.current = null;
    };
  }, [token, showToast]);

  const sendCommand = useCallback(
    (partial: Omit<Command, 'id' | 'turn'>) => {
      if (!view || !wsRef.current) return;
      const cmd = {
        ...partial,
        id: `c-${Date.now()}-${cmdCounterRef.current++}`,
        turn: view.turn,
      } as Command;
      wsRef.current.send({ kind: 'COMMAND', command: cmd });
    },
    [view],
  );

  const createRoom = async (quickStart: boolean) => {
    setBusy(true);
    setEntryError(null);
    try {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: playerName || 'Игрок',
          nation: pickedNation,
          botCount,
          maxTurns,
          quickStart,
        }),
      });
      const rawText = await res.text();
      let data: Record<string, any> = {};
      try { data = JSON.parse(rawText); } catch { /* non-json error */ }
      if (!res.ok) throw new Error(data.error ?? `Ошибка сервера (${res.status})`);
      localStorage.setItem(STORAGE_TOKEN, data.resumeToken);
      localStorage.setItem(STORAGE_ROOM, data.roomId);
      localStorage.setItem(STORAGE_INVITE, data.inviteCode);
      centeredOnceRef.current = false;
      feedSeededRef.current = false;
      seenFeedIdsRef.current.clear();
      setRoomId(data.roomId);
      setInviteCode(data.inviteCode);
      setLobby(data.lobby);
      setMySeatId(data.seatId);
      setToken(data.resumeToken);
      sfx.click();
    } catch (err) {
      setEntryError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const joinExisting = async () => {
    if (!joinRoomId.trim()) {
      setEntryError('Введите код комнаты');
      return;
    }
    setBusy(true);
    setEntryError(null);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(joinRoomId.trim())}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: playerName || 'Игрок',
          nation: pickedNation,
          inviteCode: joinInvite.trim() || undefined,
        }),
      });
      const rawText = await res.text();
      let data: Record<string, any> = {};
      try { data = JSON.parse(rawText); } catch { /* non-json error */ }
      if (!res.ok) throw new Error(data.error ?? `Не удалось войти (${res.status})`);
      localStorage.setItem(STORAGE_TOKEN, data.resumeToken);
      localStorage.setItem(STORAGE_ROOM, data.roomId);
      centeredOnceRef.current = false;
      setRoomId(data.roomId);
      setLobby(data.lobby);
      setMySeatId(data.seatId);
      setToken(data.resumeToken);
      sfx.click();
    } catch (err) {
      setEntryError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const leaveRoom = () => {
    wsRef.current?.close();
    localStorage.removeItem(STORAGE_TOKEN);
    localStorage.removeItem(STORAGE_ROOM);
    localStorage.removeItem(STORAGE_INVITE);
    setToken(null);
    setRoomId(null);
    setInviteCode(null);
    setView(null);
    setLobby(null);
    setModal(null);
    centeredOnceRef.current = false;
  };

  const tileMap = useMemo(() => {
    const m = new Map<string, PlayerView['tiles'][number]>();
    if (view) {
      for (const t of view.tiles) m.set(tileKey(t.q, t.r), t);
    }
    return m;
  }, [view]);

  const selectedUnit = useMemo(
    () => (view && selectedUnitId ? view.units.find((u) => u.id === selectedUnitId) ?? null : null),
    [view, selectedUnitId],
  );

  const selectedCity = useMemo(
    () => (view && selectedCityId ? view.cities.find((c) => c.id === selectedCityId) ?? null : null),
    [view, selectedCityId],
  );

  const selectedTileObj = useMemo(
    () => (selectedTile ? tileMap.get(tileKey(selectedTile[0], selectedTile[1])) ?? null : null),
    [selectedTile, tileMap],
  );

  const forecast = useMemo(() => {
    if (!view || !selectedUnit || selectedUnit.owner !== view.mySeatId || !hoveredTile) return null;
    const enemyUnit = view.units.find((u) => u.q === hoveredTile[0] && u.r === hoveredTile[1] && u.owner !== view.mySeatId);
    if (enemyUnit) {
      return previewCombatForecast(view, tileMap, selectedUnit, 'unit', enemyUnit.id);
    }
    const tile = tileMap.get(tileKey(hoveredTile[0], hoveredTile[1]));
    if (tile?.city && tile.city.owner !== view.mySeatId) {
      return previewCombatForecast(view, tileMap, selectedUnit, 'city', tile.city.id);
    }
    return null;
  }, [view, selectedUnit, hoveredTile, tileMap]);

  const jumpToCoord = useCallback((coord: Coord, pulseColor = '#f5d47a') => {
    const p = axialToPixel(coord[0], coord[1]);
    setCamera((c) => ({ ...c, x: p.x, y: p.y }));
    setFocusPulse({ id: pulseCounterRef.current++, coord, color: pulseColor });
  }, []);

  const hoveredTileObj = useMemo(
    () => (hoveredTile ? tileMap.get(tileKey(hoveredTile[0], hoveredTile[1])) ?? null : null),
    [hoveredTile, tileMap],
  );

  const cycleFreeUnit = useCallback(() => {
    if (!view) return;
    const free = view.units.filter(
      (u) => u.owner === view.mySeatId && !u.skipped && !u.fortified && !u.autoExplore && u.moves > 0,
    );
    if (free.length === 0) {
      showToast('Все отряды сходили');
      return;
    }
    const curIdx = free.findIndex((u) => u.id === selectedUnitId);
    const next = free[(curIdx + 1) % free.length]!;
    setSelectedUnitId(next.id);
    setSelectedCityId(null);
    setCityShotMode(false);
    setSelectedTile([next.q, next.r]);
    setDisbandConfirmId(null);
    jumpToCoord([next.q, next.r], '#5ee07a');
    sfx.click();
  }, [view, selectedUnitId, jumpToCoord, showToast]);

  const jumpToPromotableUnit = useCallback(() => {
    if (!view) return;
    const u = view.units.find((x) => x.owner === view.mySeatId && x.promotionsReady > 0);
    if (!u) return;
    setSelectedUnitId(u.id);
    setSelectedCityId(null);
    setCityShotMode(false);
    setSelectedTile([u.q, u.r]);
    setDisbandConfirmId(null);
    jumpToCoord([u.q, u.r], '#f5c84c');
    sfx.click();
  }, [view, jumpToCoord]);

  // Keyboard shortcuts per docs/client.md, docs/HUD.md & Civ V conventions
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!view) return;
      const lower = e.key.toLowerCase();

      if (e.key === 'Escape') {
        if (modal) setModal(null);
        else if (cityShotMode) setCityShotMode(false);
        else {
          setSelectedUnitId(null);
          setSelectedCityId(null);
          setSelectedTile(null);
          setDisbandConfirmId(null);
        }
      } else if (e.key === 'Tab') {
        e.preventDefault();
        cycleFreeUnit();
      } else if (e.key === 'Enter' && view.phase === 'active' && !modal) {
        e.preventDefault();
        sendCommand({ type: 'READY', value: !view.self.ready } as Omit<Command, 'id' | 'turn'>);
        sfx.click();
      } else if (e.key === ' ') {
        e.preventDefault();
        if (selectedUnit) jumpToCoord([selectedUnit.q, selectedUnit.r]);
        else if (selectedCity) jumpToCoord([selectedCity.q, selectedCity.r]);
        else if (view.cities[0]) jumpToCoord([view.cities[0].q, view.cities[0].r]);
      } else if (!modal && selectedUnit && selectedUnit.owner === view.mySeatId && view.phase === 'active') {
        if ((lower === 'f' || lower === 'h') && !selectedUnit.civilian) {
          e.preventDefault();
          sfx.fortify();
          sendCommand({ type: 'FORTIFY', unit: selectedUnit.id, revision: selectedUnit.revision } as Omit<Command, 'id' | 'turn'>);
          if (lower === 'h') showToast('Отряд укреплён для ускоренного лечения');
        } else if (lower === 'e') {
          e.preventDefault();
          sfx.click();
          sendCommand({
            type: 'AUTO_EXPLORE',
            unit: selectedUnit.id,
            revision: selectedUnit.revision,
            enabled: !selectedUnit.autoExplore,
          } as Omit<Command, 'id' | 'turn'>);
        } else if (lower === 'b' && selectedUnit.type === 'settler') {
          e.preventDefault();
          sfx.found();
          sendCommand({ type: 'FOUND', unit: selectedUnit.id, revision: selectedUnit.revision } as Omit<Command, 'id' | 'turn'>);
        } else if (lower === 's' && selectedUnit.moves > 0) {
          e.preventDefault();
          sfx.click();
          sendCommand({ type: 'SKIP', unit: selectedUnit.id, revision: selectedUnit.revision } as Omit<Command, 'id' | 'turn'>);
        } else if (lower === 'u') {
          const opts = UNIT_TYPES[selectedUnit.type as keyof typeof UNIT_TYPES]?.upgradesTo.filter((ut) => {
            const def = UNIT_TYPES[ut];
            return !def.tech || view.self.techs.includes(def.tech);
          }) ?? [];
          if (opts[0]) {
            e.preventDefault();
            sfx.coin();
            sendCommand({
              type: 'UPGRADE',
              unit: selectedUnit.id,
              revision: selectedUnit.revision,
              targetType: opts[0],
            } as Omit<Command, 'id' | 'turn'>);
          }
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, modal, cityShotMode, selectedUnit, selectedCity, cycleFreeUnit, sendCommand, jumpToCoord, showToast]);

  const fireCityShot = useCallback(
    (cityId: string, targetUnitId: string, targetRevision: number) => {
      sfx.cityShot();
      sendCommand({
        type: 'CITY_SHOT',
        city: cityId,
        targetUnit: targetUnitId,
        targetRevision,
      } as Omit<Command, 'id' | 'turn'>);
      setCityShotMode(false);
    },
    [sendCommand],
  );

  const handleTileClick = (coord: Coord) => {
    if (!view) return;
    const t = tileMap.get(tileKey(coord[0], coord[1]));
    if (!t || t.state === 'hidden') return;

    // Interactive city ranged attack targeting mode!
    if (cityShotMode && selectedCity) {
      const enemies = getCityEnemiesInRange(view, selectedCity);
      const target = enemies.find((u) => u.q === coord[0] && u.r === coord[1]);
      if (target) {
        fireCityShot(selectedCity.id, target.id, target.revision);
        return;
      }
      setCityShotMode(false);
      showToast('Прицел города отменён');
      return;
    }

    const unitsHere = view.units.filter((u) => u.q === coord[0] && u.r === coord[1]);
    const myUnits = unitsHere.filter((u) => u.owner === view.mySeatId);
    const ownCity = view.cities.find((c) => c.q === coord[0] && c.r === coord[1]);

    sfx.click();
    setSelectedTile(coord);
    setDisbandConfirmId(null);
    setCityShotMode(false);

    if (myUnits.length > 0) {
      const curIdx = myUnits.findIndex((u) => u.id === selectedUnitId);
      if (curIdx >= 0 && curIdx + 1 < myUnits.length) {
        setSelectedUnitId(myUnits[curIdx + 1]!.id);
        setSelectedCityId(null);
      } else if (curIdx >= 0 && ownCity) {
        setSelectedUnitId(null);
        setSelectedCityId(ownCity.id);
      } else {
        setSelectedUnitId(myUnits[0]!.id);
        setSelectedCityId(null);
      }
    } else if (ownCity) {
      setSelectedCityId(ownCity.id);
      setSelectedUnitId(null);
    } else {
      setSelectedUnitId(null);
      setSelectedCityId(null);
    }
  };

  const handleTileRightClick = (coord: Coord) => {
    if (!view) return;
    if (view.self.ready) {
      showToast('Снимите «Готов», чтобы отдавать приказы');
      return;
    }

    // Allow direct right-click city shot on enemy within range 2 when a city is selected!
    if (selectedCity && !selectedUnit) {
      const enemies = getCityEnemiesInRange(view, selectedCity);
      const target = enemies.find((u) => u.q === coord[0] && u.r === coord[1]);
      if (target && selectedCity.canShoot) {
        fireCityShot(selectedCity.id, target.id, target.revision);
      } else if (cityShotMode) {
        setCityShotMode(false);
      }
      return;
    }

    if (!selectedUnit || selectedUnit.owner !== view.mySeatId) return;

    const enemyUnit = view.units.find((u) => u.q === coord[0] && u.r === coord[1] && u.owner !== view.mySeatId);
    const targetTile = tileMap.get(tileKey(coord[0], coord[1]));
    const enemyCity = targetTile?.city && targetTile.city.owner !== view.mySeatId ? targetTile.city : null;

    if (enemyUnit && !selectedUnit.civilian) {
      const f = previewCombatForecast(view, tileMap, selectedUnit, 'unit', enemyUnit.id);
      if (f?.reason === 'Нужна война') {
        showToast('Сначала объявите войну в окне Дипломатии');
        return;
      }
      if (selectedUnit.ranged > 0) sfx.ranged();
      else sfx.attack();
      sendCommand({
        type: 'ATTACK',
        unit: selectedUnit.id,
        revision: selectedUnit.revision,
        targetKind: 'unit',
        targetId: enemyUnit.id,
        targetRevision: enemyUnit.revision,
      } as Omit<Command, 'id' | 'turn'>);
      return;
    }

    if (enemyCity && !selectedUnit.civilian && hexDist([selectedUnit.q, selectedUnit.r], coord) <= Math.max(1, selectedUnit.range)) {
      if (selectedUnit.ranged > 0) sfx.ranged();
      else sfx.attack();
      sendCommand({
        type: 'ATTACK',
        unit: selectedUnit.id,
        revision: selectedUnit.revision,
        targetKind: 'city',
        targetId: enemyCity.id,
        targetRevision: 0,
      } as Omit<Command, 'id' | 'turn'>);
      return;
    }

    const dist = hexDist([selectedUnit.q, selectedUnit.r], coord);
    if (dist === 1) {
      sfx.move();
      sendCommand({
        type: 'MOVE',
        unit: selectedUnit.id,
        revision: selectedUnit.revision,
        to: coord,
      } as Omit<Command, 'id' | 'turn'>);
      setSelectedTile(coord);
    } else if (dist > 1) {
      sfx.move();
      sendCommand({
        type: 'MOVE_PATH',
        unit: selectedUnit.id,
        revision: selectedUnit.revision,
        to: coord,
      } as Omit<Command, 'id' | 'turn'>);
      setSelectedTile(coord);
    }
  };

  // --- SCREEN 1: Entry Form ---
  if (!token) {
    return (
      <div className="lobby-screen">
        <div className="lobby-card">
          <div className="lobby-title">
            <h1>ВЕКА</h1>
            <span className="ctx-sub">Одновременная 4X-стратегия · {maxTurns} ходов</span>
          </div>

          <div className="grid-3">
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="ctx-sub">Ваше имя</span>
              <input className="input" value={playerName} onChange={(e) => setPlayerName(e.target.value)} maxLength={24} />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="ctx-sub">Темп партии</span>
              <select className="select" value={maxTurns} onChange={(e) => setMaxTurns(Number(e.target.value))}>
                <option value={60}>Быстрая (60 ходов)</option>
                <option value={90}>Средняя (90 ходов)</option>
                <option value={120}>Классическая (120 ходов)</option>
                <option value={200}>Марафон (200 ходов)</option>
              </select>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="ctx-sub">Число ботов ({botCount})</span>
              <input type="range" min={1} max={7} value={botCount} onChange={(e) => setBotCount(Number(e.target.value))} />
            </label>
          </div>

          <div>
            <div className="ctx-sub" style={{ marginBottom: 6 }}>Держава</div>
            <div className="nation-grid">
              {NATIONS.map((n) => (
                <button
                  key={n.id}
                  className={`nation-chip ${pickedNation === n.id ? 'selected' : ''}`}
                  onClick={() => {
                    setPickedNation(n.id);
                    sfx.click();
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: 13 }}>
                    <span style={{ color: n.color }}>{n.emblem}</span> {n.name}
                  </div>
                  <div className="ctx-sub" style={{ fontSize: 11 }}>{n.traitDescription}</div>
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn primary" disabled={busy} onClick={() => createRoom(true)}>
              ▶ Быстрая игра с ботами
            </button>
            <button className="btn gold" disabled={busy} onClick={() => createRoom(false)}>
              Создать комнату для друзей
            </button>
          </div>

          <div className="card-item">
            <div style={{ fontWeight: 700, fontSize: 13 }}>Войти по приглашению</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                className="input"
                style={{ width: 140 }}
                placeholder="Код комнаты"
                value={joinRoomId}
                onChange={(e) => setJoinRoomId(e.target.value.toUpperCase())}
              />
              <input
                className="input"
                style={{ flex: 1, minWidth: 140 }}
                placeholder="Приглашение (если есть)"
                value={joinInvite}
                onChange={(e) => setJoinInvite(e.target.value.toUpperCase())}
              />
              <button className="btn" disabled={busy} onClick={joinExisting}>
                Войти
              </button>
            </div>
          </div>

          {entryError && <div style={{ color: '#f08a84', fontSize: 13 }}>{entryError}</div>}
        </div>
      </div>
    );
  }

  // --- SCREEN 2: Lobby ---
  if (lobby && !view) {
    const isHost = mySeatId === lobby.hostSeatId;
    const shareUrl = `${window.location.origin}/?room=${lobby.roomId}${inviteCode ? `&invite=${inviteCode}` : ''}`;
    const lobbyMaxTurns = lobby.maxTurns ?? MAX_TURNS;
    const firstHalfEnd = Math.ceil(lobbyMaxTurns / 2);
    return (
      <div className="lobby-screen">
        <div className="lobby-card">
          <div className="lobby-title">
            <h1>Комната {lobby.roomId}</h1>
            <span className="ctx-sub">{connected ? '● В сети' : '○ Подключение...'}</span>
          </div>

          <div className="card-item" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <div className="ctx-sub">Приглашение: <strong>{inviteCode ?? '—'}</strong> · Зерно: <strong>{lobby.seed}</strong> · Ходов: <strong>{lobbyMaxTurns}</strong></div>
            <button
              className="btn btn-xs gold"
              onClick={() => {
                void navigator.clipboard?.writeText(shareUrl);
                showToast('Ссылка скопирована');
              }}
            >
              Скопировать ссылку
            </button>
          </div>

          <table className="data-table">
            <thead><tr><th>Участник</th><th>Держава</th><th>Тип</th><th>Статус</th></tr></thead>
            <tbody>
              {lobby.seats.map((s) => (
                <tr key={s.id}>
                  <td>{s.displayName} {s.id === lobby.hostSeatId ? '👑' : ''}</td>
                  <td>{NATION_BY_ID[s.nation as NationId]?.name ?? s.nation}</td>
                  <td>{s.controller === 'bot' ? 'Бот' : 'Игрок'}</td>
                  <td>{s.ready ? '✓ Готов' : 'Ожидание'}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="nation-grid">
            {NATIONS.map((n) => {
              const takenByOther = lobby.seats.some((s) => s.id !== mySeatId && s.controller === 'human' && s.nation === n.id);
              const mine = lobby.seats.find((s) => s.id === mySeatId)?.nation === n.id;
              return (
                <button
                  key={n.id}
                  disabled={takenByOther}
                  className={`nation-chip ${mine ? 'selected' : ''}`}
                  onClick={() => wsRef.current?.send({ kind: 'LOBBY_SELECT_NATION', nation: n.id })}
                >
                  <strong style={{ fontSize: 13 }}>{n.emblem} {n.name}</strong>
                  <span className="ctx-sub" style={{ fontSize: 11 }}>{n.traitName}</span>
                </button>
              );
            })}
          </div>

          {isHost && (
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <label className="ctx-sub">
                Боты:
                <select
                  className="select"
                  style={{ marginLeft: 6 }}
                  value={lobby.seats.filter((s) => s.controller === 'bot').length}
                  onChange={(e) => wsRef.current?.send({ kind: 'LOBBY_CONFIG', botCount: Number(e.target.value) })}
                >
                  {[0, 1, 2, 3, 4, 5, 6, 7].map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="ctx-sub">
                Ходов:
                <select
                  className="select"
                  style={{ marginLeft: 6 }}
                  value={lobbyMaxTurns}
                  onChange={(e) => wsRef.current?.send({ kind: 'LOBBY_CONFIG', maxTurns: Number(e.target.value) })}
                >
                  <option value={60}>60 (быстрая)</option>
                  <option value={90}>90 (средняя)</option>
                  <option value={120}>120 (классическая)</option>
                  <option value={200}>200 (марафон)</option>
                </select>
              </label>
              <label className="ctx-sub">
                Ход 1–{firstHalfEnd} (с):
                <input
                  className="input"
                  style={{ width: 68, marginLeft: 6 }}
                  type="number"
                  min={15}
                  max={300}
                  value={lobby.firstHalfSec}
                  onChange={(e) => wsRef.current?.send({ kind: 'LOBBY_CONFIG', firstHalfSec: Number(e.target.value) })}
                />
              </label>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <button className="btn danger" onClick={leaveRoom}>Выйти</button>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                className="btn"
                onClick={() => {
                  const cur = lobby.seats.find((s) => s.id === mySeatId)?.ready ?? false;
                  wsRef.current?.send({ kind: 'LOBBY_SET_READY', ready: !cur });
                }}
              >
                {lobby.seats.find((s) => s.id === mySeatId)?.ready ? 'Снять готовность' : 'Я готов'}
              </button>
              {isHost && (
                <button className="btn primary" onClick={() => wsRef.current?.send({ kind: 'LOBBY_START' })}>
                  ▶ Начать матч
                </button>
              )}
            </div>
          </div>
          {toast && <div className="hud-toast">{toast}</div>}
        </div>
      </div>
    );
  }

  // Waiting for initial snapshot
  if (!view) {
    return (
      <div className="lobby-screen">
        <div className="lobby-card" style={{ maxWidth: 360, textAlign: 'center' }}>
          <h2>Загрузка партии...</h2>
          <button className="btn danger" onClick={leaveRoom}>Сбросить сессию</button>
        </div>
      </div>
    );
  }

  // --- SCREEN 3: Active Match + Compact Corner HUD ---
  const nationDef = NATION_BY_ID[view.self.nation as NationId];
  const curTech = view.self.currentTech ? TECH_BY_ID[view.self.currentTech as TechId] : null;
  const curTechProg = view.self.currentTech
    ? (view.self.techProgress[view.self.currentTech] ?? 0) + view.self.scienceStored
    : 0;
  const curTechPct = curTech ? Math.min(100, Math.round((curTechProg / curTech.cost) * 100)) : 0;
  const curTechTurns =
    curTech && view.self.sciencePerTurn > 0
      ? Math.max(1, Math.ceil((curTech.cost - curTechProg) / view.self.sciencePerTurn))
      : null;

  const readyCount = view.seats.filter((s) => s.alive && s.ready).length;
  const aliveCount = view.seats.filter((s) => s.alive).length;
  const liveRemainingMs = view.paused
    ? view.timeRemainingMs
    : Math.max(0, view.deadlineMs - (view.serverTimeMs + Math.max(0, nowTick - view.serverTimeMs)));
  const remSec = Math.ceil(liveRemainingMs / 1000);
  const mm = String(Math.floor(remSec / 60)).padStart(2, '0');
  const ss = String(remSec % 60).padStart(2, '0');

  const pendingDealsCount = view.deals.filter((d) => d.state === 'pending' && d.toSeat === view.mySeatId).length;
  const canBuyPolicy = view.self.cultureStored >= view.self.nextPolicyCost;

  const unitUpgradeOpts =
    selectedUnit && selectedUnit.owner === view.mySeatId
      ? UNIT_TYPES[selectedUnit.type as keyof typeof UNIT_TYPES]?.upgradesTo.filter((ut) => {
          const def = UNIT_TYPES[ut];
          return !def.tech || view.self.techs.includes(def.tech);
        }) ?? []
      : [];

  return (
    <div style={{ ['--hud-scale' as string]: hudScale }}>
      <HexMapCanvas
        view={view}
        selectedTile={selectedTile}
        selectedUnitId={selectedUnitId}
        selectedCityId={selectedCityId}
        hoveredTile={hoveredTile}
        cityShotMode={cityShotMode}
        focusPulse={focusPulse}
        layers={layers}
        camera={camera}
        onCameraChange={setCamera}
        onViewportSize={(w, h) => setViewportSize({ w, h })}
        onTileClick={handleTileClick}
        onTileRightClick={handleTileRightClick}
        onTileHover={setHoveredTile}
      />

      {!connected && <div className="disconnect-banner">Связь потеряна — переподключение...</div>}
      {toast && <div className="hud-toast">{toast}</div>}
      {view.victoryClaims.length > 0 && view.phase !== 'ended' && (
        <div className="victory-banner">
          ⚠ Заявка на победу: {NATION_BY_ID[view.victoryClaims[0]!.nation as NationId]?.name} ({view.victoryClaims[0]!.kind}) — {view.victoryClaims[0]!.cityName}
        </div>
      )}

      <div className="hud-layer">
        {/* TOP-LEFT: Nation, Economy, Golden Age & Research pill */}
        <div className="hud-top-left">
          <div className="hud-panel hud-resource-bar">
            <button className="hud-nation-btn" onClick={() => setModal('empire')} title="Обзор державы">
              <span style={{ color: nationDef?.color }}>{nationDef?.emblem}</span>
              <span>{nationDef?.name}</span>
            </button>
            <div className="hud-sep" />
            <button className="hud-stat tabular" onClick={() => setModal('empire')} title="Казна и прирост">
              💰 {Math.floor(view.self.gold)}
              <span className={`hud-stat-delta ${view.self.goldPerTurn < 0 ? 'neg' : ''}`}>
                {view.self.goldPerTurn >= 0 ? `+${view.self.goldPerTurn}` : view.self.goldPerTurn}
              </span>
            </button>
            <div className="hud-sep" />
            <button className="hud-stat tabular" onClick={() => setModal('tech')} title="Наука">
              🧪 +{view.self.sciencePerTurn}
            </button>
            <div className="hud-sep" />
            <button className="hud-stat tabular" onClick={() => setModal('policy')} title="Культура">
              🏛 +{view.self.culturePerTurn}
            </button>
            <div className="hud-sep" />
            <button className="hud-stat tabular" onClick={() => setModal('empire')} title="Счастье">
              {view.self.happiness >= 0 ? '☺' : '☹'} {view.self.happiness >= 0 ? `+${view.self.happiness}` : view.self.happiness}
            </button>
            <div className="hud-sep" />
            <button
              className={`hud-stat tabular golden-age-pill ${view.self.goldenAgeTurns > 0 ? 'active' : ''}`}
              onClick={() => setModal('empire')}
              title={
                view.self.goldenAgeTurns > 0
                  ? `Золотой век! +20% пр. и культ., +1 зол. с золотых клеток (осталось ${view.self.goldenAgeTurns} х.)`
                  : `Очки Золотого века: ${Math.floor(view.self.goldenAgePoints)}/${view.self.goldenAgeNeeded}`
              }
            >
              {view.self.goldenAgeTurns > 0
                ? `✦ ЗВ: ${view.self.goldenAgeTurns}х`
                : `✦ ${Math.floor(view.self.goldenAgePoints)}/${view.self.goldenAgeNeeded}`}
            </button>
          </div>

          <button className="hud-panel hud-research-pill" onClick={() => setModal('tech')} title="Выбрать технологию">
            <span>⚙</span>
            <span style={{ whiteSpace: 'nowrap' }}>
              {curTech ? `${curTech.name}${curTechTurns ? ` · ${curTechTurns} х.` : ''}` : 'Выбрать науку'}
            </span>
            <div className="research-progress">
              <div style={{ width: `${curTechPct}%` }} />
            </div>
          </button>
        </div>

        {/* TOP-RIGHT: Icon Navigation */}
        <div className="hud-panel hud-top-right">
          <button className={`hud-nav-btn ${modal === 'empire' ? 'active' : ''}`} onClick={() => setModal('empire')} title="Города и держава">🏛</button>
          <button className={`hud-nav-btn ${modal === 'army' ? 'active' : ''}`} onClick={() => setModal('army')} title="Войска">⚔</button>
          <button className={`hud-nav-btn ${modal === 'victory' ? 'active' : ''}`} onClick={() => setModal('victory')} title="Победы и чудеса">🏆</button>
          <button className={`hud-nav-btn ${modal === 'chat' ? 'active' : ''}`} onClick={() => setModal('chat')} title="Чат и журнал">💬</button>
          <button className={`hud-nav-btn ${modal === 'diplomacy' ? 'active' : ''}`} onClick={() => setModal('diplomacy')} title="Дипломатия">
            🤝
            {pendingDealsCount > 0 && <span className="hud-badge">{pendingDealsCount}</span>}
          </button>
          <button className={`hud-nav-btn ${modal === 'help' ? 'active' : ''}`} onClick={() => setModal('help')} title="Цивилопедия и клавиши">?</button>
          <button className={`hud-nav-btn ${modal === 'settings' ? 'active' : ''}`} onClick={() => setModal('settings')} title="Настройки">⚙</button>
        </div>

        {/* RIGHT-EDGE: Compact urgent alerts & clickable event notifications */}
        <div className="hud-alerts">
          {view.self.promotionsReadyCount > 0 && (
            <button className="alert-pill gold" onClick={jumpToPromotableUnit}>
              ▲ Повышение ({view.self.promotionsReadyCount})
            </button>
          )}
          {canBuyPolicy && view.self.course && (
            <button className="alert-pill" onClick={() => setModal('policy')}>
              🏛 Доступна черта!
            </button>
          )}
          {pendingDealsCount > 0 && (
            <button className="alert-pill danger" onClick={() => setModal('diplomacy')}>
              🤝 Сделок: {pendingDealsCount}
            </button>
          )}
          {notifications.map((n) => (
            <div key={n.id} className={`alert-pill notif ${n.kind === 'combat' ? 'danger' : n.kind === 'wonder' ? 'gold' : ''}`}>
              <button
                className="notif-btn"
                title={n.coord ? 'Перейти к событию на карте' : n.text}
                onClick={() => {
                  sfx.click();
                  if (n.coord) jumpToCoord(n.coord, n.kind === 'combat' ? '#ff6157' : '#f5d47a');
                  setNotifications((cur) => cur.filter((x) => x.id !== n.id));
                }}
              >
                {n.text}
              </button>
              <button
                className="notif-close"
                aria-label="Скрыть"
                onClick={() => setNotifications((cur) => cur.filter((x) => x.id !== n.id))}
              >
                ✕
              </button>
            </div>
          ))}
        </div>

        {/* BOTTOM-LEFT: Context Panel + Combat Forecast */}
        <div className="hud-bottom-left">
          {selectedUnit ? (
            <div className="hud-panel hud-context-card">
              <div className="ctx-header">
                <button
                  className="ctx-portrait"
                  style={{
                    borderColor: NATION_BY_ID[view.seats.find((s) => s.id === selectedUnit.owner)?.nation as NationId]?.color,
                    cursor: 'pointer',
                  }}
                  title="Центрировать на отряде (Space)"
                  onClick={() => jumpToCoord([selectedUnit.q, selectedUnit.r], '#f5d47a')}
                >
                  {UNIT_TYPES[selectedUnit.type as keyof typeof UNIT_TYPES]?.symbol ?? '⚔'}
                </button>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="ctx-title" style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                    <span>{selectedUnit.displayName}</span>
                    {selectedUnit.owner === view.mySeatId && !selectedUnit.fortified && !selectedUnit.autoExplore && (
                      selectedUnit.moves > 0 && !selectedUnit.skipped
                        ? <span className="status-badge ready">● Готов</span>
                        : <span className="status-badge muted">Походил</span>
                    )}
                    {selectedUnit.fortified && (
                      <span className="status-badge">
                        ⛨ +{selectedUnit.fortifiedTurns >= 2 ? 40 : 20}%
                      </span>
                    )}
                    {selectedUnit.autoExplore && <span className="status-badge info">Авторазв.</span>}
                    {selectedUnit.promotionsReady > 0 && <span className="status-badge gold">▲ Повыш.</span>}
                  </div>
                  <div className="hp-bar" style={{ margin: '3px 0' }}>
                    <div
                      className={selectedUnit.hp < 35 ? 'low' : selectedUnit.hp < 65 ? 'mid' : ''}
                      style={{ width: `${selectedUnit.hp}%` }}
                    />
                  </div>
                  <div className="ctx-sub tabular">
                    {selectedUnit.hp}/100 HP · ⚔ {selectedUnit.ranged > 0 ? `${selectedUnit.melee}/${selectedUnit.ranged}` : selectedUnit.melee} · 👣 {selectedUnit.moves}/{selectedUnit.maxMoves}
                  </div>
                  {!selectedUnit.civilian && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
                      <div className="xp-bar" style={{ flex: 1 }}>
                        <div
                          style={{
                            width: `${selectedUnit.nextPromoXp > 0 ? Math.min(100, Math.round((selectedUnit.xp / selectedUnit.nextPromoXp) * 100)) : 100}%`,
                          }}
                        />
                      </div>
                      <span className="ctx-sub tabular" style={{ fontSize: 11 }}>
                        {selectedUnit.nextPromoXp > 0 ? `${selectedUnit.xp}/${selectedUnit.nextPromoXp} XP` : `${selectedUnit.xp} XP`}
                      </span>
                    </div>
                  )}
                  {selectedUnit.promotions.length > 0 && (
                    <div className="ctx-sub" style={{ fontSize: 11, color: 'var(--gold-bright)', marginTop: 2 }}>
                      {selectedUnit.promotions.map((p) => PROMOTIONS[p as PromotionId]?.name ?? p).join(' · ')}
                    </div>
                  )}
                </div>
              </div>
              {selectedUnit.owner === view.mySeatId && selectedUnit.promotionsReady > 0 && (
                <div className="promo-row">
                  {(['assault', 'entrench', 'instant_heal'] as PromotionId[]).map((pid) => {
                    const promo = PROMOTIONS[pid];
                    return (
                      <button
                        key={pid}
                        className="btn btn-xs gold"
                        title={promo.description}
                        onClick={() => {
                          sfx.promote();
                          sendCommand({
                            type: 'PROMOTE',
                            unit: selectedUnit.id,
                            revision: selectedUnit.revision,
                            promotion: pid,
                          } as Omit<Command, 'id' | 'turn'>);
                        }}
                      >
                        ▲ {promo.name}
                      </button>
                    );
                  })}
                </div>
              )}
              {selectedUnit.owner === view.mySeatId && (
                <div className="ctx-actions">
                  {selectedUnit.type === 'settler' && (
                    <button
                      className="btn btn-xs primary"
                      title="Горячая клавиша: B"
                      onClick={() => {
                        sfx.found();
                        sendCommand({ type: 'FOUND', unit: selectedUnit.id, revision: selectedUnit.revision } as Omit<Command, 'id' | 'turn'>);
                      }}
                    >
                      ⚑ Основать [B]
                    </button>
                  )}
                  {!selectedUnit.civilian && selectedUnit.hp < 100 && (
                    <button
                      className="btn btn-xs primary"
                      title="Укрепить для ускоренного лечения (+15 HP на своей земле, H)"
                      onClick={() => {
                        sfx.fortify();
                        sendCommand({ type: 'FORTIFY', unit: selectedUnit.id, revision: selectedUnit.revision } as Omit<Command, 'id' | 'turn'>);
                        showToast('Отряд укреплён для лечения');
                      }}
                    >
                      ✚ Лечить [H]
                    </button>
                  )}
                  {!selectedUnit.civilian && (
                    <button
                      className={`btn btn-xs ${selectedUnit.fortified ? 'gold' : ''}`}
                      title="Укрепить для обороны и лечения (F)"
                      onClick={() => {
                        sfx.fortify();
                        sendCommand({ type: 'FORTIFY', unit: selectedUnit.id, revision: selectedUnit.revision } as Omit<Command, 'id' | 'turn'>);
                      }}
                    >
                      ⛨ Укрепить [F]
                    </button>
                  )}
                  <button
                    className={`btn btn-xs ${selectedUnit.autoExplore ? 'gold' : ''}`}
                    title="Автоматическая разведка (E)"
                    onClick={() => {
                      sfx.click();
                      sendCommand({
                        type: 'AUTO_EXPLORE',
                        unit: selectedUnit.id,
                        revision: selectedUnit.revision,
                        enabled: !selectedUnit.autoExplore,
                      } as Omit<Command, 'id' | 'turn'>);
                    }}
                  >
                    🧭 {selectedUnit.autoExplore ? 'Стоп [E]' : 'Авторазв. [E]'}
                  </button>
                  <button
                    className="btn btn-xs"
                    disabled={selectedUnit.moves <= 0}
                    title="Пропустить ход (S)"
                    onClick={() => {
                      sfx.click();
                      sendCommand({ type: 'SKIP', unit: selectedUnit.id, revision: selectedUnit.revision } as Omit<Command, 'id' | 'turn'>);
                    }}
                  >
                    ⏭ [S]
                  </button>
                  {unitUpgradeOpts.map((ut) => (
                    <button
                      key={ut}
                      className="btn btn-xs gold"
                      title="Улучшить отряд (U)"
                      onClick={() => {
                        sfx.coin();
                        sendCommand({
                          type: 'UPGRADE',
                          unit: selectedUnit.id,
                          revision: selectedUnit.revision,
                          targetType: ut,
                        } as Omit<Command, 'id' | 'turn'>);
                      }}
                    >
                      ↑ {UNIT_TYPES[ut].name} [U]
                    </button>
                  ))}
                  {disbandConfirmId === selectedUnit.id ? (
                    <button
                      className="btn btn-xs danger"
                      onClick={() => {
                        sfx.click();
                        sendCommand({ type: 'DISBAND', unit: selectedUnit.id, revision: selectedUnit.revision } as Omit<Command, 'id' | 'turn'>);
                        setDisbandConfirmId(null);
                        setSelectedUnitId(null);
                      }}
                    >
                      Точно распустить?
                    </button>
                  ) : (
                    <button
                      className="btn btn-xs"
                      title="Распустить отряд"
                      onClick={() => setDisbandConfirmId(selectedUnit.id)}
                    >
                      ✕
                    </button>
                  )}
                  <button className="btn btn-xs" onClick={cycleFreeUnit} title="Следующий свободный отряд (Tab)">
                    » ({view.self.freeUnitsCount})
                  </button>
                </div>
              )}
            </div>
          ) : selectedCity ? (() => {
            const enemiesInRange = getCityEnemiesInRange(view, selectedCity);
            return (
              <div className="hud-panel hud-context-card">
                <div className="ctx-header">
                  <button
                    className="ctx-portrait"
                    style={{ cursor: 'pointer' }}
                    title="Центрировать на городе (Space)"
                    onClick={() => jumpToCoord([selectedCity.q, selectedCity.r], '#f5d47a')}
                  >
                    🏛
                  </button>
                  <div style={{ flex: 1 }}>
                    <div className="ctx-title">
                      {selectedCity.originalCapitalOf ? '★ ' : ''}{selectedCity.name} ({selectedCity.population})
                    </div>
                    <div className="ctx-sub tabular">
                      Еда {selectedCity.netFood >= 0 ? '+' : ''}{selectedCity.netFood} · Пр. +{selectedCity.netProduction} · HP {selectedCity.hp}/{selectedCity.maxHp} · ⚔ {selectedCity.strength}
                    </div>
                    <div className="ctx-sub">
                      {cityShotMode
                        ? '🎯 Кликните по вражескому отряду в радиусе 2 (Esc — отмена)'
                        : selectedCity.queue[0]
                          ? `⚒ ${selectedCity.queue[0].name} (${selectedCity.queue[0].turnsLeft} х.)`
                          : selectedCity.autoBuilding
                            ? `⚙ Авто: ${selectedCity.autoBuilding.name} (${selectedCity.autoBuilding.turnsLeft} х.)`
                            : 'Очередь свободна'}
                    </div>
                  </div>
                </div>
                <div className="ctx-actions">
                  <button className="btn btn-xs gold" onClick={() => setModal('city')}>⚒ Постройки / Купить</button>
                  <select
                    className="select"
                    style={{ fontSize: 12, padding: '2px 6px' }}
                    value={selectedCity.profile}
                    onChange={(e) =>
                      sendCommand({ type: 'PROFILE', city: selectedCity.id, profile: e.target.value as CityProfileId } as Omit<Command, 'id' | 'turn'>)
                    }
                  >
                    {CITY_PROFILES.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                  {selectedCity.canShoot ? (
                    enemiesInRange.length > 0 ? (
                      <button
                        className={`btn btn-xs danger ${cityShotMode ? 'pulsing' : ''}`}
                        title="Выберите цель в радиусе 2 на карте (или ПКМ по врагу)"
                        onClick={() => {
                          sfx.click();
                          setCityShotMode((m) => !m);
                        }}
                      >
                        {cityShotMode ? '✕ Отмена прицела' : `🎯 Выстрел (${enemiesInRange.length})`}
                      </button>
                    ) : (
                      <button className="btn btn-xs" disabled title="Врагов в радиусе 2 нет">
                        🎯 Нет цели
                      </button>
                    )
                  ) : (
                    <button className="btn btn-xs" disabled title="Город уже стрелял в этот ход (или пауза 5 с)">
                      🎯 Перезарядка
                    </button>
                  )}
                </div>
              </div>
            );
          })() : selectedTileObj && selectedTileObj.terrain ? (
            <div className="hud-panel hud-context-card">
              <div>
                <div className="ctx-title">
                  {TERRAINS[selectedTileObj.terrain as TerrainId]?.name}
                  {selectedTileObj.resource ? ` · ${RESOURCES[selectedTileObj.resource as ResourceId]?.name}` : ''}
                  {selectedTileObj.ruins ? ' · ⚱ Руины' : ''}
                </div>
                <div className="ctx-sub tabular">
                  Еда {TERRAINS[selectedTileObj.terrain as TerrainId]?.food} · Пр. {TERRAINS[selectedTileObj.terrain as TerrainId]?.production} · Зол. {TERRAINS[selectedTileObj.terrain as TerrainId]?.gold}
                  {(TERRAINS[selectedTileObj.terrain as TerrainId]?.defenseBonus ?? 0) > 0
                    ? ` · Защ. +${Math.round((TERRAINS[selectedTileObj.terrain as TerrainId]?.defenseBonus ?? 0) * 100)}%`
                    : ''}
                  {selectedTileObj.improvement ? ` · ${IMPROVEMENTS[selectedTileObj.improvement as keyof typeof IMPROVEMENTS]?.name}` : ''}
                  {selectedTileObj.road ? ' · Дорога' : ''}
                </div>
              </div>
              <div className="ctx-actions">
                {selectedTileObj.ownerSeat === view.mySeatId && selectedTileObj.ownerCity && (
                  <>
                    <button
                      className={`btn btn-xs ${selectedTileObj.lockedByCity ? 'gold' : ''}`}
                      title="Закрепить жителя города на этой клетке"
                      onClick={() => {
                        sfx.click();
                        sendCommand({
                          type: 'ASSIGN',
                          city: selectedTileObj.ownerCity!,
                          to: [selectedTileObj.q, selectedTileObj.r],
                          locked: !selectedTileObj.lockedByCity,
                        } as Omit<Command, 'id' | 'turn'>);
                      }}
                    >
                      {selectedTileObj.lockedByCity ? '🔓 Открепить жителя' : '🔒 Закрепить жителя'}
                    </button>
                    {!selectedTileObj.improvement && TERRAINS[selectedTileObj.terrain as TerrainId]?.improvement && (
                      <button
                        className="btn btn-xs gold"
                        onClick={() => {
                          sfx.coin();
                          sendCommand({ type: 'IMPROVE', to: [selectedTileObj.q, selectedTileObj.r], kind: 'improvement' } as Omit<Command, 'id' | 'turn'>);
                        }}
                      >
                        Улучшить ({(view.self.policies.citizenship ?? 0) >= 2 ? DISCOUNTED_IMPROVEMENT_COST : IMPROVEMENT_COST} зол.)
                      </button>
                    )}
                    {!selectedTileObj.road && TERRAINS[selectedTileObj.terrain as TerrainId]?.passableLand && (
                      <button
                        className="btn btn-xs"
                        onClick={() => {
                          sfx.coin();
                          sendCommand({ type: 'IMPROVE', to: [selectedTileObj.q, selectedTileObj.r], kind: 'road' } as Omit<Command, 'id' | 'turn'>);
                        }}
                      >
                        Дорога ({view.self.nation === 'rome' ? ROME_ROAD_COST : ROAD_COST} зол.)
                      </button>
                    )}
                  </>
                )}
                {!selectedTileObj.ownerSeat && view.cities.some((c) => hexDist([c.q, c.r], [selectedTileObj.q, selectedTileObj.r]) <= 2) && (
                  <button
                    className="btn btn-xs gold"
                    onClick={() => {
                      const nearCity = view.cities.find((c) => hexDist([c.q, c.r], [selectedTileObj.q, selectedTileObj.r]) <= 2)!;
                      sfx.coin();
                      sendCommand({ type: 'BUY_TILE', city: nearCity.id, to: [selectedTileObj.q, selectedTileObj.r] } as Omit<Command, 'id' | 'turn'>);
                    }}
                  >
                    Купить клетку ({BUY_TILE_COST} зол.)
                  </button>
                )}
              </div>
            </div>
          ) : view.self.freeUnitsCount > 0 ? (
            <button className="hud-panel free-unit-pill" onClick={cycleFreeUnit}>
              » Свободных отрядов: <strong className="tabular">{view.self.freeUnitsCount}</strong>
            </button>
          ) : null}

          {forecast && (
            <div className="hud-panel hud-forecast-card">
              <div className="ctx-sub">
                {forecast.terrainLabel}
                {forecast.terrainBonusPct > 0 ? ` +${forecast.terrainBonusPct}%` : ''}
                {forecast.riverPenalty ? ' · Река +20%' : ''}
                {forecast.garrisonBonus ? ' · Гарнизон +20%' : ''}
              </div>
              {(forecast.flankingBonusPct > 0 || forecast.fortifyBonusPct > 0 || forecast.attackerPromoPct > 0 || forecast.defenderPromoPct > 0) && (
                <div className="ctx-sub" style={{ fontSize: 11, color: 'var(--gold-bright)' }}>
                  {[
                    forecast.flankingBonusPct > 0 ? `Фланг +${forecast.flankingBonusPct}%` : '',
                    forecast.attackerPromoPct > 0 ? `Ат. повыш. +${forecast.attackerPromoPct}%` : '',
                    forecast.fortifyBonusPct > 0 ? `Укрепл. +${forecast.fortifyBonusPct}%` : '',
                    forecast.defenderPromoPct > 0 ? `Защ. повыш. +${forecast.defenderPromoPct}%` : '',
                  ].filter(Boolean).join(' · ')}
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                <span>{forecast.targetName}</span>
                <span style={{ color: '#f08a84' }} className="tabular">−{forecast.attackerDamage}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                <span>{forecast.attackerName}</span>
                <span style={{ color: '#e5b142' }} className="tabular">−{forecast.defenderDamage}</span>
              </div>
              {forecast.reason && <div className="ctx-sub" style={{ color: '#f08a84', fontSize: 11 }}>{forecast.reason}</div>}
            </div>
          )}
        </div>

        {/* BOTTOM-RIGHT: Hover Tooltip + Smart Action + Turn, Year, Timer, Ready & Minimap */}
        <div className="hud-br-stack">
          {hoveredTileObj && hoveredTileObj.terrain && hoveredTileObj.state !== 'hidden' && (
            <div className="hud-panel tile-tooltip">
              <div style={{ fontWeight: 700, fontSize: 12 }}>
                {TERRAINS[hoveredTileObj.terrain as TerrainId]?.name}
                {hoveredTileObj.resource ? ` · ${RESOURCES[hoveredTileObj.resource as ResourceId]?.name}` : ''}
                {hoveredTileObj.ruins ? ' · ⚱ Древние руины' : ''}
              </div>
              <div className="ctx-sub tabular" style={{ fontSize: 11 }}>
                Еда {TERRAINS[hoveredTileObj.terrain as TerrainId]?.food} · Пр. {TERRAINS[hoveredTileObj.terrain as TerrainId]?.production} · Зол. {TERRAINS[hoveredTileObj.terrain as TerrainId]?.gold}
                {(TERRAINS[hoveredTileObj.terrain as TerrainId]?.defenseBonus ?? 0) > 0
                  ? ` · Защ. +${Math.round((TERRAINS[hoveredTileObj.terrain as TerrainId]?.defenseBonus ?? 0) * 100)}%`
                  : ''}
                {hoveredTileObj.rivers?.length ? ' · Река' : ''}
                {hoveredTileObj.improvement ? ` · ${IMPROVEMENTS[hoveredTileObj.improvement as keyof typeof IMPROVEMENTS]?.name}` : ''}
                {hoveredTileObj.road ? ' · Дорога' : ''}
              </div>
            </div>
          )}

          {view.phase === 'active' && view.self.alive && !view.self.ready && (
            !view.self.course ? (
              <button className="hud-panel smart-action-btn" onClick={() => setModal('policy')}>
                ⚑ Выбрать курс
              </button>
            ) : !view.self.currentTech ? (
              <button className="hud-panel smart-action-btn" onClick={() => setModal('tech')}>
                🧪 Выбрать науку
              </button>
            ) : view.self.promotionsReadyCount > 0 ? (
              <button className="hud-panel smart-action-btn gold" onClick={jumpToPromotableUnit}>
                ▲ Повышение отряда ({view.self.promotionsReadyCount})
              </button>
            ) : canBuyPolicy ? (
              <button className="hud-panel smart-action-btn gold" onClick={() => setModal('policy')}>
                🏛 Выбрать черту
              </button>
            ) : view.self.freeUnitsCount > 0 ? (
              <button className="hud-panel smart-action-btn" onClick={cycleFreeUnit}>
                » Свободный отряд ({view.self.freeUnitsCount})
              </button>
            ) : null
          )}

          <div className="hud-panel hud-bottom-right">
            <div className="br-top tabular">
              <span>
                <strong>Ход {view.turn}/{view.maxTurns}</strong>
                <span className="ctx-sub" style={{ fontSize: 11, marginLeft: 5 }}>
                  {formatGameYear(view.turn, view.maxTurns)}
                </span>
              </span>
              <span className={`br-timer ${remSec <= 15 ? 'warn' : ''}`}>
                {view.paused ? 'ПАУЗА' : `◷ ${mm}:${ss}`}
              </span>
            </div>
            <div className="br-mid">
              <span className="ctx-sub tabular">👥 {readyCount}/{aliveCount}</span>
              <button
                className={`br-ready-btn ${view.self.ready ? 'active' : ''}`}
                disabled={view.phase !== 'active' || !view.self.alive}
                onClick={() => {
                  sfx.click();
                  sendCommand({ type: 'READY', value: !view.self.ready } as Omit<Command, 'id' | 'turn'>);
                }}
              >
                {view.self.ready ? 'Ожидание' : 'Готов'}
              </button>
            </div>
            <div className="br-map-row">
              <Minimap
                view={view}
                camera={camera}
                viewportW={viewportSize.w}
                viewportH={viewportSize.h}
                onJump={(x, y) => setCamera((c) => ({ ...c, x, y }))}
              />
              <div className="br-map-tools">
                <button className="br-tool-btn" title="Приблизить" onClick={() => setCamera((c) => ({ ...c, zoom: Math.min(2.1, c.zoom * 1.2) }))}>+</button>
                <button className="br-tool-btn" title="Отдалить" onClick={() => setCamera((c) => ({ ...c, zoom: Math.max(0.45, c.zoom / 1.2) }))}>−</button>
                <button className={`br-tool-btn ${layers.resources ? 'active' : ''}`} title="Ресурсы" onClick={() => setLayers((l) => ({ ...l, resources: !l.resources }))}>◆</button>
                <button className={`br-tool-btn ${layers.yields ? 'active' : ''}`} title="Доходы" onClick={() => setLayers((l) => ({ ...l, yields: !l.yields }))}>≡</button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Defeated options */}
      {!view.self.alive && view.phase !== 'ended' && (
        <div className="modal-backdrop">
          <div className="modal-box narrow">
            <div className="modal-header"><h2>Ваша держава пала</h2></div>
            <div className="modal-body">
              <div className="ctx-sub">Вы можете пересесть за свободного бота (один раз) или открыть карту для наблюдения.</div>
              <div className="ctx-actions">
                {view.canTakeBot &&
                  view.seats
                    .filter((s) => s.alive && s.originallyBot && s.controller === 'bot')
                    .map((s) => (
                      <button
                        key={s.id}
                        className="btn primary"
                        onClick={() => sendCommand({ type: 'TAKE_BOT', targetSeat: s.id } as Omit<Command, 'id' | 'turn'>)}
                      >
                        Занять: {NATION_BY_ID[s.nation as NationId]?.name}
                      </button>
                    ))}
                <button className="btn gold" onClick={() => sendCommand({ type: 'OBSERVE' } as Omit<Command, 'id' | 'turn'>)}>
                  Открыть карту
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Match Results Screen */}
      {view.phase === 'ended' && view.result && (
        <div className="modal-backdrop">
          <div className="modal-box">
            <div className="modal-header">
              <h2>🏆 Итоги партии ({view.result.reason})</h2>
              <button className="btn primary btn-xs" onClick={leaveRoom}>Новая игра</button>
            </div>
            <div className="modal-body">
              <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--gold-bright)' }}>
                Победитель: {view.result.winners.map((id) => NATION_BY_ID[view.seats.find((s) => s.id === id)?.nation as NationId]?.name ?? id).join(', ')}
              </div>
              <table className="data-table">
                <thead>
                  <tr><th>Держава</th><th>Жители</th><th>Города</th><th>Наука</th><th>Черты</th><th>Чудеса</th><th>Столицы</th><th>Итог</th></tr>
                </thead>
                <tbody>
                  {view.result.scores.map((sc) => (
                    <tr key={sc.seatId}>
                      <td><strong>{NATION_BY_ID[sc.nation as NationId]?.name}</strong></td>
                      <td className="tabular">{sc.population}</td>
                      <td className="tabular">{sc.cities}</td>
                      <td className="tabular">{sc.techs}</td>
                      <td className="tabular">{sc.policies}</td>
                      <td className="tabular">{sc.wonders}</td>
                      <td className="tabular">{sc.foreignCapitals}</td>
                      <td className="tabular"><strong>{sc.total}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <GameModals
        modal={modal}
        view={view}
        selectedCity={selectedCity}
        soundEnabled={soundEnabled}
        hudScale={hudScale}
        onToggleSound={setSoundEnabled}
        onHudScale={setHudScale}
        onClose={() => setModal(null)}
        onSend={sendCommand}
        onJumpTo={jumpToCoord}
        onSelectUnit={(id) => {
          setSelectedUnitId(id);
          setSelectedCityId(null);
        }}
        onSelectCity={(id) => {
          setSelectedCityId(id);
          setSelectedUnitId(null);
        }}
        onLeaveRoom={leaveRoom}
      />
    </div>
  );
}
