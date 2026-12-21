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
import type { Command, Coord, FeedEntryView, PlayerView, RoomLobbyInfo, ServerWsMessage } from '@veka/protocol';
import { sfx } from './audio/sfx';
import { HexMapCanvas, type CameraState, type MapLayers, type MapPulse } from './map/HexMapCanvas';
import { Minimap } from './map/Minimap';
import { axialToPixel, getCityEnemiesInRange, hexDist, previewCombatForecast, tileKey } from './map/hexMath';
import { VekaWsClient } from './network/wsClient';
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

  const jumpToCoord = useCallback((coord: Coord, pulseColor = '#dfc282') => {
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
    jumpToCoord([next.q, next.r], '#6fd480');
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
    jumpToCoord([u.q, u.r], '#dfc282');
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
          setSelectedTile([cap.q, cap.r]);
          jumpToCoord([cap.q, cap.r], '#dfc282');
        }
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
  }, [view, modal, journalOpen, cityShotMode, selectedUnit, selectedCity, cycleFreeUnit, sendCommand, jumpToCoord, showToast]);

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
  }, [view, modal, selectedUnit]);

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

  // --- SCREEN 1: Entry Form (Engraved Brass Atlas) ---
  if (!token) {
    return (
      <div className="lobby-screen">
        <div className="lobby-card wide">
          <div className="lobby-title">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Icon name="compass" size={30} style={{ color: 'var(--brass)' }} strokeWidth={1.4} />
              <h1>ВЕКА</h1>
            </div>
            <span className="ctx-sub">Одновременная 4X-стратегия · {NATIONS.length} держав · {maxTurns} ходов</span>
          </div>

          <div className="grid-3">
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span className="ctx-sub">Имя правителя</span>
              <input className="input" value={playerName} onChange={(e) => setPlayerName(e.target.value)} maxLength={24} />
            </label>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span className="ctx-sub">Темп партии (ходов)</span>
              <div className="pace-group">
                {[60, 90, 120, 200].map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={`pace-btn tabular ${maxTurns === v ? 'active' : ''}`}
                    onClick={() => {
                      setMaxTurns(v);
                      sfx.click();
                    }}
                  >
                    {v}
                  </button>
                ))}
              </div>
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span className="ctx-sub tabular">Соперников-ботов: <strong style={{ color: 'var(--text-main)' }}>{botCount}</strong></span>
              <input type="range" min={1} max={7} value={botCount} onChange={(e) => setBotCount(Number(e.target.value))} style={{ marginTop: 6 }} />
            </label>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span className="ctx-sub">Выберите державу ({NATIONS.length})</span>
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => {
                  const pick = NATIONS[Math.floor(Math.random() * NATIONS.length)]!;
                  setPickedNation(pick.id);
                  sfx.click();
                }}
              >
                <Icon name="spark" size={12} /> Случайная
              </button>
            </div>
            <div className="nation-grid compact">
              {NATIONS.map((n) => (
                <button
                  key={n.id}
                  className={`nation-chip compact ${pickedNation === n.id ? 'selected' : ''}`}
                  onClick={() => {
                    setPickedNation(n.id);
                    sfx.click();
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <NationCrest nation={n.id} color={n.color} size={20} />
                    <span className="serif" style={{ fontWeight: 700, fontSize: 15 }}>{n.name}</span>
                  </div>
                  <div className="ctx-sub" style={{ fontSize: 10.5, lineHeight: 1.25 }}>{n.traitDescription}</div>
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <button className="btn primary" style={{ minHeight: 38, padding: '6px 18px', fontSize: 13.5 }} disabled={busy} onClick={() => createRoom(true)}>
              <Icon name="play" size={14} /> Быстрая игра с ботами
            </button>
            <button className="btn gold" style={{ minHeight: 38, padding: '6px 16px', fontSize: 13.5 }} disabled={busy} onClick={() => createRoom(false)}>
              Создать комнату для друзей
            </button>
          </div>

          <div className="join-row">
            <span className="ctx-sub" style={{ fontWeight: 600, marginRight: 4 }}>По приглашению:</span>
            <input
              className="input"
              style={{ width: 132 }}
              placeholder="Код комнаты"
              value={joinRoomId}
              onChange={(e) => setJoinRoomId(e.target.value.toUpperCase())}
            />
            <input
              className="input"
              style={{ flex: 1, minWidth: 140 }}
              placeholder="Код приглашения (если есть)"
              value={joinInvite}
              onChange={(e) => setJoinInvite(e.target.value.toUpperCase())}
            />
            <button className="btn" disabled={busy} onClick={joinExisting}>
              Войти
            </button>
          </div>

          {entryError && (
            <div style={{ color: 'var(--danger-bright)', fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Icon name="alert" size={14} /> {entryError}
            </div>
          )}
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
        <div className="lobby-card wide">
          <div className="lobby-title">
            <h1 style={{ fontSize: 32, letterSpacing: '0.04em' }}>Комната {lobby.roomId}</h1>
            <span className="ctx-sub" style={{ color: connected ? 'var(--ok-bright)' : 'var(--amber)' }}>
              {connected ? 'В сети' : 'Подключение...'}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, paddingBottom: 10, borderBottom: '1px solid var(--brass-line)' }}>
            <div className="ctx-sub tabular">
              Приглашение: <strong style={{ color: 'var(--text-main)' }}>{inviteCode ?? '—'}</strong> · Зерно: <strong style={{ color: 'var(--text-main)' }}>{lobby.seed}</strong> · Ходов: <strong style={{ color: 'var(--text-main)' }}>{lobbyMaxTurns}</strong>
            </div>
            <button
              className="btn btn-xs gold"
              onClick={() => {
                void navigator.clipboard?.writeText(shareUrl);
                showToast('Ссылка скопирована');
              }}
            >
              <Icon name="copy" size={12} /> Скопировать ссылку
            </button>
          </div>

          <table className="data-table">
            <thead><tr><th>Участник</th><th>Держава</th><th>Тип</th><th>Статус</th></tr></thead>
            <tbody>
              {lobby.seats.map((s) => {
                const nDef = NATION_BY_ID[s.nation as NationId];
                return (
                  <tr key={s.id}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {s.displayName}
                        {s.id === lobby.hostSeatId && <Icon name="crown" size={13} style={{ color: 'var(--gold-bright)' }} />}
                      </span>
                    </td>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {nDef && <NationCrest nation={nDef.id} color={nDef.color} size={18} />}
                        {nDef?.name ?? s.nation}
                      </span>
                    </td>
                    <td>{s.controller === 'bot' ? 'Бот' : 'Игрок'}</td>
                    <td>
                      {s.ready
                        ? <span className="status-badge ready"><Icon name="check" size={11} /> Готов</span>
                        : <span className="ctx-sub">Ожидание</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="nation-grid compact">
            {NATIONS.map((n) => {
              const takenByOther = lobby.seats.some((s) => s.id !== mySeatId && s.controller === 'human' && s.nation === n.id);
              const mine = lobby.seats.find((s) => s.id === mySeatId)?.nation === n.id;
              return (
                <button
                  key={n.id}
                  disabled={takenByOther}
                  className={`nation-chip compact ${mine ? 'selected' : ''}`}
                  onClick={() => wsRef.current?.send({ kind: 'LOBBY_SELECT_NATION', nation: n.id })}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <NationCrest nation={n.id} color={n.color} size={18} />
                    <strong className="serif" style={{ fontSize: 15 }}>{n.name}</strong>
                  </div>
                  <span className="ctx-sub" style={{ fontSize: 11 }}>{n.traitName}</span>
                </button>
              );
            })}
          </div>

          {isHost && (
            <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
              <label className="ctx-sub">
                Боты:{' '}
                <select
                  className="select"
                  value={lobby.seats.filter((s) => s.controller === 'bot').length}
                  onChange={(e) => wsRef.current?.send({ kind: 'LOBBY_CONFIG', botCount: Number(e.target.value) })}
                >
                  {[0, 1, 2, 3, 4, 5, 6, 7].map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="ctx-sub">
                Ходов:{' '}
                <select
                  className="select"
                  value={lobbyMaxTurns}
                  onChange={(e) => wsRef.current?.send({ kind: 'LOBBY_CONFIG', maxTurns: Number(e.target.value) })}
                >
                  <option value={60}>60 (быстрая)</option>
                  <option value={90}>90 (средняя)</option>
                  <option value={120}>120 (классическая)</option>
                  <option value={200}>200 (марафон)</option>
                </select>
              </label>
              <label className="ctx-sub tabular">
                Ход 1–{firstHalfEnd} (с):{' '}
                <input
                  className="input"
                  style={{ width: 68 }}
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
                  <Icon name="play" size={14} /> Начать матч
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
                        onClick={cycleFreeUnit}
                        title="Следующий свободный отряд (Tab)"
                      >
                        <Icon name="next" size={12} /> ({view.self.freeUnitsCount})
                      </button>
                    )}
                  </div>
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
                <div className="ctx-actions">
                  <button className="btn btn-xs gold" onClick={() => setModal('city')}>
                    <Icon name="production" size={12} /> Постройки / Купить
                  </button>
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
                        <Icon name={cityShotMode ? 'close' : 'target'} size={12} />
                        {cityShotMode ? 'Отмена' : `Выстрел (${enemiesInRange.length})`}
                      </button>
                    ) : (
                      <button className="btn btn-xs" disabled title="Врагов в радиусе 2 нет">
                        <Icon name="target" size={12} /> Нет цели
                      </button>
                    )
                  ) : (
                    <button className="btn btn-xs" disabled title="Город уже стрелял в этот ход (или пауза 5 с)">
                      <Icon name="target" size={12} /> Перезарядка
                    </button>
                  )}
                </div>
              </div>
            );
          })() : selectedTileObj && selectedTileObj.terrain ? (
            <div className="hud-panel hud-context-card">
              <div>
                <div className="ctx-title" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span>{TERRAINS[selectedTileObj.terrain as TerrainId]?.name}</span>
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
                      <Icon name={selectedTileObj.lockedByCity ? 'unlock' : 'lock'} size={12} />
                      {selectedTileObj.lockedByCity ? 'Открепить жителя' : 'Закрепить жителя'}
                    </button>
                    {!selectedTileObj.improvement && TERRAINS[selectedTileObj.terrain as TerrainId]?.improvement && (
                      <button
                        className="btn btn-xs gold"
                        onClick={() => {
                          sfx.coin();
                          sendCommand({ type: 'IMPROVE', to: [selectedTileObj.q, selectedTileObj.r], kind: 'improvement' } as Omit<Command, 'id' | 'turn'>);
                        }}
                      >
                        <Icon name="production" size={12} /> Улучшить ({(view.self.policies.citizenship ?? 0) >= 2 ? DISCOUNTED_IMPROVEMENT_COST : IMPROVEMENT_COST} зол.)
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
                        <Icon name="road" size={12} /> Дорога ({view.self.nation === 'rome' ? ROME_ROAD_COST : ROAD_COST} зол.)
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
                    <Icon name="gold" size={12} /> Купить клетку ({getBuyTileCost(view.self.nation)} зол.)
                  </button>
                )}
              </div>
            </div>
          ) : view.self.freeUnitsCount > 0 ? (
            <button className="hud-panel free-unit-pill" onClick={cycleFreeUnit}>
              <Icon name="next" size={14} style={{ color: 'var(--gold-bright)' }} />
              <span>Свободных отрядов: <strong className="tabular">{view.self.freeUnitsCount}</strong></span>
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
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
                <span>{forecast.targetName}</span>
                <span style={{ color: 'var(--danger-bright)' }} className="tabular">−{forecast.attackerDamage}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
                <span>{forecast.attackerName}</span>
                <span style={{ color: 'var(--gold-bright)' }} className="tabular">−{forecast.defenderDamage}</span>
              </div>
              {forecast.reason && <div style={{ color: 'var(--danger-bright)', fontSize: 11 }}>{forecast.reason}</div>}
            </div>
          )}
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
              <button className="hud-panel smart-action-btn" onClick={cycleFreeUnit}>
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
                onJump={(x, y) => setCamera((c) => ({ ...c, x, y }))}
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
