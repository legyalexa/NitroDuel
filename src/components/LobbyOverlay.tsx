import { useState } from 'react';
import { Bot, Check, Download, Globe, Loader2, RefreshCw, Shield, Trophy, Users, Volume2, VolumeX } from 'lucide-react';
import type { PlayerStats, PublicRoomSummary, TeamSide } from '../shared/gameConstants.js';
import { isNativeDesktop } from '../shared/runtimeConfig.js';
import { PWAInstallButton } from './PWAInstallButton.js';

export type LobbyTab = 'online' | 'bot';

interface LobbyOverlayProps {
  playerName: string;
  onChangeName: (name: string) => void;
  selectedSide: TeamSide;
  onSelectSide: (side: TeamSide) => void;
  matchDuration: 180 | 300;
  onSelectDuration: (dur: 180 | 300) => void;
  isPublic: boolean;
  onTogglePublic: (isPublic: boolean) => void;
  lobbyTab: LobbyTab;
  onSelectLobbyTab: (tab: LobbyTab) => void;
  onlineCount: number;
  onStartBotMatch: () => void;
  onCreateCustomRoom: () => void;
  onJoinRoom: (code: string) => void;
  publicRooms: PublicRoomSummary[];
  onRefreshRooms: () => void;
  stats: PlayerStats | null;
  errorMsg: string | null;
  connected: boolean;
  muted: boolean;
  onToggleMute: () => void;
}

export function LobbyOverlay({
  playerName,
  onChangeName,
  selectedSide,
  onSelectSide,
  matchDuration,
  onSelectDuration,
  isPublic,
  onTogglePublic,
  lobbyTab,
  onSelectLobbyTab,
  onlineCount,
  onStartBotMatch,
  onCreateCustomRoom,
  onJoinRoom,
  publicRooms,
  onRefreshRooms,
  stats,
  errorMsg,
  connected,
  muted,
  onToggleMute,
}: LobbyOverlayProps) {
  const [joinCode, setJoinCode] = useState('');
  const [downloadState, setDownloadState] = useState<'idle' | 'preparing' | 'downloading' | 'done'>('idle');
  const [downloadPct, setDownloadPct] = useState(0);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const handleDownloadExe = async () => {
    if (downloadState === 'downloading' || downloadState === 'preparing') return;
    setDownloadError(null);
    setDownloadState('preparing');
    setDownloadPct(0);

    try {
      let manifest: {
        filename: string;
        totalBytes: number;
        chunkSize: number;
        chunkCount: number;
      } | null = null;

      for (let attempt = 0; attempt < 30; attempt++) {
        const manifestRes = await fetch('/api/desktop-package/manifest', {
          cache: 'no-store',
          headers: { Accept: 'application/json' },
        });
        const contentType = manifestRes.headers.get('content-type') || '';

        if (!contentType.includes('application/json')) {
          await new Promise((r) => window.setTimeout(r, 1200));
          continue;
        }

        const payload = (await manifestRes.json()) as {
          building?: boolean;
          error?: string;
          filename?: string;
          totalBytes?: number;
          chunkSize?: number;
          chunkCount?: number;
        };

        if (!manifestRes.ok) {
          throw new Error(payload.error || 'Download package is not ready yet.');
        }

        if (manifestRes.status === 202 || payload.building) {
          await new Promise((r) => window.setTimeout(r, 1500));
          continue;
        }

        if (
          typeof payload.filename === 'string' &&
          typeof payload.totalBytes === 'number' &&
          typeof payload.chunkCount === 'number' &&
          payload.chunkCount > 0
        ) {
          manifest = {
            filename: payload.filename,
            totalBytes: payload.totalBytes,
            chunkSize: payload.chunkSize ?? 8 * 1024 * 1024,
            chunkCount: payload.chunkCount,
          };
          break;
        }

        throw new Error('Invalid desktop package manifest received.');
      }

      if (!manifest) {
        throw new Error('Server is still preparing NitroDuel-1v1.exe. Please click Download again in a few seconds.');
      }

      setDownloadState('downloading');
      const parts: ArrayBuffer[] = [];
      let receivedBytes = 0;

      for (let i = 0; i < manifest.chunkCount; i++) {
        let chunkBuf: ArrayBuffer | null = null;
        let lastErr = `Download interrupted on part ${i + 1}/${manifest.chunkCount}`;

        for (let retry = 0; retry < 4; retry++) {
          const chunkRes = await fetch(`/api/desktop-package/chunk/${i}`, {
            cache: 'no-store',
          });
          const chunkType = chunkRes.headers.get('content-type') || '';
          if (!chunkRes.ok || chunkType.includes('text/html') || chunkType.includes('application/json')) {
            await new Promise((r) => window.setTimeout(r, 1000));
            continue;
          }

          if (chunkRes.body) {
            const reader = chunkRes.body.getReader();
            const subChunks: Uint8Array[] = [];
            let chunkLen = 0;
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) {
                subChunks.push(value);
                chunkLen += value.byteLength;
                if (manifest.totalBytes > 0) {
                  setDownloadPct(
                    Math.min(99, Math.round(((receivedBytes + chunkLen) / manifest.totalBytes) * 100))
                  );
                }
              }
            }
            const combined = new Uint8Array(chunkLen);
            let pos = 0;
            for (const sc of subChunks) {
              combined.set(sc, pos);
              pos += sc.byteLength;
            }
            chunkBuf = combined.buffer;
            receivedBytes += chunkLen;
            break;
          } else {
            const buf = await chunkRes.arrayBuffer();
            chunkBuf = buf;
            receivedBytes += buf.byteLength;
            if (manifest.totalBytes > 0) {
              setDownloadPct(Math.min(99, Math.round((receivedBytes / manifest.totalBytes) * 100)));
            }
            break;
          }
        }

        if (!chunkBuf) {
          throw new Error(lastErr);
        }
        parts.push(chunkBuf);
      }

      const zipBlob = new Blob(parts, { type: 'application/zip' });
      const blobUrl = URL.createObjectURL(zipBlob);
      const anchor = document.createElement('a');
      anchor.href = blobUrl;
      anchor.download = manifest.filename || 'NitroDuel-1v1-Windows.zip';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);

      setDownloadPct(100);
      setDownloadState('done');
      window.setTimeout(() => {
        setDownloadState('idle');
        setDownloadPct(0);
      }, 3000);
    } catch (err) {
      setDownloadState('idle');
      setDownloadPct(0);
      setDownloadError(err instanceof Error ? err.message : 'Failed to download .exe zip');
    }
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = joinCode.trim().toUpperCase();
    if (cleaned.length >= 3) {
      onJoinRoom(cleaned);
    }
  };

  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-4 sm:p-8">
      <div className="pointer-events-auto w-full max-w-[960px] rounded-2xl border border-white/15 bg-[#0d121d]/93 p-6 sm:p-8 shadow-2xl">
        {/* Top Row: Title & Mode Switcher + Sound Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-5">
          <div>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
              NitroDuel 1v1
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-400">
              <span>3D Car Soccer · Private & Public 1v1 Rooms and Solo AI Bot Arenas</span>
              <span className="text-slate-600">·</span>
              <span className="font-mono-tabular text-xs text-slate-300">
                Online Drivers: <strong className="text-white">{onlineCount}</strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 rounded-xl border border-white/12 bg-[#080b12] p-1">
              <button
                type="button"
                onClick={() => onSelectLobbyTab('online')}
                className={`flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                  lobbyTab === 'online'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Globe className="h-3.5 w-3.5" />
                <span>Custom Rooms</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectLobbyTab('bot')}
                className={`flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                  lobbyTab === 'bot'
                    ? 'bg-orange-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Bot className="h-3.5 w-3.5" />
                <span>Vs AI Bot</span>
              </button>
            </div>

            {!isNativeDesktop() && (
              <>
                <PWAInstallButton />

                <button
                  type="button"
                  onClick={handleDownloadExe}
                  disabled={downloadState === 'downloading' || downloadState === 'preparing'}
                  title="Download Windows Executable (.exe inside .zip)"
                  className="flex items-center gap-1.5 rounded-lg border border-white/12 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10 disabled:opacity-80 whitespace-nowrap shrink-0"
                >
                  {downloadState === 'preparing' ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                      <span>Preparing .exe...</span>
                    </>
                  ) : downloadState === 'downloading' ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                      <span className="font-mono-tabular">Downloading {downloadPct}%</span>
                    </>
                  ) : downloadState === 'done' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Downloaded .zip</span>
                    </>
                  ) : (
                    <>
                      <Download className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Download .exe (.zip)</span>
                    </>
                  )}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onToggleMute}
              className="flex items-center gap-2 rounded-lg border border-white/12 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10 whitespace-nowrap shrink-0"
            >
              {muted ? <VolumeX className="h-4 w-4 text-slate-400" /> : <Volume2 className="h-4 w-4 text-sky-400" />}
              <span>{muted ? 'Muted' : 'Audio'}</span>
            </button>
          </div>
        </div>

        {(errorMsg || downloadError) && (
          <div className="mt-4 rounded-lg border border-red-500/40 bg-red-950/60 px-4 py-2.5 text-sm text-red-200">
            {downloadError || errorMsg}
          </div>
        )}

        {/* Main 2-Column Split */}
        <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-12 items-stretch">
          {/* Left Column: Shared Profile + Mode Primary Action */}
          <div className="lg:col-span-6 flex flex-col justify-between space-y-5">
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5" htmlFor="callsign-input">
                  Driver Callsign
                </label>
                <input
                  id="callsign-input"
                  type="text"
                  maxLength={18}
                  value={playerName}
                  onChange={(e) => onChangeName(e.target.value)}
                  placeholder="Enter your name"
                  className="w-full rounded-lg border border-white/15 bg-[#080b12] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-sky-400"
                />
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-400 mb-1.5">
                  Choose Side
                </span>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => onSelectSide('blue')}
                    className={`flex items-center justify-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap ${
                      selectedSide === 'blue'
                        ? 'border-sky-400 bg-blue-600/30 text-white'
                        : 'border-white/10 bg-white/5 text-slate-400 hover:text-white'
                    }`}
                  >
                    <span className="h-2.5 w-2.5 rounded-sm bg-sky-400" />
                    <span>Blue Team</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectSide('orange')}
                    className={`flex items-center justify-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap ${
                      selectedSide === 'orange'
                        ? 'border-amber-400 bg-orange-600/30 text-white'
                        : 'border-white/10 bg-white/5 text-slate-400 hover:text-white'
                    }`}
                  >
                    <span className="h-2.5 w-2.5 rounded-sm bg-amber-400" />
                    <span>Orange Team</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="block text-xs font-medium text-slate-400 mb-1.5">
                    Match Clock
                  </span>
                  <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#080b12] p-1 border border-white/10">
                    <button
                      type="button"
                      onClick={() => onSelectDuration(180)}
                      className={`rounded-md py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                        matchDuration === 180 ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      3:00
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectDuration(300)}
                      className={`rounded-md py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                        matchDuration === 300 ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      5:00
                    </button>
                  </div>
                </div>

                {lobbyTab === 'online' ? (
                  <div>
                    <span className="block text-xs font-medium text-slate-400 mb-1.5">
                      Room Visibility
                    </span>
                    <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#080b12] p-1 border border-white/10">
                      <button
                        type="button"
                        onClick={() => onTogglePublic(true)}
                        className={`rounded-md py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                          isPublic ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Public
                      </button>
                      <button
                        type="button"
                        onClick={() => onTogglePublic(false)}
                        className={`rounded-md py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                          !isPublic ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Private
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col justify-end">
                    <div className="rounded-lg border border-white/10 bg-[#080b12] px-3 py-2 text-xs text-slate-400">
                      Opponent: <span className="font-semibold text-white">NitroBot</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Primary Mode Action Area */}
            {lobbyTab === 'online' ? (
              <button
                type="button"
                disabled={!connected}
                onClick={onCreateCustomRoom}
                className="w-full rounded-xl bg-blue-600 hover:bg-blue-500 disabled:bg-slate-700 py-3.5 px-6 font-display text-base font-bold tracking-wide text-white transition-colors whitespace-nowrap"
              >
                {connected ? 'Create Custom 1v1 Room' : 'Connecting to Server...'}
              </button>
            ) : (
              <button
                type="button"
                disabled={!connected}
                onClick={onStartBotMatch}
                className="w-full rounded-xl bg-orange-600 hover:bg-orange-500 disabled:bg-slate-700 py-3.5 px-6 font-display text-base font-bold tracking-wide text-white transition-colors whitespace-nowrap"
              >
                {connected ? 'Start Solo Duel vs NitroBot' : 'Connecting to Server...'}
              </button>
            )}
          </div>

          {/* Right Column: Mode-Specific Panel */}
          {lobbyTab === 'online' ? (
            <div className="lg:col-span-6 flex flex-col justify-between space-y-5 border-t border-white/10 pt-6 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8">
              <div>
                <span className="block text-xs font-medium text-slate-400 mb-1.5">
                  Join Friend by Room Code
                </span>
                <form onSubmit={handleJoinSubmit} className="flex gap-2">
                  <input
                    type="text"
                    maxLength={8}
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="Room code (e.g. K7M4P)"
                    className="font-mono-tabular flex-1 rounded-lg border border-white/15 bg-[#080b12] px-3.5 py-2.5 text-sm uppercase tracking-wider text-white placeholder-slate-500 outline-none focus:border-sky-400"
                  />
                  <button
                    type="submit"
                    disabled={!connected || joinCode.trim().length < 3}
                    className="rounded-lg border border-white/15 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/15 disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    Join Duel
                  </button>
                </form>
              </div>

              <div className="flex-1 flex flex-col min-h-[150px]">
                <div className="flex items-center justify-between mb-2">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-slate-400">
                    <Users className="h-3.5 w-3.5" />
                    <span>Open Custom 1v1 Rooms</span>
                  </span>
                  <button
                    type="button"
                    onClick={onRefreshRooms}
                    className="flex items-center gap-1 text-xs text-slate-400 hover:text-white transition-colors"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Refresh</span>
                  </button>
                </div>

                <div className="flex-1 rounded-xl border border-white/10 bg-[#080b12] p-2.5 max-h-[168px] overflow-y-auto space-y-2">
                  {publicRooms.length === 0 ? (
                    <div className="flex h-full min-h-[110px] items-center justify-center text-center text-xs text-slate-500 px-4">
                      No open custom rooms listed. Create a room and share its code or invite link with a friend.
                    </div>
                  ) : (
                    publicRooms.map((room) => {
                      const isFull = room.humanCount >= 2;
                      return (
                        <div
                          key={room.roomCode}
                          className="flex items-center justify-between gap-3 rounded-lg border border-white/8 bg-[#121826] px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs font-semibold text-white">
                              <span className="font-mono-tabular text-sky-400">{room.roomCode}</span>
                              <span className="text-slate-500">·</span>
                              <span className="truncate">
                                {room.blueName} vs {room.orangeName}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
                              Score {room.scoreBlue}–{room.scoreOrange} · {isFull ? '2/2 Full' : '1/2 Open'}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={isFull || !connected}
                            onClick={() => onJoinRoom(room.roomCode)}
                            className="rounded-md bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-35 whitespace-nowrap shrink-0"
                          >
                            {isFull ? 'Full' : 'Challenge'}
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="lg:col-span-6 flex flex-col justify-between space-y-4 border-t border-white/10 pt-6 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8">
              <div className="rounded-xl border border-white/10 bg-[#080b12] p-4 space-y-3">
                <h2 className="font-display text-base font-bold text-white">
                  Solo Practice & Wall-Climb Training
                </h2>
                <p className="text-xs leading-relaxed text-slate-400">
                  Play an uninterrupted 1v1 match against NitroBot. Practice kickoffs, curved ramp wall climbs, ceiling drops, and aerial dodge-flips without public challengers joining your session.
                </p>
                <div className="grid grid-cols-2 gap-2.5 pt-1 text-xs">
                  <div className="rounded-lg border border-white/8 bg-[#121826] p-2.5">
                    <div className="text-slate-400">Nitro Boost</div>
                    <div className="mt-0.5 font-mono-tabular font-semibold text-amber-400">Left Click / Shift</div>
                  </div>
                  <div className="rounded-lg border border-white/8 bg-[#121826] p-2.5">
                    <div className="text-slate-400">Jump & Dodge Flip</div>
                    <div className="mt-0.5 font-mono-tabular font-semibold text-sky-400">Right Click / Space</div>
                  </div>
                  <div className="rounded-lg border border-white/8 bg-[#121826] p-2.5">
                    <div className="text-slate-400">Powerslide Drift</div>
                    <div className="mt-0.5 font-mono-tabular font-semibold text-white">E / Ctrl</div>
                  </div>
                  <div className="rounded-lg border border-white/8 bg-[#121826] p-2.5">
                    <div className="text-slate-400">Ball Cam Toggle</div>
                    <div className="mt-0.5 font-mono-tabular font-semibold text-white">Tab / F</div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Career Stats & Controls Strip */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-white/10 pt-4 text-xs text-slate-400">
          <div className="flex items-center gap-5 tabular-nums">
            <span className="flex items-center gap-1.5 font-medium text-slate-200">
              <Trophy className="h-3.5 w-3.5 text-amber-400" />
              <span>Career Stats</span>
            </span>
            <span>Matches: <strong className="text-white">{stats?.matches ?? 0}</strong></span>
            <span>Wins: <strong className="text-white">{stats?.wins ?? 0}</strong></span>
            <span>Goals: <strong className="text-white">{stats?.goals ?? 0}</strong></span>
            <span>Streak: <strong className="text-white">{stats?.winStreak ?? 0}</strong></span>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-slate-500">
            <Shield className="h-3.5 w-3.5 text-slate-400" />
            <span>WASD Drive · LMB / Shift Nitro · RMB / Space Jump/Flip · E / Ctrl Drift · Tab / F Ball Cam</span>
          </div>
        </div>
      </div>
    </div>
  );
}
