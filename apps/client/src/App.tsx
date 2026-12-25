import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CITY_PROFILES,
  DISCOUNTED_IMPROVEMENT_COST,
  ERAS,
  ERA_QUOTES,
  IMPROVEMENTS,
  IMPROVEMENT_COST,
  MAX_TURNS,
  NATIONS,
  NATION_BY_ID,
  NATURAL_WONDER_BY_ID,
  PROMOTIONS,
  RESOURCES,
  ROAD_COST,
  ROME_ROAD_COST,
  TECHS,
  TECH_BY_ID,
  TECH_QUOTES,
  TERRAINS,
  UNIT_TYPES,
  WONDERS,
  WONDER_QUOTES,
  formatGameYear,
  getBuyTileCost,
  type CityProfileId,
  type EraId,
  type NationId,
  type NaturalWonderId,
  type PromotionId,
  type ResourceId,
  type TechId,
  type TerrainId,
} from '@veka/content';
import {
  DEFAULT_GAME_MODIFIERS,
  type Command,
  type Coord,
  type FeedEntryView,
  type GameModifiers,
  type PlayerView,
  type RoomLobbyInfo,
  type ServerWsMessage,
} from '@veka/protocol';
import { sfx } from './audio/sfx';
import { HexMapCanvas, type CameraState, type MapLayers, type MapPulse } from './map/HexMapCanvas';
import { Minimap } from './map/Minimap';
import {
  axialToPixel,
  getCityEnemiesInRange,
  getUnitAttackTargets,
  hexDist,
  previewCombatForecast,
  tileKey,
} from './map/hexMath';
import { VekaWsClient } from './network/wsClient';
import { CustomLobbyScreen, EntryFolioScreen } from './ui/EntryAndLobby';
import { GameModals, type ModalId } from './ui/GameModals';
import { Icon, NationCrest, UnitGlyph, type IconName } from './ui/Icons';

interface NotifItem {
  id: string;
  text: string;
  kind: string;
  coord?: Coord;
  turn?: number;
}

interface CelebrationItem {
  id: string;
  tone: 'tech' | 'era' | 'wonder' | 'natural';
  kicker: string;
  title: string;
  detail: string;
  quote?: string;
}

interface TurnRibbonData {
  turn: number;
  year: string;
  era: string;
  gold: number;
  science: number;
  culture: number;
}

type JournalFilter = 'all' | 'combat' | 'city' | 'science' | 'diplomacy';

const STORAGE_TOKEN = 'veka_session_token';
const STORAGE_ROOM = 'veka_room_id';
const STORAGE_INVITE = 'veka_invite_code';

function notifCategory(kind: string, text: string): { cls: string; icon: IconName } {
  const low = text.toLowerCase();
  if (low.includes('чудо природы')) return { cls: 'city', icon: 'landmark' };
  if (low.includes('новая эпоха')) return { cls: 'wonder', icon: 'crown' };
  if (low.includes('руин')) return { cls: 'wonder', icon: 'ruins' };
  if (low.includes('золотой век')) return { cls: 'wonder', icon: 'goldenAge' };
  if (low.includes('технолог')) return { cls: 'diplomacy', icon: 'science' };
  if (low.includes('черт') || low.includes('курс')) return { cls: 'policy', icon: 'culture' };
  if (kind === 'combat') return { cls: 'combat', icon: 'war' };
  if (kind === 'city') return { cls: 'city', icon: 'city' };
  if (kind === 'wonder' || kind === 'great_person') return { cls: 'wonder', icon: 'wonder' };
  if (kind === 'victory') return { cls: 'wonder', icon: 'trophy' };
  if (kind === 'diplomacy') return { cls: 'diplomacy', icon: 'diplomacy' };
  return { cls: '', icon: 'scroll' };
}

export function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(STORAGE_TOKEN));
  const [roomId, setRoomId] = useState<string | null>(() => localStorage.getItem(STORAGE_ROOM));
  const [inviteCode, setInviteCode] = useState<string | null>(() => localStorage.getItem(STORAGE_INVITE));
  const [mySeatId, setMySeatId] = useState<string | null>(null);
  const [lobby, setLobby] = useState<RoomLobbyInfo | null>(null);
  const [view, setView] = useState<PlayerView | null>(null);
  const [viewReceivedAt, setViewReceivedAt] = useState<number>(() => Date.now());
  const [connected, setConnected] = useState(false);

  // Entry form state
  const [playerName, setPlayerName] = useState('Игрок');
  const [pickedNation, setPickedNation] = useState<NationId>('rome');
  const [botCount, setBotCount] = useState(3);
  const [maxTurns, setMaxTurns] = useState<number>(MAX_TURNS);
  const [seed, setSeed] = useState<string>('ATLAS1');
  const [modifiers, setModifiers] = useState<GameModifiers>({ ...DEFAULT_GAME_MODIFIERS });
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
  const [attackMode, setAttackMode] = useState(false);
  const [warPromptSeat, setWarPromptSeat] = useState<string | null>(null);
  const [focusPulse, setFocusPulse] = useState<MapPulse | null>(null);
  const [notifications, setNotifications] = useState<NotifItem[]>([]);
  const [celebration, setCelebration] = useState<CelebrationItem | null>(null);
  const [turnRibbon, setTurnRibbon] = useState<TurnRibbonData | null>(null);
  const [journalOpen, setJournalOpen] = useState(false);
  const [journalFilter, setJournalFilter] = useState<JournalFilter>('all');
  const [dismissedIdleKeys, setDismissedIdleKeys] = useState<Set<string>>(() => new Set());
  const [unreadCount, setUnreadCount] = useState(0);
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
  const lastMatchIdRef = useRef<string | null>(null);
  const seenFeedIdsRef = useRef<Set<string>>(new Set());
  const journalOpenRef = useRef(false);
  const celebTimerRef = useRef<number | null>(null);
  const ribbonTimerRef = useRef<number | null>(null);
  const camAnimRef = useRef<number | null>(null);
  const cameraRef = useRef(camera);
  const viewportRef = useRef(viewportSize);
  const cycledUnitIdsRef = useRef<Set<string>>(new Set());
  cameraRef.current = camera;
  viewportRef.current = viewportSize;
  journalOpenRef.current = journalOpen;

  const showToast = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((cur) => (cur === text ? null : cur)), 2600);
  }, []);

  const showCelebration = useCallback((item: CelebrationItem) => {
    setCelebration(item);
    if (celebTimerRef.current) window.clearTimeout(celebTimerRef.current);
    celebTimerRef.current = window.setTimeout(() => setCelebration((cur) => (cur?.id === item.id ? null : cur)), 9500);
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
          const isNewMatch = lastMatchIdRef.current !== msg.view.matchId;
          if (isNewMatch) {
            lastMatchIdRef.current = msg.view.matchId;
            seenFeedIdsRef.current.clear();
            setNotifications([]);
            setCelebration(null);
            setTurnRibbon(null);
            setUnreadCount(0);
            lastTurnRef.current = 0;
          }

          setView(msg.view);
          setViewReceivedAt(Date.now());
          setMySeatId(msg.view.mySeatId);
          setLobby(null);
          if (msg.view.turn !== lastTurnRef.current) {
            cycledUnitIdsRef.current.clear();
          }

          if (!centeredOnceRef.current) {
            const cap = msg.view.cities.find((c) => c.isCapital) ?? msg.view.cities[0];
            if (cap) {
              const p = axialToPixel(cap.q, cap.r);
              setCamera({ x: p.x, y: p.y, zoom: 1.05 });
              centeredOnceRef.current = true;
            }
          }

          const mergedEvents: FeedEntryView[] = [...msg.view.feed];
          if (msg.kind === 'PATCH' && msg.events && msg.events.length > 0) {
            mergedEvents.push(...msg.events);
          }

          const freshNotifs: NotifItem[] = [];
          let newFeedTotal = 0;

          for (const ev of mergedEvents) {
            if (seenFeedIdsRef.current.has(ev.id)) continue;
            seenFeedIdsRef.current.add(ev.id);
            newFeedTotal += 1;

            const low = ev.text.toLowerCase();
            if (msg.kind === 'PATCH' && !isNewMatch) {
              if (low.includes('чудо природы')) {
                sfx.naturalWonder();
                const m = ev.text.match(/«([^»]+)»/);
                showCelebration({
                  id: ev.id,
                  tone: 'natural',
                  kicker: 'Чудо природы',
                  title: m?.[1] ?? 'Великая находка',
                  detail: ev.text,
                });
              } else if (low.includes('новая эпоха:')) {
                sfx.era();
                const eraName = ERAS[msg.view.self.era as EraId]?.name ?? 'Новая эпоха';
                showCelebration({
                  id: ev.id,
                  tone: 'era',
                  kicker: 'Смена эпох',
                  title: eraName,
                  detail: 'Ваша держава вступила в новую главу истории.',
                  quote: ERA_QUOTES[msg.view.self.era as EraId],
                });
              } else if (low.includes('технология изучена:')) {
                sfx.tech();
                const m = ev.text.match(/«([^»]+)»/);
                const techDef = TECHS.find((t) => t.name === m?.[1]);
                showCelebration({
                  id: ev.id,
                  tone: 'tech',
                  kicker: 'Исследование завершено',
                  title: techDef?.name ?? m?.[1] ?? 'Новая технология',
                  detail: techDef ? `Открыто: ${techDef.unlocksLabel}` : ev.text,
                  ...(techDef ? { quote: TECH_QUOTES[techDef.id] } : {}),
                });
              } else if (low.includes('построил') || low.includes('возведено') || (ev.kind === 'wonder' && !low.includes('руин'))) {
                const matchedWonder = WONDERS.find((w) => ev.text.includes(w.name));
                if (matchedWonder) {
                  sfx.wonder();
                  showCelebration({
                    id: ev.id,
                    tone: 'wonder',
                    kicker: 'Чудо света',
                    title: matchedWonder.name,
                    detail: matchedWonder.effectLabel,
                    quote: WONDER_QUOTES[matchedWonder.id],
                  });
                } else {
                  sfx.build();
                }
              } else if (low.includes('руин')) sfx.ruins();
              else if (low.includes('золотой век')) sfx.goldenAge();
              else if (low.includes('обстрелял')) sfx.cityShot();
              else if (low.includes('куплено') || low.includes('нанят') || low.includes('построено')) sfx.build();
              else if (low.includes('границы')) sfx.border();
              else if (low.includes('дипломатический контакт') || low.includes('заключили мир')) sfx.diplomacy();
              else if (low.includes('вырос') || low.includes('исследова')) sfx.notify();
            }

            const showAsMedallion =
              ev.kind === 'combat' ||
              ev.kind === 'city' ||
              ev.kind === 'wonder' ||
              ev.kind === 'victory' ||
              ev.kind === 'diplomacy' ||
              ev.kind === 'great_person' ||
              (ev.kind === 'system' && (ev.text.includes('Технология изучена') || ev.text.includes('Золотой век') || ev.text.includes('Партия началась') || ev.text.includes('Открыта черта') || ev.text.includes('Цветочные войны')));

            if (showAsMedallion) {
              freshNotifs.push({
                id: ev.id,
                text: ev.text,
                kind: ev.kind,
                turn: ev.turn,
                ...(ev.coord ? { coord: ev.coord } : {}),
              });
            }
          }

          if (freshNotifs.length > 0) {
            const toPush = isNewMatch ? freshNotifs.slice(-3).reverse() : freshNotifs.reverse();
            setNotifications((prev) => {
              const existingIds = new Set(prev.map((p) => p.id));
              const deduped = toPush.filter((n) => !existingIds.has(n.id));
              return [...deduped, ...prev].slice(0, 6);
            });
          }

          if (newFeedTotal > 0 && !journalOpenRef.current) {
            setUnreadCount((c) => c + newFeedTotal);
          }

          if (lastTurnRef.current > 0 && msg.view.turn > lastTurnRef.current) {
            sfx.turn();
            const rData: TurnRibbonData = {
              turn: msg.view.turn,
              year: formatGameYear(msg.view.turn, msg.view.maxTurns),
              era: ERAS[msg.view.self.era as EraId]?.name ?? '',
              gold: msg.view.self.goldPerTurn,
              science: msg.view.self.sciencePerTurn,
              culture: msg.view.self.culturePerTurn,
            };
            setTurnRibbon(rData);
            if (ribbonTimerRef.current) window.clearTimeout(ribbonTimerRef.current);
            ribbonTimerRef.current = window.setTimeout(() => setTurnRibbon((cur) => (cur?.turn === rData.turn ? null : cur)), 3800);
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
          seed: seed.trim() || undefined,
          modifiers,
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
      lastMatchIdRef.current = null;
      seenFeedIdsRef.current.clear();
      setNotifications([]);
      setUnreadCount(0);
      setJournalOpen(false);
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
      lastMatchIdRef.current = null;
      seenFeedIdsRef.current.clear();
      setNotifications([]);
      setUnreadCount(0);
      setJournalOpen(false);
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
    setJournalOpen(false);
    setNotifications([]);
    setUnreadCount(0);
    lastMatchIdRef.current = null;
    seenFeedIdsRef.current.clear();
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

  const elapsedSinceViewMs = Math.max(0, nowTick - viewReceivedAt);

  // Sync selectedTile when the selected unit actually moves (never leaves yellow hex behind on a blocked tile)
  useEffect(() => {
    if (selectedUnit) {
      setSelectedTile((prev) =>
        prev && prev[0] === selectedUnit.q && prev[1] === selectedUnit.r ? prev : [selectedUnit.q, selectedUnit.r],
      );
    } else if (attackMode) {
      setAttackMode(false);
    }
  }, [selectedUnit, attackMode]);

  const unitAttackTargets = useMemo(
    () => (view && selectedUnit ? getUnitAttackTargets(view, selectedUnit, elapsedSinceViewMs) : []),
    [view, selectedUnit, elapsedSinceViewMs],
  );

  useEffect(() => {
    if (attackMode && unitAttackTargets.length === 0) {
      setAttackMode(false);
    }
  }, [attackMode, unitAttackTargets.length]);

  const forecast = useMemo(() => {
    if (!view || !selectedUnit || selectedUnit.owner !== view.mySeatId || !hoveredTile) return null;
    const enemyUnit = view.units.find((u) => u.q === hoveredTile[0] && u.r === hoveredTile[1] && u.owner !== view.mySeatId);
    if (enemyUnit) {
      return previewCombatForecast(view, tileMap, selectedUnit, 'unit', enemyUnit.id, elapsedSinceViewMs);
    }
    const tile = tileMap.get(tileKey(hoveredTile[0], hoveredTile[1]));
    if (tile?.city && tile.city.owner !== view.mySeatId) {
      return previewCombatForecast(view, tileMap, selectedUnit, 'city', tile.city.id, elapsedSinceViewMs);
    }
    return null;
  }, [view, selectedUnit, hoveredTile, tileMap, elapsedSinceViewMs]);

  const cancelCameraGlide = useCallback(() => {
    if (camAnimRef.current !== null) {
      cancelAnimationFrame(camAnimRef.current);
      camAnimRef.current = null;
    }
  }, []);

  const panToWorld = useCallback(
    (targetX: number, targetY: number, durationMs = 240) => {
      cancelCameraGlide();
      const start = cameraRef.current;
      const dx = targetX - start.x;
      const dy = targetY - start.y;
      if (Math.hypot(dx, dy) < 4) {
        setCamera((c) => ({ ...c, x: targetX, y: targetY }));
        return;
      }
      const t0 = performance.now();
      const step = (ts: number) => {
        const p = Math.min(1, (ts - t0) / durationMs);
        const ease = 1 - Math.pow(1 - p, 3);
        setCamera((c) => ({
          ...c,
          x: start.x + dx * ease,
          y: start.y + dy * ease,
        }));
        if (p < 1) {
          camAnimRef.current = requestAnimationFrame(step);
        } else {
          camAnimRef.current = null;
        }
      };
      camAnimRef.current = requestAnimationFrame(step);
    },
    [cancelCameraGlide],
  );

  useEffect(() => cancelCameraGlide, [cancelCameraGlide]);

  const isCoordComfortablyOnScreen = useCallback((coord: Coord): boolean => {
    const p = axialToPixel(coord[0], coord[1]);
    const cam = cameraRef.current;
    const vp = viewportRef.current;
    const sx = (p.x - cam.x) * cam.zoom;
    const sy = (p.y - cam.y) * cam.zoom;
    return Math.abs(sx) <= vp.w * 0.34 && Math.abs(sy) <= vp.h * 0.3;
  }, []);

  const jumpToCoord = useCallback(
    (coord: Coord, pulseColor = '#d4ba7c', opts?: { onlyIfOffscreen?: boolean }) => {
      setFocusPulse({ id: pulseCounterRef.current++, coord, color: pulseColor });
      if (opts?.onlyIfOffscreen && isCoordComfortablyOnScreen(coord)) {
        return;
      }
      const p = axialToPixel(coord[0], coord[1]);
      panToWorld(p.x, p.y);
    },
    [isCoordComfortablyOnScreen, panToWorld],
  );

  const hoveredTileObj = useMemo(
    () => (hoveredTile ? tileMap.get(tileKey(hoveredTile[0], hoveredTile[1])) ?? null : null),
    [hoveredTile, tileMap],
  );

  const cycleFreeUnit = useCallback(
    (excludeUnitId?: string) => {
      if (!view) return;
      const free = view.units.filter(
        (u) => u.owner === view.mySeatId && !u.skipped && !u.fortified && !u.autoExplore && u.moves > 0 && u.id !== excludeUnitId,
      );
      if (free.length === 0) {
        if (!excludeUnitId) showToast('Все отряды сходили');
        return;
      }

      // Spatially nearest unvisited actionable unit first so the camera stays on the current front
      const curUnit = view.units.find((u) => u.id === (excludeUnitId ?? selectedUnitId));
      const anchor = curUnit ? axialToPixel(curUnit.q, curUnit.r) : { x: cameraRef.current.x, y: cameraRef.current.y };

      let pool = free.filter((u) => u.id !== selectedUnitId && !cycledUnitIdsRef.current.has(u.id));
      if (pool.length === 0) {
        cycledUnitIdsRef.current.clear();
        pool = free.filter((u) => u.id !== selectedUnitId);
      }
      if (pool.length === 0) pool = free;

      let next = pool[0]!;
      let bestDist = Infinity;
      for (const u of pool) {
        const up = axialToPixel(u.q, u.r);
        const d = Math.hypot(up.x - anchor.x, up.y - anchor.y);
        if (d < bestDist) {
          bestDist = d;
          next = u;
        }
      }
      cycledUnitIdsRef.current.add(next.id);

      setSelectedUnitId(next.id);
      setSelectedCityId(null);
      setCityShotMode(false);
      setAttackMode(false);
      setWarPromptSeat(null);
      setSelectedTile([next.q, next.r]);
      setDisbandConfirmId(null);
      // Do NOT yank the camera if the next unit is already visible right on the battlefield!
      jumpToCoord([next.q, next.r], '#f5d04c', { onlyIfOffscreen: true });
      sfx.click();
    },
    [view, selectedUnitId, jumpToCoord, showToast],
  );

  const jumpToPromotableUnit = useCallback(() => {
    if (!view) return;
    const u = view.units.find((x) => x.owner === view.mySeatId && x.promotionsReady > 0);
    if (!u) return;
    setSelectedUnitId(u.id);
    setSelectedCityId(null);
    setCityShotMode(false);
    setAttackMode(false);
    setWarPromptSeat(null);
    setSelectedTile([u.q, u.r]);
    setDisbandConfirmId(null);
    jumpToCoord([u.q, u.r], '#d4ba7c', { onlyIfOffscreen: true });
    sfx.click();
  }, [view, jumpToCoord]);

  // City that currently has an enemy in range 2 and can fire
  const shooterCity = useMemo(() => {
    if (!view) return null;
    for (const c of view.cities) {
      if (c.canShoot && getCityEnemiesInRange(view, c).length > 0) return c;
    }
    return null;
  }, [view]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!view) return;
      const lower = e.key.toLowerCase();

      if (e.key === 'Escape') {
        if (modal) setModal(null);
        else if (journalOpen) setJournalOpen(false);
        else if (warPromptSeat) setWarPromptSeat(null);
        else if (attackMode) setAttackMode(false);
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
      } else if (lower === 'y' && !modal) {
        e.preventDefault();
        sfx.click();
        setLayers((l) => ({ ...l, yields: !l.yields }));
      } else if (lower === 'g' && !modal) {
        const cap = view.cities.find((c) => c.isCapital) ?? view.cities[0];
        if (cap) {
          e.preventDefault();
          sfx.click();
          setSelectedCityId(cap.id);
          setSelectedUnitId(null);
          setAttackMode(false);
          setWarPromptSeat(null);
          setSelectedTile([cap.q, cap.r]);
          jumpToCoord([cap.q, cap.r], '#d4ba7c');
        }
      } else if (!modal && selectedUnit && selectedUnit.owner === view.mySeatId && view.phase === 'active') {
        if (lower === 'q' && !selectedUnit.civilian) {
          if (unitAttackTargets.length > 0) {
            e.preventDefault();
            sfx.click();
            setAttackMode((m) => !m);
          } else {
            showToast('Нет целей в радиусе атаки');
          }
        } else if ((lower === 'f' || lower === 'h') && !selectedUnit.civilian) {
          e.preventDefault();
          sfx.fortify();
          setAttackMode(false);
          sendCommand({ type: 'FORTIFY', unit: selectedUnit.id, revision: selectedUnit.revision } as Omit<Command, 'id' | 'turn'>);
          if (lower === 'h') showToast('Отряд укреплён для ускоренного лечения');
          cycleFreeUnit(selectedUnit.id);
        } else if (lower === 'e') {
          e.preventDefault();
          sfx.click();
          setAttackMode(false);
          sendCommand({
            type: 'AUTO_EXPLORE',
            unit: selectedUnit.id,
            revision: selectedUnit.revision,
            enabled: !selectedUnit.autoExplore,
          } as Omit<Command, 'id' | 'turn'>);
          if (!selectedUnit.autoExplore) cycleFreeUnit(selectedUnit.id);
        } else if (lower === 'b' && selectedUnit.type === 'settler') {
          e.preventDefault();
          sfx.found();
          sendCommand({ type: 'FOUND', unit: selectedUnit.id, revision: selectedUnit.revision } as Omit<Command, 'id' | 'turn'>);
        } else if (lower === 's' && selectedUnit.moves > 0) {
          e.preventDefault();
          sfx.click();
          setAttackMode(false);
          sendCommand({ type: 'SKIP', unit: selectedUnit.id, revision: selectedUnit.revision } as Omit<Command, 'id' | 'turn'>);
          cycleFreeUnit(selectedUnit.id);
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
  }, [
    view,
    modal,
    journalOpen,
    cityShotMode,
    attackMode,
    warPromptSeat,
    selectedUnit,
    selectedCity,
    unitAttackTargets.length,
    cycleFreeUnit,
    sendCommand,
    jumpToCoord,
    showToast,
  ]);

  // Smooth WASD / Arrow keys camera panning (classic Civ comfort)
  useEffect(() => {
    if (!view || modal) return;
    const held = new Set<string>();
    let rafId: number | null = null;
    let lastTs = 0;

    const tick = (ts: number) => {
      if (held.size === 0) {
        rafId = null;
        return;
      }
      const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
      lastTs = ts;
      let dx = 0;
      let dy = 0;
      if (held.has('w') || held.has('arrowup')) dy -= 1;
      if (held.has('s') || held.has('arrowdown')) dy += 1;
      if (held.has('a') || held.has('arrowleft')) dx -= 1;
      if (held.has('d') || held.has('arrowright')) dx += 1;
      if (dx !== 0 || dy !== 0) {
        const len = Math.hypot(dx, dy);
        setCamera((c) => {
          const speed = 520 / c.zoom;
          return { ...c, x: c.x + (dx / len) * speed * dt, y: c.y + (dy / len) * speed * dt };
        });
      }
      rafId = requestAnimationFrame(tick);
    };

    const onDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key.toLowerCase();
      // Skip bare 's' when a unit is selected because 'S' is Skip Turn for units
      if (k === 's' && selectedUnit) return;
      if (k === 'w' || k === 'a' || k === 's' || k === 'd' || k.startsWith('arrow')) {
        if (k.startsWith('arrow')) e.preventDefault();
        cancelCameraGlide();
        held.add(k);
        if (rafId === null) {
          lastTs = 0;
          rafId = requestAnimationFrame(tick);
        }
      }
    };
    const onUp = (e: KeyboardEvent) => held.delete(e.key.toLowerCase());
    const onBlur = () => held.clear();

    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [view, modal, selectedUnit, cancelCameraGlide]);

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

  const executeUnitAttack = useCallback(
    (targetKind: 'unit' | 'city', targetId: string, targetRevision: number, targetOwner: string) => {
      if (!view || !selectedUnit || selectedUnit.owner !== view.mySeatId) return;
      const f = previewCombatForecast(view, tileMap, selectedUnit, targetKind, targetId, elapsedSinceViewMs);
      if (f?.reason === 'Нужна война') {
        setWarPromptSeat(targetOwner);
        setAttackMode(false);
        return;
      }
      if (!f || !f.canAttack) {
        showToast(f?.reason ?? 'Невозможно атаковать');
        return;
      }
      if (selectedUnit.ranged > 0) sfx.ranged();
      else sfx.attack();
      setAttackMode(false);
      setWarPromptSeat(null);
      sendCommand({
        type: 'ATTACK',
        unit: selectedUnit.id,
        revision: selectedUnit.revision,
        targetKind,
        targetId,
        targetRevision,
      } as Omit<Command, 'id' | 'turn'>);
    },
    [view, selectedUnit, tileMap, elapsedSinceViewMs, sendCommand, showToast],
  );

  const handleTileClick = (coord: Coord) => {
    if (!view) return;
    const t = tileMap.get(tileKey(coord[0], coord[1]));
    if (!t || t.state === 'hidden') return;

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

    if (attackMode && selectedUnit && selectedUnit.owner === view.mySeatId) {
      const target = unitAttackTargets.find((tgt) => tgt.q === coord[0] && tgt.r === coord[1]);
      if (target) {
        executeUnitAttack(target.kind, target.id, target.revision, target.owner);
        return;
      }
      setAttackMode(false);
      showToast('Режим атаки отменён');
      return;
    }

    const unitsHere = view.units.filter((u) => u.q === coord[0] && u.r === coord[1]);
    const myUnits = unitsHere.filter((u) => u.owner === view.mySeatId);
    const ownCity = view.cities.find((c) => c.q === coord[0] && c.r === coord[1]);

    sfx.click();
    setSelectedTile(coord);
    setDisbandConfirmId(null);
    setCityShotMode(false);
    setAttackMode(false);
    setWarPromptSeat(null);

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
    } else if (unitsHere.length > 0 && !t.city) {
      setSelectedUnitId(unitsHere[0]!.id);
      setSelectedCityId(null);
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
      executeUnitAttack('unit', enemyUnit.id, enemyUnit.revision, enemyUnit.owner);
      return;
    }

    if (enemyCity && !selectedUnit.civilian && hexDist([selectedUnit.q, selectedUnit.r], coord) <= Math.max(1, selectedUnit.range)) {
      executeUnitAttack('city', enemyCity.id, 0, enemyCity.owner);
      return;
    }

    const dist = hexDist([selectedUnit.q, selectedUnit.r], coord);
    setAttackMode(false);
    setWarPromptSeat(null);
    if (dist === 1) {
      sfx.move();
      sendCommand({
        type: 'MOVE',
        unit: selectedUnit.id,
        revision: selectedUnit.revision,
        to: coord,
      } as Omit<Command, 'id' | 'turn'>);
    } else if (dist > 1) {
      sfx.move();
      sendCommand({
        type: 'MOVE_PATH',
        unit: selectedUnit.id,
        revision: selectedUnit.revision,
        to: coord,
      } as Omit<Command, 'id' | 'turn'>);
    }
  };

  // --- SCREEN 1: Entry Form (Warm Illuminated Parchment Atlas) ---
  if (!token) {
    return (
      <EntryFolioScreen
        playerName={playerName}
        setPlayerName={setPlayerName}
        pickedNation={pickedNation}
        setPickedNation={setPickedNation}
        botCount={botCount}
        setBotCount={setBotCount}
        maxTurns={maxTurns}
        setMaxTurns={setMaxTurns}
        seed={seed}
        setSeed={setSeed}
        modifiers={modifiers}
        setModifiers={setModifiers}
        joinRoomId={joinRoomId}
        setJoinRoomId={setJoinRoomId}
        joinInvite={joinInvite}
        setJoinInvite={setJoinInvite}
        busy={busy}
        entryError={entryError}
        onCreateRoom={createRoom}
        onJoinExisting={joinExisting}
      />
    );
  }

  // --- SCREEN 2: Custom Lobby (Warm Parchment Atlas) ---
  if (lobby && !view) {
    const shareUrl = `${window.location.origin}/?room=${lobby.roomId}${inviteCode ? `&invite=${inviteCode}` : ''}`;
    return (
      <CustomLobbyScreen
        lobby={lobby}
        mySeatId={mySeatId}
        inviteCode={inviteCode}
        connected={connected}
        toast={toast}
        onSelectNation={(nationId) => wsRef.current?.send({ kind: 'LOBBY_SELECT_NATION', nation: nationId })}
        onConfig={(patch) => wsRef.current?.send({ kind: 'LOBBY_CONFIG', ...patch })}
        onToggleReady={(ready) => wsRef.current?.send({ kind: 'LOBBY_SET_READY', ready })}
        onStart={() => wsRef.current?.send({ kind: 'LOBBY_START' })}
        onLeave={leaveRoom}
        onCopyLink={() => {
          void navigator.clipboard?.writeText(shareUrl);
          showToast('Ссылка скопирована');
        }}
      />
    );
  }

  // Waiting for initial snapshot
  if (!view) {
    return (
      <div className="lobby-screen">
        <div className="lobby-card" style={{ maxWidth: 360, textAlign: 'center', alignItems: 'center' }}>
          <h2 className="serif" style={{ fontSize: 26, color: 'var(--gold-bright)' }}>Подготовка карты...</h2>
          <button className="btn danger" onClick={leaveRoom}>Сбросить сессию</button>
        </div>
      </div>
    );
  }

  // --- SCREEN 3: Active Match + Brass Atlas HUD ---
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

  // Build grouped Event Journal by turn (newest first), filtered by category
  const journalGroups = (() => {
    const map = new Map<number, FeedEntryView[]>();
    const list = view.feed.slice().reverse().filter((ev) => {
      if (journalFilter === 'all') return true;
      if (journalFilter === 'combat') return ev.kind === 'combat';
      if (journalFilter === 'city') return ev.kind === 'city';
      if (journalFilter === 'diplomacy') return ev.kind === 'diplomacy';
      const low = ev.text.toLowerCase();
      return ev.kind === 'wonder' || ev.kind === 'great_person' || low.includes('технолог') || low.includes('эпох') || low.includes('курс') || low.includes('черт') || low.includes('чудо');
    });
    for (const ev of list) {
      const arr = map.get(ev.turn) ?? [];
      arr.push(ev);
      map.set(ev.turn, arr);
    }
    return Array.from(map.entries()).sort((a, b) => b[0] - a[0]);
  })();

  // Dynamic actionable Civ V medallions (always crisp and clear)
  const urgentMedallions: { id: string; cls: string; icon: IconName; label: string; onClick: () => void; dismissKey?: string }[] = [];
  if (view.phase === 'active' && view.self.alive) {
    if (!view.self.course) {
      urgentMedallions.push({
        id: 'urgent-course',
        cls: 'policy',
        icon: 'flag',
        label: 'Выберите первый курс развития',
        onClick: () => setModal('policy'),
      });
    }
    if (!view.self.currentTech) {
      urgentMedallions.push({
        id: 'urgent-tech',
        cls: 'diplomacy',
        icon: 'science',
        label: 'Выберите технологию для изучения',
        onClick: () => setModal('tech'),
      });
    }
    // Idle manual queue city alert (classic Civ hammer nudge!)
    const idleCities = view.cities.filter((c) => {
      const dk = `${view.turn}:${c.id}`;
      return c.queue.length === 0 && !dismissedIdleKeys.has(dk);
    });
    if (idleCities.length > 0) {
      const firstIdle = idleCities[0]!;
      urgentMedallions.push({
        id: `urgent-idle-${firstIdle.id}`,
        cls: 'wonder',
        icon: 'production',
        label: firstIdle.autoBuilding
          ? `${firstIdle.name}: авто «${firstIdle.autoBuilding.name}»`
          : `${firstIdle.name}: выберите постройку`,
        dismissKey: `${view.turn}:${firstIdle.id}`,
        onClick: () => {
          setSelectedCityId(firstIdle.id);
          setSelectedUnitId(null);
          setSelectedTile([firstIdle.q, firstIdle.r]);
          jumpToCoord([firstIdle.q, firstIdle.r], '#dfc282');
          setModal('city');
        },
      });
    }
    if (shooterCity) {
      urgentMedallions.push({
        id: 'urgent-city-shot',
        cls: 'combat',
        icon: 'target',
        label: `${shooterCity.name}: цель в радиусе обстрела`,
        onClick: () => {
          setSelectedCityId(shooterCity.id);
          setSelectedUnitId(null);
          setSelectedTile([shooterCity.q, shooterCity.r]);
          setCityShotMode(true);
          jumpToCoord([shooterCity.q, shooterCity.r], '#c85a53');
        },
      });
    }
    if (view.self.promotionsReadyCount > 0) {
      urgentMedallions.push({
        id: 'urgent-promo',
        cls: 'wonder',
        icon: 'promote',
        label: `Доступно повышений: ${view.self.promotionsReadyCount}`,
        onClick: jumpToPromotableUnit,
      });
    }
    if (canBuyPolicy && view.self.course) {
      urgentMedallions.push({
        id: 'urgent-policy',
        cls: 'policy',
        icon: 'culture',
        label: 'Доступна новая культурная черта',
        onClick: () => setModal('policy'),
      });
    }
    if (pendingDealsCount > 0) {
      urgentMedallions.push({
        id: 'urgent-deal',
        cls: 'diplomacy',
        icon: 'diplomacy',
        label: `Входящие сделки: ${pendingDealsCount}`,
        onClick: () => setModal('diplomacy'),
      });
    }
  }

  return (
    <div style={{ ['--hud-scale' as string]: hudScale }}>
      <HexMapCanvas
        view={view}
        viewReceivedAt={viewReceivedAt}
        selectedTile={selectedTile}
        selectedUnitId={selectedUnitId}
        selectedCityId={selectedCityId}
        hoveredTile={hoveredTile}
        cityShotMode={cityShotMode}
        attackMode={attackMode}
        focusPulse={focusPulse}
        layers={layers}
        camera={camera}
        onCameraChange={setCamera}
        onManualCameraInput={cancelCameraGlide}
        onViewportSize={(w, h) => setViewportSize({ w, h })}
        onTileClick={handleTileClick}
        onTileRightClick={handleTileRightClick}
        onTileHover={setHoveredTile}
      />

      {view.self.goldenAgeTurns > 0 && <div className="golden-age-vignette" />}
      {!connected && <div className="disconnect-banner">Связь потеряна — переподключение...</div>}
      {turnRibbon && connected && (
        <div className="turn-ribbon tabular">
          <strong>Ход {turnRibbon.turn}</strong>
          <span className="ctx-sub">{turnRibbon.year} · {turnRibbon.era}</span>
          <span style={{ color: 'var(--gold-bright)' }}>{turnRibbon.gold >= 0 ? `+${turnRibbon.gold}` : turnRibbon.gold} зол.</span>
          <span style={{ color: 'var(--science-bright)' }}>+{turnRibbon.science} нау.</span>
          <span style={{ color: 'var(--culture-bright)' }}>+{turnRibbon.culture} кул.</span>
        </div>
      )}
      {celebration && (
        <div className={`celebration-card ${celebration.tone}`} role="status">
          <div className="celebration-kicker">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Icon
                name={celebration.tone === 'natural' ? 'landmark' : celebration.tone === 'era' ? 'crown' : celebration.tone === 'wonder' ? 'wonder' : 'science'}
                size={14}
              />
              {celebration.kicker}
            </span>
            <button className="notif-dismiss" onClick={() => setCelebration(null)} aria-label="Скрыть">
              <Icon name="close" size={14} />
            </button>
          </div>
          <div className="celebration-title">{celebration.title}</div>
          <div className="ctx-sub">{celebration.detail}</div>
          {celebration.quote && <div className="celebration-quote">{celebration.quote}</div>}
        </div>
      )}
      {toast && <div className="hud-toast">{toast}</div>}
      {view.victoryClaims.length > 0 && view.phase !== 'ended' && (
        <div className="victory-banner">
          <Icon name="alert" size={14} />
          <span>
            Заявка на победу: {NATION_BY_ID[view.victoryClaims[0]!.nation as NationId]?.name} ({view.victoryClaims[0]!.kind}) — {view.victoryClaims[0]!.cityName}
          </span>
        </div>
      )}

      <div className="hud-layer">
        {/* TOP-LEFT: Nation Crest, Economy & Research */}
        <div className="hud-top-left">
          <div className="hud-panel hud-resource-bar">
            <button className="hud-nation-btn" onClick={() => setModal('empire')} title="Обзор державы">
              {nationDef && <NationCrest nation={nationDef.id} color={nationDef.color} size={20} />}
              <span>{nationDef?.name}</span>
            </button>
            <div className="hud-sep" />
            <button className="hud-stat gold tabular" onClick={() => setModal('empire')} title="Казна и прирост">
              <Icon name="gold" size={14} />
              <span>{Math.floor(view.self.gold)}</span>
              <span className={`hud-stat-delta ${view.self.goldPerTurn < 0 ? 'neg' : ''}`}>
                {view.self.goldPerTurn >= 0 ? `+${view.self.goldPerTurn}` : view.self.goldPerTurn}
              </span>
            </button>
            <div className="hud-sep" />
            <button className="hud-stat science tabular" onClick={() => setModal('tech')} title="Наука за ход">
              <Icon name="science" size={14} />
              <span>+{view.self.sciencePerTurn}</span>
            </button>
            <div className="hud-sep" />
            <button className="hud-stat culture tabular" onClick={() => setModal('policy')} title="Культура за ход">
              <Icon name="culture" size={14} />
              <span>+{view.self.culturePerTurn}</span>
            </button>
            <div className="hud-sep" />
            <button
              className={`hud-stat tabular ${view.self.happiness >= 0 ? 'ok' : 'danger'}`}
              onClick={() => setModal('empire')}
              title="Счастье державы"
            >
              <Icon name={view.self.happiness >= 0 ? 'happy' : 'unhappy'} size={14} />
              <span>{view.self.happiness >= 0 ? `+${view.self.happiness}` : view.self.happiness}</span>
            </button>
            <div className="hud-sep" />
            <button
              className={`hud-stat tabular golden-age-pill ${view.self.goldenAgeTurns > 0 ? 'active' : ''}`}
              onClick={() => setModal('empire')}
              title={
                view.self.goldenAgeTurns > 0
                  ? `Золотой век: +20% пр. и культ., +1 зол. с золотых клеток (осталось ${view.self.goldenAgeTurns} х.)`
                  : `Очки Золотого века: ${Math.floor(view.self.goldenAgePoints)}/${view.self.goldenAgeNeeded}`
              }
            >
              <Icon name="goldenAge" size={14} />
              <span>
                {view.self.goldenAgeTurns > 0
                  ? `ЗВ: ${view.self.goldenAgeTurns}х`
                  : `${Math.floor(view.self.goldenAgePoints)}/${view.self.goldenAgeNeeded}`}
              </span>
            </button>
          </div>

          <button className="hud-panel hud-research-pill" onClick={() => setModal('tech')} title="Выбрать технологию">
            <Icon name="science" size={14} style={{ color: 'var(--science-bright)' }} />
            <span style={{ whiteSpace: 'nowrap' }}>
              {curTech ? `${curTech.name}${curTechTurns ? ` · ${curTechTurns} х.` : ''}` : 'Выбрать технологию'}
            </span>
            <div className="research-progress">
              <div style={{ width: `${curTechPct}%` }} />
            </div>
          </button>
        </div>

        {/* TOP-RIGHT: Icon Navigation + Notification Bell */}
        <div className="hud-panel hud-top-right">
          <button
            className={`hud-nav-btn ${journalOpen ? 'active' : ''}`}
            onClick={() => {
              sfx.click();
              setJournalOpen((open) => {
                const next = !open;
                if (next) setUnreadCount(0);
                return next;
              });
            }}
            title="Летопись событий и уведомления"
            aria-label="Летопись событий"
          >
            <Icon name="bell" size={16} />
            {unreadCount > 0 && <span className="hud-badge brass">{unreadCount > 99 ? '99' : unreadCount}</span>}
          </button>
          <div className="hud-sep" style={{ margin: '0 2px' }} />
          <button className={`hud-nav-btn ${modal === 'empire' ? 'active' : ''}`} onClick={() => { setJournalOpen(false); setModal('empire'); }} title="Города и держава" aria-label="Города и держава">
            <Icon name="city" size={16} />
          </button>
          <button className={`hud-nav-btn ${modal === 'army' ? 'active' : ''}`} onClick={() => { setJournalOpen(false); setModal('army'); }} title="Войска" aria-label="Войска">
            <Icon name="army" size={16} />
          </button>
          <button className={`hud-nav-btn ${modal === 'victory' ? 'active' : ''}`} onClick={() => { setJournalOpen(false); setModal('victory'); }} title="Победы и чудеса" aria-label="Победы и чудеса">
            <Icon name="trophy" size={16} />
          </button>
          <button className={`hud-nav-btn ${modal === 'chat' ? 'active' : ''}`} onClick={() => { setJournalOpen(false); setModal('chat'); }} title="Чат" aria-label="Чат">
            <Icon name="chat" size={16} />
          </button>
          <button className={`hud-nav-btn ${modal === 'diplomacy' ? 'active' : ''}`} onClick={() => { setJournalOpen(false); setModal('diplomacy'); }} title="Дипломатия" aria-label="Дипломатия">
            <Icon name="diplomacy" size={16} />
            {pendingDealsCount > 0 && <span className="hud-badge">{pendingDealsCount}</span>}
          </button>
          <button className={`hud-nav-btn ${modal === 'help' ? 'active' : ''}`} onClick={() => { setJournalOpen(false); setModal('help'); }} title="Цивилопедия и клавиши" aria-label="Справка">
            <Icon name="help" size={16} />
          </button>
          <button className={`hud-nav-btn ${modal === 'settings' ? 'active' : ''}`} onClick={() => { setJournalOpen(false); setModal('settings'); }} title="Настройки" aria-label="Настройки">
            <Icon name="settings" size={16} />
          </button>
        </div>

        {/* RIGHT-EDGE: Civ V–Style Notification Medallions (hidden when Event Journal drawer is open) */}
        {!journalOpen && (
          <div className="notif-medallion-stack" aria-label="Уведомления">
            {urgentMedallions.map((u) => (
              <div key={u.id} className="notif-medallion-row">
                <div className={`notif-label-strip ${u.cls}`}>
                  <button
                    className="notif-label-btn"
                    onClick={() => {
                      sfx.click();
                      u.onClick();
                    }}
                  >
                    {u.label}
                  </button>
                  {u.dismissKey && (
                    <button
                      className="notif-dismiss"
                      aria-label="Скрыть на этот ход"
                      onClick={() => {
                        setDismissedIdleKeys((prev) => {
                          const next = new Set(prev);
                          next.add(u.dismissKey!);
                          return next;
                        });
                      }}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  )}
                </div>
                <button
                  className={`notif-medallion ${u.cls}`}
                  title={u.label}
                  aria-label={u.label}
                  onClick={() => {
                    sfx.click();
                    u.onClick();
                  }}
                >
                  <Icon name={u.icon} size={17} />
                </button>
              </div>
            ))}

            {notifications.length >= 2 && (
              <button
                className="notif-clear-all"
                onClick={() => {
                  sfx.click();
                  setNotifications([]);
                }}
              >
                Скрыть все ({notifications.length})
              </button>
            )}

            {notifications.map((n) => {
              const cat = notifCategory(n.kind, n.text);
              return (
                <div
                  key={n.id}
                  className="notif-medallion-row"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setNotifications((cur) => cur.filter((x) => x.id !== n.id));
                  }}
                >
                  <div className={`notif-label-strip ${cat.cls}`}>
                    <button
                      className="notif-label-btn"
                      title={n.coord ? `${n.text} (клик — перейти на карту)` : n.text}
                      onClick={() => {
                        sfx.click();
                        if (n.coord) jumpToCoord(n.coord, n.kind === 'combat' ? '#c85a53' : '#dfc282');
                        else setJournalOpen(true);
                        setNotifications((cur) => cur.filter((x) => x.id !== n.id));
                      }}
                    >
                      {n.text}
                    </button>
                    <button
                      className="notif-dismiss"
                      aria-label="Скрыть уведомление"
                      onClick={() => setNotifications((cur) => cur.filter((x) => x.id !== n.id))}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </div>
                  <button
                    className={`notif-medallion ${cat.cls}`}
                    title={n.coord ? `${n.text} (клик — перейти)` : n.text}
                    onClick={() => {
                      sfx.click();
                      if (n.coord) jumpToCoord(n.coord, n.kind === 'combat' ? '#c85a53' : '#dfc282');
                      else setJournalOpen(true);
                      setNotifications((cur) => cur.filter((x) => x.id !== n.id));
                    }}
                  >
                    <Icon name={cat.icon} size={17} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Non-modal Slide-out Event Journal Drawer */}
        {journalOpen && (
          <aside className="hud-panel journal-drawer" aria-label="Летопись событий">
            <div className="journal-header">
              <h3>
                <Icon name="journal" size={17} />
                <span>Летопись событий</span>
              </h3>
              <button className="btn btn-xs" onClick={() => setJournalOpen(false)} aria-label="Закрыть летопись">
                <Icon name="close" size={13} />
              </button>
            </div>
            <div className="journal-filter-bar" role="tablist">
              {([
                ['all', 'Все'],
                ['combat', 'Бой'],
                ['city', 'Города'],
                ['science', 'Наука/Чудеса'],
                ['diplomacy', 'Дипл.'],
              ] as const).map(([fid, label]) => (
                <button
                  key={fid}
                  role="tab"
                  aria-selected={journalFilter === fid}
                  className={`journal-filter-btn ${journalFilter === fid ? 'active' : ''}`}
                  onClick={() => setJournalFilter(fid)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="journal-body">
              {journalGroups.length === 0 ? (
                <div className="ctx-sub" style={{ padding: '18px 12px', textAlign: 'center' }}>
                  Событий пока нет.
                </div>
              ) : (
                journalGroups.map(([turnNum, items]) => (
                  <div key={turnNum}>
                    <div className="journal-turn-group tabular">
                      Ход {turnNum} · {formatGameYear(turnNum, view.maxTurns)}
                    </div>
                    {items.map((ev) => {
                      const cat = notifCategory(ev.kind, ev.text);
                      const clickable = Boolean(ev.coord);
                      return (
                        <button
                          key={ev.id}
                          className={`journal-row ${clickable ? 'clickable' : ''}`}
                          onClick={() => {
                            if (ev.coord) {
                              sfx.click();
                              jumpToCoord(ev.coord, ev.kind === 'combat' ? '#c85a53' : '#dfc282');
                            }
                          }}
                          title={ev.coord ? 'Перейти к событию на карте' : undefined}
                        >
                          <span className={`journal-dot ${cat.cls}`}>
                            <Icon name={cat.icon} size={12} />
                          </span>
                          <span style={{ flex: 1 }}>{ev.text}</span>
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </aside>
        )}

        {/* BOTTOM-LEFT: Context Panel + Combat Forecast */}
        <div className="hud-bottom-left">
          {selectedUnit ? (
            <div className="hud-panel hud-context-card">
              <div className="ctx-header">
                <button
                  className="ctx-portrait"
                  style={{
                    borderColor: NATION_BY_ID[view.seats.find((s) => s.id === selectedUnit.owner)?.nation as NationId]?.color,
                  }}
                  title="Центрировать на отряде (Space)"
                  onClick={() => jumpToCoord([selectedUnit.q, selectedUnit.r], '#dfc282')}
                >
                  <UnitGlyph type={selectedUnit.type} size={22} />
                </button>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="ctx-title" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span>{selectedUnit.displayName}</span>
                    {selectedUnit.owner === view.mySeatId && !selectedUnit.fortified && !selectedUnit.autoExplore && (
                      selectedUnit.moves > 0 && !selectedUnit.skipped
                        ? <span className="status-badge ready">Готов</span>
                        : <span className="status-badge muted">Походил</span>
                    )}
                    {selectedUnit.owner === view.mySeatId && Math.max(0, selectedUnit.cooldownLeftMs - elapsedSinceViewMs) > 0 && (
                      <span className="status-badge gold tabular">
                        <Icon name="timer" size={10} /> {(Math.max(0, selectedUnit.cooldownLeftMs - elapsedSinceViewMs) / 1000).toFixed(1)} с
                      </span>
                    )}
                    {selectedUnit.fortified && (
                      <span className="status-badge">
                        <Icon name="shield" size={10} /> +{selectedUnit.fortifiedTurns >= 2 ? 40 : 20}%
                      </span>
                    )}
                    {selectedUnit.autoExplore && (
                      <span className="status-badge info">
                        <Icon name="compass" size={10} /> Авторазв.
                      </span>
                    )}
                    {selectedUnit.promotionsReady > 0 && (
                      <span className="status-badge gold">
                        <Icon name="promote" size={10} /> Повыш.
                      </span>
                    )}
                    {selectedUnit.owner === view.mySeatId && (
                      <button
                        className="btn btn-xs"
                        style={{ marginLeft: 'auto' }}
                        onClick={() => cycleFreeUnit()}
                        title="Следующий свободный отряд (Tab)"
                      >
                        <Icon name="next" size={12} /> ({view.self.freeUnitsCount})
                      </button>
                    )}
                  </div>
                  {selectedUnit.owner !== view.mySeatId && (() => {
                    const oSeat = view.seats.find((s) => s.id === selectedUnit.owner);
                    const oNat = oSeat ? NATION_BY_ID[oSeat.nation as NationId] : undefined;
                    if (!oSeat || !oNat) return null;
                    return (
                      <div className="faction-dossier-bar" style={{ margin: '5px 0 4px' }}>
                        <span
                          style={{
                            width: 24,
                            height: 24,
                            borderRadius: '50%',
                            background: oNat.color,
                            border: `1.5px solid ${oNat.secondaryColor}`,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}
                        >
                          <NationCrest nation={oNat.id} color="#faf4e6" size={14} />
                        </span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span>{oNat.name}</span>
                            <span className="status-badge" style={oSeat.relation === 'war' ? { borderColor: 'var(--danger)', color: 'var(--danger-bright)' } : {}}>
                              {oSeat.relation === 'war' ? 'Война' : 'Мир'}
                            </span>
                          </div>
                          <div className="ctx-sub" style={{ fontSize: 10.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {oSeat.displayName} · {oNat.traitName}
                          </div>
                        </div>
                        <button className="btn btn-xs" onClick={() => setModal('diplomacy')} title="Открыть дипломатию">
                          <Icon name="diplomacy" size={12} />
                        </button>
                      </div>
                    );
                  })()}
                  <div className="hp-bar" style={{ margin: '4px 0' }}>
                    <div
                      className={selectedUnit.hp < 35 ? 'low' : selectedUnit.hp < 65 ? 'mid' : ''}
                      style={{ width: `${selectedUnit.hp}%` }}
                    />
                  </div>
                  <div className="ctx-stat-row tabular">
                    <span>{selectedUnit.hp}/100 HP</span>
                    <span className="ctx-stat-chip">
                      <Icon name="army" size={12} /> {selectedUnit.ranged > 0 ? `${selectedUnit.melee}/${selectedUnit.ranged}` : selectedUnit.melee}
                    </span>
                    <span className="ctx-stat-chip">
                      <Icon name="move" size={12} /> {selectedUnit.moves}/{selectedUnit.maxMoves}
                    </span>
                  </div>
                  {!selectedUnit.civilian && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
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
              {selectedUnit.owner === view.mySeatId && warPromptSeat && (() => {
                const wSeat = view.seats.find((s) => s.id === warPromptSeat);
                const wNat = wSeat ? NATION_BY_ID[wSeat.nation as NationId] : undefined;
                if (!wSeat || wSeat.relation === 'war') return null;
                return (
                  <div className="war-confirm-bar">
                    <span>
                      Объявить войну <strong>{wNat?.name ?? wSeat.displayName}</strong>?
                    </span>
                    <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                      <button
                        className="btn btn-xs danger"
                        onClick={() => {
                          sfx.attack();
                          sendCommand({ type: 'WAR', targetSeat: wSeat.id } as Omit<Command, 'id' | 'turn'>);
                          setWarPromptSeat(null);
                          showToast(`Война объявлена: ${wNat?.name ?? wSeat.displayName}`);
                        }}
                      >
                        Война
                      </button>
                      <button className="btn btn-xs" onClick={() => setWarPromptSeat(null)}>Отмена</button>
                    </div>
                  </div>
                );
              })()}
              {selectedUnit.owner === view.mySeatId && attackMode && (
                <div className="ctx-sub" style={{ color: 'var(--danger-bright)', fontSize: 11.5 }}>
                  Выберите подсвеченную цель на карте для удара (Esc — отмена)
                </div>
              )}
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
                        <Icon name="promote" size={12} /> {promo.name}
                      </button>
                    );
                  })}
                </div>
              )}
              {selectedUnit.owner === view.mySeatId && (
                <div className="ctx-actions">
                  {!selectedUnit.civilian && unitAttackTargets.length > 0 && (
                    <button
                      className={`btn btn-xs danger ${attackMode ? 'pulsing' : ''}`}
                      title="Выбрать цель на карте (Q) или атаковать через ПКМ"
                      onClick={() => {
                        sfx.click();
                        setAttackMode((m) => !m);
                      }}
                    >
                      <Icon name={attackMode ? 'close' : 'war'} size={12} />
                      {attackMode ? 'Отмена' : `Атаковать (${unitAttackTargets.length})`}
                      {!attackMode && <span className="kbd">Q</span>}
                    </button>
                  )}
                  {selectedUnit.type === 'settler' && (
                    <button
                      className="btn btn-xs primary"
                      title="Горячая клавиша: B"
                      onClick={() => {
                        sfx.found();
                        sendCommand({ type: 'FOUND', unit: selectedUnit.id, revision: selectedUnit.revision } as Omit<Command, 'id' | 'turn'>);
                      }}
                    >
                      <Icon name="flag" size={12} /> Основать <span className="kbd">B</span>
                    </button>
                  )}
                  {!selectedUnit.civilian && selectedUnit.hp < 100 && (
                    <button
                      className="btn btn-xs primary"
                      title="Укрепить для ускоренного лечения (H)"
                      onClick={() => {
                        sfx.fortify();
                        sendCommand({ type: 'FORTIFY', unit: selectedUnit.id, revision: selectedUnit.revision } as Omit<Command, 'id' | 'turn'>);
                        showToast('Отряд укреплён для лечения');
                      }}
                    >
                      <Icon name="heal" size={12} /> Лечить <span className="kbd">H</span>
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
                      <Icon name="shield" size={12} /> Укрепить <span className="kbd">F</span>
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
                    <Icon name="compass" size={12} /> {selectedUnit.autoExplore ? 'Стоп' : 'Разведка'} <span className="kbd">E</span>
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
                    <Icon name="skip" size={12} /> <span className="kbd">S</span>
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
                      <Icon name="upgrade" size={12} /> {UNIT_TYPES[ut].name} <span className="kbd">U</span>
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
                      aria-label="Распустить отряд"
                      onClick={() => setDisbandConfirmId(selectedUnit.id)}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  )}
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
                    title="Центрировать на городе (Space)"
                    onClick={() => jumpToCoord([selectedCity.q, selectedCity.r], '#dfc282')}
                  >
                    <Icon name={selectedCity.originalCapitalOf ? 'capital' : 'city'} size={22} style={{ color: 'var(--gold-bright)' }} />
                  </button>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="ctx-title" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span>
                        {selectedCity.name} <span className="tabular" style={{ fontFamily: 'var(--font-sans)', fontSize: 13, color: 'var(--text-muted)' }}>({selectedCity.population})</span>
                      </span>
                      {view.cities.length > 1 && (() => {
                        const ci = view.cities.findIndex((c) => c.id === selectedCity.id);
                        const prev = view.cities[(ci - 1 + view.cities.length) % view.cities.length]!;
                        const next = view.cities[(ci + 1) % view.cities.length]!;
                        return (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <button
                              className="city-cycle-btn"
                              title={`Предыдущий город: ${prev.name}`}
                              onClick={() => { sfx.click(); setSelectedCityId(prev.id); setSelectedTile([prev.q, prev.r]); jumpToCoord([prev.q, prev.r], '#dfc282'); }}
                            >
                              <Icon name="chevronLeft" size={13} />
                            </button>
                            <button
                              className="city-cycle-btn"
                              title={`Следующий город: ${next.name}`}
                              onClick={() => { sfx.click(); setSelectedCityId(next.id); setSelectedTile([next.q, next.r]); jumpToCoord([next.q, next.r], '#dfc282'); }}
                            >
                              <Icon name="chevronRight" size={13} />
                            </button>
                          </span>
                        );
                      })()}
                    </div>
                    <div className="ctx-stat-row tabular">
                      <span>Еда {selectedCity.netFood >= 0 ? '+' : ''}{selectedCity.netFood}</span>
                      <span>Пр. +{selectedCity.netProduction}</span>
                      <span>HP {selectedCity.hp}/{selectedCity.maxHp}</span>
                      <span>Сила {selectedCity.strength}</span>
                    </div>
                    <div className="ctx-sub" style={{ marginTop: 2 }}>
                      {cityShotMode
                        ? 'Кликните по вражескому отряду в радиусе 2 (Esc — отмена)'
                        : selectedCity.queue[0]
                          ? `${selectedCity.queue[0].name} (${selectedCity.queue[0].turnsLeft} х.)`
                          : selectedCity.autoBuilding
                            ? `Авто: ${selectedCity.autoBuilding.name} (${selectedCity.autoBuilding.turnsLeft} х.)`
                            : 'Очередь свободна'}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                  <button
                    className="btn gold"
                    style={{ width: '100%', minHeight: 38, fontSize: 13.5, fontWeight: 700, justifyContent: 'center' }}
                    onClick={() => setModal('city')}
                  >
                    <Icon name="production" size={14} /> Открыть стройку / Купить
                  </button>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <select
                      className="select"
                      style={{ flex: 1, fontSize: 12.5, padding: '5px 30px 5px 9px' }}
                      value={selectedCity.profile}
                      onChange={(e) =>
                        sendCommand({ type: 'PROFILE', city: selectedCity.id, profile: e.target.value as CityProfileId } as Omit<Command, 'id' | 'turn'>)
                      }
                    >
                      {CITY_PROFILES.map((p) => (
                        <option key={p.id} value={p.id}>Фокус: {p.name}</option>
                      ))}
                    </select>
                    {selectedCity.canShoot ? (
                      enemiesInRange.length > 0 ? (
                        <button
                          className={`btn btn-xs danger ${cityShotMode ? 'pulsing' : ''}`}
                          style={{ minHeight: 30, padding: '4px 10px' }}
                          title="Выберите цель в радиусе 2 на карте (или ПКМ по врагу)"
                          onClick={() => {
                            sfx.click();
                            setCityShotMode((m) => !m);
                          }}
                        >
                          <Icon name={cityShotMode ? 'close' : 'target'} size={13} />
                          {cityShotMode ? 'Отмена' : `Выстрел (${enemiesInRange.length})`}
                        </button>
                      ) : (
                        <button className="btn btn-xs" style={{ minHeight: 30 }} disabled title="Врагов в радиусе 2 нет">
                          <Icon name="target" size={12} /> Нет цели
                        </button>
                      )
                    ) : (
                      <button className="btn btn-xs" style={{ minHeight: 30 }} disabled title="Город уже стрелял в этот ход (или пауза 5 с)">
                        <Icon name="target" size={12} /> Перезарядка
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })() : selectedTileObj?.city && selectedTileObj.city.owner !== view.mySeatId ? (() => {
            const fc = selectedTileObj.city;
            const oSeat = view.seats.find((s) => s.id === fc.owner);
            const oNat = oSeat ? NATION_BY_ID[oSeat.nation as NationId] : undefined;
            return (
              <div className="hud-panel hud-context-card">
                <div className="ctx-header">
                  <span
                    className="ctx-portrait"
                    style={{
                      background: oNat?.color ?? '#4a3d2b',
                      borderColor: oNat?.secondaryColor ?? '#dfc282',
                    }}
                  >
                    {oNat ? <NationCrest nation={oNat.id} color="#faf4e6" size={24} /> : <Icon name="city" size={20} />}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="ctx-title" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span>{fc.name}</span>
                      <span className="status-badge muted tabular">Нас. {fc.population}</span>
                      {fc.originalCapitalOf && <span className="status-badge gold">Столица</span>}
                      {fc.hasWalls && <span className="status-badge">Стены</span>}
                    </div>
                    <div className="ctx-sub" style={{ fontSize: 12, marginTop: 2 }}>
                      {oNat?.name ?? 'Чужая держава'} · {oSeat?.displayName ?? ''}
                      {oSeat?.relation === 'war' ? ' · Война' : ' · Мир'}
                    </div>
                    <div className="hp-bar" style={{ margin: '5px 0 3px' }}>
                      <div style={{ width: `${Math.max(0, Math.round((fc.hp / Math.max(1, fc.maxHp)) * 100))}%`, background: fc.hp < fc.maxHp * 0.4 ? 'var(--danger)' : 'var(--ok)' }} />
                    </div>
                    <div className="ctx-stat-row tabular">
                      <span>HP {fc.hp}/{fc.maxHp}</span>
                      <span>Сила {fc.strength}</span>
                      {selectedTileObj.state === 'explored' && <span className="ctx-sub">разведан х.{fc.seenTurn}</span>}
                    </div>
                  </div>
                </div>
                {oNat && (
                  <div className="faction-dossier-bar">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--gold-bright)' }}>{oNat.traitName}</div>
                      <div className="ctx-sub" style={{ fontSize: 11 }}>{oNat.traitDescription}</div>
                    </div>
                    <button className="btn btn-xs gold" onClick={() => setModal('diplomacy')}>
                      <Icon name="diplomacy" size={12} /> Дипломатия
                    </button>
                  </div>
                )}
              </div>
            );
          })() : selectedTileObj && selectedTileObj.terrain ? (() => {
            const tDef = TERRAINS[selectedTileObj.terrain as TerrainId];
            const impId = tDef?.improvement;
            const impDef = impId ? IMPROVEMENTS[impId] : null;
            const impCost = (view.self.policies.citizenship ?? 0) >= 2 ? DISCOUNTED_IMPROVEMENT_COST : IMPROVEMENT_COST;
            const rCost = view.self.nation === 'rome' ? ROME_ROAD_COST : ROAD_COST;
            const impBonusText = impDef
              ? Object.entries(impDef.bonus)
                  .map(([k, v]) => `+${v} ${k === 'food' ? 'Еды' : k === 'production' ? 'Пр.' : 'Зол.'}`)
                  .join(', ')
              : '';
            const ownerSeat = selectedTileObj.ownerSeat && selectedTileObj.ownerSeat !== view.mySeatId
              ? view.seats.find((s) => s.id === selectedTileObj.ownerSeat)
              : null;
            const ownerNat = ownerSeat ? NATION_BY_ID[ownerSeat.nation as NationId] : undefined;
            return (
              <div className="hud-panel hud-context-card">
                <div>
                  <div className="ctx-title" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span>{tDef?.name}</span>
                    {selectedTileObj.resource && (
                      <span className="ctx-sub" style={{ fontFamily: 'var(--font-sans)', fontSize: 13 }}>
                        · {RESOURCES[selectedTileObj.resource as ResourceId]?.name}
                      </span>
                    )}
                    {selectedTileObj.ruins && (
                      <span className="status-badge gold">
                        <Icon name="ruins" size={11} /> Руины
                      </span>
                    )}
                  </div>
                  <div className="ctx-sub tabular">
                    Еда {tDef?.food} · Пр. {tDef?.production} · Зол. {tDef?.gold}
                    {(tDef?.defenseBonus ?? 0) > 0
                      ? ` · Защ. +${Math.round((tDef?.defenseBonus ?? 0) * 100)}%`
                      : ''}
                    {selectedTileObj.improvement ? ` · ${IMPROVEMENTS[selectedTileObj.improvement as keyof typeof IMPROVEMENTS]?.name}` : ''}
                    {selectedTileObj.road ? ' · Дорога' : ''}
                  </div>
                </div>

                {ownerSeat && ownerNat && (
                  <div className="faction-dossier-bar">
                    <span
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: '50%',
                        background: ownerNat.color,
                        border: `1.5px solid ${ownerNat.secondaryColor}`,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <NationCrest nation={ownerNat.id} color="#faf4e6" size={14} />
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 700 }}>
                        {ownerNat.name} <span className="ctx-sub" style={{ fontWeight: 400 }}>({ownerSeat.relation === 'war' ? 'Война' : 'Мир'})</span>
                      </div>
                      <div className="ctx-sub" style={{ fontSize: 11 }}>{ownerNat.traitName}</div>
                    </div>
                    <button className="btn btn-xs" onClick={() => setModal('diplomacy')}>
                      <Icon name="diplomacy" size={12} />
                    </button>
                  </div>
                )}

                <div className="tile-action-grid">
                  {selectedTileObj.ownerSeat === view.mySeatId && selectedTileObj.ownerCity && (
                    <>
                      <button
                        className={`tile-big-btn ${selectedTileObj.lockedByCity ? 'active' : ''}`}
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
                        <Icon name={selectedTileObj.lockedByCity ? 'unlock' : 'lock'} size={16} />
                        <div>
                          <div className="tile-big-title">{selectedTileObj.lockedByCity ? 'Открепить жителя' : 'Закрепить жителя'}</div>
                          <div className="tile-big-sub">{selectedTileObj.workedByCity ? 'Сейчас обрабатывается' : 'Назначить работу'}</div>
                        </div>
                      </button>

                      {!selectedTileObj.improvement && impDef && (
                        <button
                          className="tile-big-btn gold"
                          disabled={view.self.gold < impCost}
                          onClick={() => {
                            sfx.coin();
                            sendCommand({ type: 'IMPROVE', to: [selectedTileObj.q, selectedTileObj.r], kind: 'improvement' } as Omit<Command, 'id' | 'turn'>);
                          }}
                        >
                          <Icon name="production" size={16} style={{ color: 'var(--gold-bright)' }} />
                          <div>
                            <div className="tile-big-title">{impDef.name} ({impCost} зол.)</div>
                            <div className="tile-big-sub">{impBonusText}</div>
                          </div>
                        </button>
                      )}

                      {!selectedTileObj.road && tDef?.passableLand && (
                        <button
                          className="tile-big-btn"
                          disabled={view.self.gold < rCost}
                          onClick={() => {
                            sfx.coin();
                            sendCommand({ type: 'IMPROVE', to: [selectedTileObj.q, selectedTileObj.r], kind: 'road' } as Omit<Command, 'id' | 'turn'>);
                          }}
                        >
                          <Icon name="road" size={16} />
                          <div>
                            <div className="tile-big-title">Дорога ({rCost} зол.)</div>
                            <div className="tile-big-sub">−50% расхода хода</div>
                          </div>
                        </button>
                      )}
                    </>
                  )}
                  {!selectedTileObj.ownerSeat && view.cities.some((c) => hexDist([c.q, c.r], [selectedTileObj.q, selectedTileObj.r]) <= 2) && (
                    <button
                      className="tile-big-btn gold"
                      style={{ gridColumn: '1 / -1' }}
                      disabled={view.self.gold < getBuyTileCost(view.self.nation)}
                      onClick={() => {
                        const nearCity = view.cities.find((c) => hexDist([c.q, c.r], [selectedTileObj.q, selectedTileObj.r]) <= 2)!;
                        sfx.coin();
                        sendCommand({ type: 'BUY_TILE', city: nearCity.id, to: [selectedTileObj.q, selectedTileObj.r] } as Omit<Command, 'id' | 'turn'>);
                      }}
                    >
                      <Icon name="gold" size={16} style={{ color: 'var(--gold-bright)' }} />
                      <div>
                        <div className="tile-big-title">Купить клетку ({getBuyTileCost(view.self.nation)} зол.)</div>
                        <div className="tile-big-sub">Расширить границы державы</div>
                      </div>
                    </button>
                  )}
                </div>
              </div>
            );
          })() : view.self.freeUnitsCount > 0 ? (
            <button className="hud-panel free-unit-pill" onClick={() => cycleFreeUnit()}>
              <Icon name="next" size={14} style={{ color: 'var(--gold-bright)' }} />
              <span>Свободных отрядов: <strong className="tabular">{view.self.freeUnitsCount}</strong></span>
            </button>
          ) : null}

          {forecast && (() => {
            const defCurHp = forecast.defenderHpAfter + forecast.attackerDamage;
            const defMaxHp = forecast.targetKind === 'city' ? Math.max(100, defCurHp) : 100;
            const defRemPct = Math.max(0, Math.min(100, (forecast.defenderHpAfter / defMaxHp) * 100));
            const defLossPct = Math.max(0, Math.min(100 - defRemPct, (forecast.attackerDamage / defMaxHp) * 100));
            const attRemPct = Math.max(0, Math.min(100, forecast.attackerHpAfter));
            const attLossPct = Math.max(0, Math.min(100 - attRemPct, forecast.defenderDamage));
            const outcome =
              forecast.defenderHpAfter <= 0 && forecast.attackerHpAfter > 0
                ? { cls: 'lethal', label: 'Уничтожит' }
                : forecast.attackerHpAfter <= 0
                  ? { cls: 'risky', label: 'Погибнет!' }
                  : forecast.ranged || forecast.attackerDamage > forecast.defenderDamage * 1.25
                    ? { cls: 'favorable', label: 'Выгодно' }
                    : forecast.defenderDamage > forecast.attackerDamage * 1.2
                      ? { cls: 'risky', label: 'Опасно' }
                      : { cls: 'favorable', label: 'Размен' };

            return (
              <div className="hud-panel hud-forecast-card">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <div className="ctx-sub" style={{ fontSize: 11 }}>
                    {forecast.terrainLabel}
                    {forecast.terrainBonusPct > 0 ? ` +${forecast.terrainBonusPct}%` : ''}
                    {forecast.riverPenalty ? ' · Река +20%' : ''}
                    {forecast.garrisonBonus ? ' · Гарнизон +20%' : ''}
                  </div>
                  <span className={`forecast-outcome ${outcome.cls}`}>{outcome.label}</span>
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
                <div className="forecast-hp-row">
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600, fontSize: 12 }}>
                    <span>{forecast.targetName}</span>
                    <span style={{ color: 'var(--danger-bright)' }} className="tabular">
                      −{forecast.attackerDamage} <span className="ctx-sub">({forecast.defenderHpAfter} HP)</span>
                    </span>
                  </div>
                  <div className="forecast-hp-track">
                    <div className="forecast-hp-remain" style={{ width: `${defRemPct}%`, background: 'var(--ok)' }} />
                    <div className="forecast-hp-loss" style={{ left: `${defRemPct}%`, width: `${defLossPct}%` }} />
                  </div>
                </div>
                <div className="forecast-hp-row">
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600, fontSize: 12 }}>
                    <span>{forecast.attackerName}</span>
                    <span style={{ color: 'var(--gold-bright)' }} className="tabular">
                      {forecast.defenderDamage > 0 ? `−${forecast.defenderDamage}` : '0'}{' '}
                      <span className="ctx-sub">({forecast.attackerHpAfter} HP)</span>
                    </span>
                  </div>
                  <div className="forecast-hp-track">
                    <div className="forecast-hp-remain" style={{ width: `${attRemPct}%`, background: attRemPct > 35 ? 'var(--ok)' : 'var(--amber)' }} />
                    <div className="forecast-hp-loss" style={{ left: `${attRemPct}%`, width: `${attLossPct}%` }} />
                  </div>
                </div>
                {forecast.reason && <div style={{ color: 'var(--danger-bright)', fontSize: 11, fontWeight: 600 }}>{forecast.reason}</div>}
              </div>
            );
          })()}
        </div>

        {/* BOTTOM-RIGHT: Hover Tooltip + Smart Action + Turn, Year, Timer, Ready & Minimap */}
        <div className="hud-br-stack">
          {hoveredTileObj && hoveredTileObj.terrain && hoveredTileObj.state !== 'hidden' && (() => {
            const nw = hoveredTileObj.naturalWonder ? NATURAL_WONDER_BY_ID[hoveredTileObj.naturalWonder as NaturalWonderId] : null;
            const hUnit = view.units.find((u) => u.q === hoveredTileObj.q && u.r === hoveredTileObj.r);
            const hUnitSeat = hUnit ? view.seats.find((s) => s.id === hUnit.owner) : null;
            const hUnitNation = hUnitSeat ? NATION_BY_ID[hUnitSeat.nation as NationId] : null;
            const hCity = hoveredTileObj.city;
            const hCitySeat = hCity ? view.seats.find((s) => s.id === hCity.owner) : null;
            const hCityNation = hCitySeat ? NATION_BY_ID[hCitySeat.nation as NationId] : null;
            return (
              <div className="hud-panel tile-tooltip">
                <div style={{ fontWeight: 600, fontSize: 12, display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                  <span>{TERRAINS[hoveredTileObj.terrain as TerrainId]?.name}</span>
                  {hoveredTileObj.resource ? <span className="ctx-sub">· {RESOURCES[hoveredTileObj.resource as ResourceId]?.name}</span> : null}
                  {hoveredTileObj.ruins ? (
                    <span style={{ color: 'var(--gold-bright)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                      · <Icon name="ruins" size={12} /> Руины
                    </span>
                  ) : null}
                </div>
                {nw && (
                  <div style={{ fontSize: 11.5, color: nw.color, display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
                    <Icon name="landmark" size={12} />
                    <strong>{nw.name}</strong>
                    <span className="ctx-sub tabular" style={{ fontSize: 10.5 }}>
                      ({[
                        nw.food ? `+${nw.food} ед.` : '',
                        nw.production ? `+${nw.production} пр.` : '',
                        nw.gold ? `+${nw.gold} зол.` : '',
                        nw.science ? `+${nw.science} нау.` : '',
                        nw.culture ? `+${nw.culture} кул.` : '',
                        nw.happiness ? `+${nw.happiness} сч.` : '',
                      ].filter(Boolean).join(', ')})
                    </span>
                  </div>
                )}
                <div className="ctx-sub tabular" style={{ fontSize: 11 }}>
                  Еда {TERRAINS[hoveredTileObj.terrain as TerrainId]?.food} · Пр. {TERRAINS[hoveredTileObj.terrain as TerrainId]?.production} · Зол. {TERRAINS[hoveredTileObj.terrain as TerrainId]?.gold}
                  {(TERRAINS[hoveredTileObj.terrain as TerrainId]?.defenseBonus ?? 0) > 0
                    ? ` · Защ. +${Math.round((TERRAINS[hoveredTileObj.terrain as TerrainId]?.defenseBonus ?? 0) * 100)}%`
                    : ''}
                  {hoveredTileObj.rivers?.length ? ' · Река' : ''}
                  {hoveredTileObj.improvement ? ` · ${IMPROVEMENTS[hoveredTileObj.improvement as keyof typeof IMPROVEMENTS]?.name}` : ''}
                  {hoveredTileObj.road ? ' · Дорога' : ''}
                </div>
                {hCity && (
                  <div className="ctx-sub tabular" style={{ fontSize: 11, marginTop: 3, paddingTop: 3, borderTop: '1px solid var(--brass-line)' }}>
                    <span style={{ color: hCityNation?.color ?? 'var(--text-main)', fontWeight: 600 }}>{hCity.name}</span>
                    {' '}({hCityNation?.name}) · HP {hCity.hp}/{hCity.maxHp} · Сила {hCity.strength}
                    {hCity.owner !== view.mySeatId && hCitySeat ? ` · ${hCitySeat.relation === 'war' ? 'Война' : 'Мир'}` : ''}
                  </div>
                )}
                {hUnit && (
                  <div className="ctx-sub tabular" style={{ fontSize: 11, marginTop: 2, paddingTop: hCity ? 0 : 3, borderTop: hCity ? 'none' : '1px solid var(--brass-line)' }}>
                    <span style={{ color: hUnitNation?.color ?? 'var(--text-main)', fontWeight: 600 }}>{hUnit.displayName}</span>
                    {' '}({hUnitNation?.name}) · HP {hUnit.hp} · {hUnit.ranged > 0 ? `${hUnit.melee}/${hUnit.ranged}` : hUnit.melee}
                    {hUnit.fortified ? ` · +${hUnit.fortifiedTurns >= 2 ? 40 : 20}%` : ''}
                    {hUnit.owner !== view.mySeatId && hUnitSeat ? ` · ${hUnitSeat.relation === 'war' ? 'Война' : 'Мир'}` : ''}
                  </div>
                )}
              </div>
            );
          })()}

          {view.phase === 'active' && view.self.alive && !view.self.ready && (
            !view.self.course ? (
              <button className="hud-panel smart-action-btn" onClick={() => setModal('policy')}>
                <Icon name="flag" size={14} /> Выбрать курс
              </button>
            ) : !view.self.currentTech ? (
              <button className="hud-panel smart-action-btn" onClick={() => setModal('tech')}>
                <Icon name="science" size={14} /> Выбрать науку
              </button>
            ) : view.self.promotionsReadyCount > 0 ? (
              <button className="hud-panel smart-action-btn gold" onClick={jumpToPromotableUnit}>
                <Icon name="promote" size={14} /> Повышение отряда ({view.self.promotionsReadyCount})
              </button>
            ) : canBuyPolicy ? (
              <button className="hud-panel smart-action-btn gold" onClick={() => setModal('policy')}>
                <Icon name="culture" size={14} /> Выбрать черту
              </button>
            ) : view.self.freeUnitsCount > 0 ? (
              <button className="hud-panel smart-action-btn" onClick={() => cycleFreeUnit()}>
                <Icon name="next" size={14} /> Свободный отряд ({view.self.freeUnitsCount})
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
                {view.paused ? 'ПАУЗА' : (
                  <>
                    <Icon name="timer" size={12} /> {mm}:{ss}
                  </>
                )}
              </span>
            </div>
            <div className="br-mid">
              <span className="ctx-stat-chip ctx-sub tabular">
                <Icon name="users" size={13} /> {readyCount}/{aliveCount}
              </span>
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
                onJump={(x, y) => panToWorld(x, y, 220)}
              />
              <div className="br-map-tools">
                <button className="br-tool-btn" title="Приблизить" aria-label="Приблизить" onClick={() => setCamera((c) => ({ ...c, zoom: Math.min(2.1, c.zoom * 1.2) }))}>
                  <Icon name="plus" size={13} />
                </button>
                <button className="br-tool-btn" title="Отдалить" aria-label="Отдалить" onClick={() => setCamera((c) => ({ ...c, zoom: Math.max(0.45, c.zoom / 1.2) }))}>
                  <Icon name="minus" size={13} />
                </button>
                <button className={`br-tool-btn ${layers.resources ? 'active' : ''}`} title="Слой ресурсов" aria-label="Слой ресурсов" onClick={() => setLayers((l) => ({ ...l, resources: !l.resources }))}>
                  <Icon name="resource" size={13} />
                </button>
                <button className={`br-tool-btn ${layers.yields ? 'active' : ''}`} title="Доходы клеток" aria-label="Доходы клеток" onClick={() => setLayers((l) => ({ ...l, yields: !l.yields }))}>
                  <Icon name="yields" size={13} />
                </button>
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
              <h2>
                <Icon name="trophy" size={20} /> Итоги партии ({view.result.reason})
              </h2>
              <button className="btn primary btn-xs" onClick={leaveRoom}>Новая игра</button>
            </div>
            <div className="modal-body">
              <div className="serif" style={{ fontSize: 22, fontWeight: 700, color: 'var(--gold-bright)' }}>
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
