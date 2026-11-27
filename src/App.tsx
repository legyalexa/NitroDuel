import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LobbyOverlay, type LobbyTab } from './components/LobbyOverlay.js';
import { MatchHud } from './components/MatchHud.js';
import { ArenaCanvas } from './game/ArenaCanvas.js';
import { SoundEngine } from './game/soundEngine.js';
import type {
  PlayerInput,
  PlayerStats,
  PublicRoomSummary,
  RoomSnapshot,
  TeamSide,
} from './shared/gameConstants.js';
import { getWebSocketUrl } from './shared/runtimeConfig.js';

export default function App() {
  const [playerName, setPlayerName] = useState<string>(() => {
    try {
      return localStorage.getItem('nitroduel_name') || 'Striker';
    } catch {
      return 'Striker';
    }
  });
  const [selectedSide, setSelectedSide] = useState<TeamSide>('blue');
  const [matchDuration, setMatchDuration] = useState<180 | 300>(180);
  const [isPublic, setIsPublic] = useState<boolean>(true);
  const [lobbyTab, setLobbyTab] = useState<LobbyTab>('online');
  const [onlineCount, setOnlineCount] = useState<number>(1);

  const [connected, setConnected] = useState<boolean>(false);
  const [inMatch, setInMatch] = useState<boolean>(false);
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [playerTeam, setPlayerTeam] = useState<TeamSide>('blue');
  const [ballCam, setBallCam] = useState<boolean>(true);
  const [muted, setMuted] = useState<boolean>(false);
  const [publicRooms, setPublicRooms] = useState<PublicRoomSummary[]>([]);
  const [stats, setStats] = useState<PlayerStats | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const snapshotRef = useRef<RoomSnapshot | null>(null);
  const playerTeamRef = useRef<TeamSide>('blue');
  const pendingRoomJoinRef = useRef<string | null>(null);
  const latestPlayerNameRef = useRef(playerName);
  latestPlayerNameRef.current = playerName;
  const soundEngine = useMemo(() => new SoundEngine(), []);

  useEffect(() => {
    try {
      localStorage.setItem('nitroduel_name', playerName);
    } catch {
      // Ignore storage errors
    }
  }, [playerName]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('room');
    if (code && code.trim().length >= 3) {
      pendingRoomJoinRef.current = code.trim().toUpperCase();
    }
  }, []);

  const fetchPublicRooms = useCallback(async () => {
    try {
      const res = await fetch('/api/rooms');
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        if (Array.isArray(data.rooms)) {
          setPublicRooms(data.rooms);
        }
        if (typeof data.onlineCount === 'number') {
          setOnlineCount(data.onlineCount);
        }
      }
    } catch {
      // Ignore fetch errors
    }
  }, []);

  const fetchStats = useCallback(async (name: string) => {
    try {
      const clean = encodeURIComponent(name.trim() || 'Striker');
      const res = await fetch(`/api/stats/${clean}`);
      if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        if (data.stats) setStats(data.stats);
      }
    } catch {
      // Ignore fetch errors
    }
  }, []);

  useEffect(() => {
    void fetchPublicRooms();
    const timer = setInterval(() => {
      if (!inMatch) {
        void fetchPublicRooms();
      }
    }, 3500);
    return () => clearInterval(timer);
  }, [fetchPublicRooms, inMatch]);

  useEffect(() => {
    const t = setTimeout(() => {
      void fetchStats(playerName);
    }, 250);
    return () => clearTimeout(t);
  }, [playerName, fetchStats]);

  useEffect(() => {
    let closed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let noticeTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;

    const showNotice = (text: string) => {
      setBannerNotice(text);
      if (noticeTimer) clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => setBannerNotice(null), 3500);
    };

    const connect = () => {
      if (closed) return;
      const ws = new WebSocket(getWebSocketUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        setErrorMsg(null);
        if (pingTimer) clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 15000);

        if (pendingRoomJoinRef.current) {
          const code = pendingRoomJoinRef.current;
          pendingRoomJoinRef.current = null;
          ws.send(
            JSON.stringify({
              type: 'join_room',
              roomCode: code,
              name: latestPlayerNameRef.current.trim() || 'Challenger',
            })
          );
        }
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === 'pong') {
          return;
        } else if (msg.type === 'lobby_state') {
          if (typeof msg.onlineCount === 'number') setOnlineCount(msg.onlineCount);
          if (Array.isArray(msg.publicRooms)) setPublicRooms(msg.publicRooms as PublicRoomSummary[]);
        } else if (msg.type === 'joined') {
          const team = (msg.team === 'orange' ? 'orange' : 'blue') as TeamSide;
          const snap = msg.snapshot as RoomSnapshot;
          playerTeamRef.current = team;
          snapshotRef.current = snap;
          setPlayerTeam(team);
          setSnapshot(snap);
          setInMatch(true);
          setErrorMsg(null);

          for (const ev of snap.events) {
            if (ev.type === 'player_joined' && ev.message) {
              showNotice(ev.message);
            }
          }

          if (snap.mode === 'custom') {
            const url = new URL(window.location.href);
            url.searchParams.set('room', snap.roomCode);
            window.history.replaceState({}, '', url.toString());
          }
        } else if (msg.type === 'snapshot') {
          const snap = msg.snapshot as RoomSnapshot;
          snapshotRef.current = snap;
          setSnapshot(snap);

          for (const ev of snap.events) {
            if ((ev.type === 'player_joined' || ev.type === 'player_left') && ev.message) {
              showNotice(ev.message);
            }
          }
        } else if (msg.type === 'stats_updated' && msg.stats) {
          setStats(msg.stats as PlayerStats);
        } else if (msg.type === 'error') {
          setErrorMsg(String(msg.message || 'Connection error'));
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        wsRef.current = null;
        if (!closed) {
          reconnectTimer = setTimeout(connect, 1500);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (noticeTimer) clearTimeout(noticeTimer);
      if (pingTimer) clearInterval(pingTimer);
      wsRef.current?.close();
      soundEngine.dispose();
    };
  }, [soundEngine]);

  const sendWs = useCallback((payload: unknown) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const handleStartBotMatch = useCallback(() => {
    soundEngine.unlock();
    setErrorMsg(null);
    sendWs({
      type: 'start_bot_match',
      name: playerName.trim() || 'Striker',
      side: selectedSide,
      matchDuration,
    });
  }, [matchDuration, playerName, selectedSide, sendWs, soundEngine]);

  const handleCreateCustomRoom = useCallback(() => {
    soundEngine.unlock();
    setErrorMsg(null);
    sendWs({
      type: 'create_room',
      name: playerName.trim() || 'Striker',
      side: selectedSide,
      matchDuration,
      isPublic,
    });
  }, [isPublic, matchDuration, playerName, selectedSide, sendWs, soundEngine]);

  const handleJoinRoom = useCallback(
    (code: string) => {
      soundEngine.unlock();
      setErrorMsg(null);
      sendWs({
        type: 'join_room',
        roomCode: code,
        name: playerName.trim() || 'Challenger',
      });
    },
    [playerName, sendWs, soundEngine]
  );

  const handleSendInput = useCallback(
    (input: PlayerInput) => {
      sendWs({
        type: 'input',
        ...input,
      });
    },
    [sendWs]
  );

  const handleRematch = useCallback(() => {
    soundEngine.unlock();
    sendWs({ type: 'rematch' });
  }, [sendWs, soundEngine]);

  const handleLeave = useCallback(() => {
    sendWs({ type: 'leave_room' });
    snapshotRef.current = null;
    setSnapshot(null);
    setInMatch(false);
    setBannerNotice(null);

    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    window.history.replaceState({}, '', url.toString());
    void fetchPublicRooms();
    void fetchStats(playerName);
  }, [fetchPublicRooms, fetchStats, playerName, sendWs]);

  const handleToggleBallCam = useCallback(() => {
    setBallCam((prev) => !prev);
  }, []);

  const handleToggleMute = useCallback(() => {
    const nextMuted = soundEngine.toggleMute();
    setMuted(nextMuted);
  }, [soundEngine]);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#070b14]">
      <ArenaCanvas
        snapshotRef={snapshotRef}
        playerTeamRef={playerTeamRef}
        ballCam={ballCam}
        onToggleBallCam={handleToggleBallCam}
        onToggleMute={handleToggleMute}
        onSendInput={handleSendInput}
        soundEngine={soundEngine}
        isInMatch={inMatch}
      />

      {!inMatch && (
        <LobbyOverlay
          playerName={playerName}
          onChangeName={setPlayerName}
          selectedSide={selectedSide}
          onSelectSide={setSelectedSide}
          matchDuration={matchDuration}
          onSelectDuration={setMatchDuration}
          isPublic={isPublic}
          onTogglePublic={setIsPublic}
          lobbyTab={lobbyTab}
          onSelectLobbyTab={setLobbyTab}
          onlineCount={onlineCount}
          onStartBotMatch={handleStartBotMatch}
          onCreateCustomRoom={handleCreateCustomRoom}
          onJoinRoom={handleJoinRoom}
          publicRooms={publicRooms}
          onRefreshRooms={() => void fetchPublicRooms()}
          stats={stats}
          errorMsg={errorMsg}
          connected={connected}
          muted={muted}
          onToggleMute={handleToggleMute}
        />
      )}

      {inMatch && snapshot && (
        <MatchHud
          snapshot={snapshot}
          playerTeam={playerTeam}
          ballCam={ballCam}
          onToggleBallCam={handleToggleBallCam}
          muted={muted}
          onToggleMute={handleToggleMute}
          onRematch={handleRematch}
          onLeave={handleLeave}
          bannerNotice={bannerNotice}
        />
      )}
    </div>
  );
}
