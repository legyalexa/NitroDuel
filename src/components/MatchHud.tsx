import { useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  HelpCircle,
  Link2,
  LogOut,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { RoomSnapshot, TeamSide } from '../shared/gameConstants.js';
import { getShareBaseUrl } from '../shared/runtimeConfig.js';

interface MatchHudProps {
  snapshot: RoomSnapshot;
  playerTeam: TeamSide;
  ballCam: boolean;
  onToggleBallCam: () => void;
  muted: boolean;
  onToggleMute: () => void;
  onRematch: () => void;
  onLeave: () => void;
  bannerNotice: string | null;
}

function formatClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function MatchHud({
  snapshot,
  playerTeam,
  ballCam,
  onToggleBallCam,
  muted,
  onToggleMute,
  onRematch,
  onLeave,
  bannerNotice,
}: MatchHudProps) {
  const [copiedType, setCopiedType] = useState<'code' | 'link' | null>(null);
  const [showControls, setShowControls] = useState(true);

  const myCar = snapshot.cars[playerTeam];
  const boostPct = Math.max(0, Math.min(100, myCar.boost));
  const isOvertime = snapshot.phase === 'overtime' || (snapshot.phase === 'countdown' && snapshot.overtimeElapsed > 0);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(snapshot.roomCode);
      setCopiedType('code');
      setTimeout(() => setCopiedType(null), 1600);
    } catch {
      // Fallback ignored
    }
  };

  const copyLink = async () => {
    try {
      const url = new URL(getShareBaseUrl());
      url.searchParams.set('room', snapshot.roomCode);
      await navigator.clipboard.writeText(url.toString());
      setCopiedType('link');
      setTimeout(() => setCopiedType(null), 1600);
    } catch {
      // Fallback ignored
    }
  };

  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const arcFraction = 0.75;
  const maxArc = circumference * arcFraction;
  const filledArc = maxArc * (boostPct / 100);

  const countdownNum = Math.ceil(snapshot.countdownTimer);
  const modeLabel =
    snapshot.mode === 'bot' ? 'Solo vs Bot' : 'Custom Room';

  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {/* Top-Left Compact Room & Utility Controls */}
      <div className="pointer-events-auto absolute top-4 left-4 flex flex-wrap items-center gap-2">
        {snapshot.mode === 'custom' ? (
          <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-[#0b0e14]/88 px-3 py-2 text-xs">
            <span className="text-slate-400">Room</span>
            <span className="font-mono-tabular font-semibold tracking-wider text-white">
              {snapshot.roomCode}
            </span>
            <button
              type="button"
              onClick={copyCode}
              title="Copy room code"
              className="rounded-md bg-white/8 p-1.5 text-slate-300 hover:bg-white/15 hover:text-white transition-colors"
            >
              {copiedType === 'code' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={copyLink}
              title="Copy invite link"
              className="flex items-center gap-1 rounded-md bg-white/8 px-2 py-1 text-[11px] font-medium text-slate-300 hover:bg-white/15 hover:text-white transition-colors"
            >
              {copiedType === 'link' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Link2 className="h-3.5 w-3.5" />}
              <span>{copiedType === 'link' ? 'Copied' : 'Invite'}</span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-[#0b0e14]/88 px-3 py-2 text-xs text-slate-300">
            <span className="font-semibold text-white">{modeLabel}</span>
            <span className="text-slate-600">·</span>
            <span className="font-mono-tabular text-slate-400">{snapshot.roomCode}</span>
          </div>
        )}

        <button
          type="button"
          onClick={onToggleBallCam}
          title="Toggle Ball Cam (Tab or F)"
          className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
            ballCam
              ? 'border-sky-400/60 bg-sky-500/20 text-sky-100'
              : 'border-white/15 bg-[#0b0e14]/88 text-slate-300 hover:text-white'
          }`}
        >
          <Camera className="h-3.5 w-3.5" />
          <span>{ballCam ? 'Ball Cam' : 'Car Cam'}</span>
        </button>

        <button
          type="button"
          onClick={onToggleMute}
          title="Toggle Sound (M)"
          className="rounded-xl border border-white/15 bg-[#0b0e14]/88 p-2 text-slate-300 hover:text-white transition-colors"
        >
          {muted ? <VolumeX className="h-4 w-4 text-slate-400" /> : <Volume2 className="h-4 w-4 text-sky-400" />}
        </button>

        <button
          type="button"
          onClick={onRematch}
          title="Reset / Rematch"
          className="rounded-xl border border-white/15 bg-[#0b0e14]/88 p-2 text-slate-300 hover:text-white transition-colors"
        >
          <RotateCcw className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={onLeave}
          title="Leave Match"
          className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-[#0b0e14]/88 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-red-500/20 hover:border-red-400/40 hover:text-white transition-colors whitespace-nowrap"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Leave</span>
        </button>
      </div>

      {/* Top-Center Broadcast Scorebug */}
      <div className="absolute top-4 left-1/2 -translate-x-1/2 flex flex-col items-center">
        <div className="flex items-stretch overflow-hidden rounded-xl border border-white/15 bg-[#0b0e14]/92 shadow-xl">
          <div className="flex items-center gap-3 bg-blue-600/90 px-4 py-2 min-w-[78px] justify-center">
            <span className="font-display text-2xl font-bold tabular-nums text-white leading-none">
              {snapshot.score.blue}
            </span>
          </div>

          <div className="flex flex-col items-center justify-center px-5 py-1.5 min-w-[118px] bg-[#0e1420]">
            {isOvertime ? (
              <span className="font-display text-sm font-bold tracking-wider text-amber-400 uppercase leading-tight">
                Overtime
              </span>
            ) : (
              <span className="font-mono-tabular text-xl font-semibold text-white leading-tight">
                {formatClock(snapshot.timeRemaining)}
              </span>
            )}
            <span className="text-[10px] text-slate-400 tracking-wide">
              {isOvertime ? `+${formatClock(snapshot.overtimeElapsed)}` : modeLabel}
            </span>
          </div>

          <div className="flex items-center gap-3 bg-orange-600/90 px-4 py-2 min-w-[78px] justify-center">
            <span className="font-display text-2xl font-bold tabular-nums text-white leading-none">
              {snapshot.score.orange}
            </span>
          </div>
        </div>

        <div className="mt-1.5 flex items-center gap-2 rounded-lg bg-[#0b0e14]/80 border border-white/10 px-3 py-1 text-[11px] text-slate-300">
          <span className={playerTeam === 'blue' ? 'font-semibold text-sky-300' : 'text-slate-300'}>
            {snapshot.cars.blue.name}{snapshot.cars.blue.isBot ? ' (Bot)' : ''}
          </span>
          <span className="text-slate-500">vs</span>
          <span className={playerTeam === 'orange' ? 'font-semibold text-amber-300' : 'text-slate-300'}>
            {snapshot.cars.orange.name}{snapshot.cars.orange.isBot ? ' (Bot)' : ''}
          </span>
        </div>

        {bannerNotice && (
          <div className="mt-2 rounded-lg border border-sky-400/35 bg-[#0b0e14]/90 px-3.5 py-1.5 text-xs font-medium text-sky-200">
            {bannerNotice}
          </div>
        )}
      </div>

      {/* Kickoff Countdown Center Display */}
      {snapshot.phase === 'countdown' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          {isOvertime && (
            <div className="mb-3 rounded-lg border border-amber-400/50 bg-[#0b0e14]/90 px-4 py-1.5 font-display text-sm font-bold tracking-wider text-amber-400">
              OVERTIME · NEXT GOAL WINS
            </div>
          )}
          <div className="font-display text-7xl sm:text-8xl font-bold text-white drop-shadow-[0_6px_24px_rgba(0,0,0,0.85)] tabular-nums">
            {countdownNum > 0 ? countdownNum : 'GO!'}
          </div>
        </div>
      )}

      {/* Goal Banner */}
      {snapshot.phase === 'goal' && snapshot.lastGoalTeam && (
        <div className="absolute inset-x-0 top-1/3 -translate-y-1/2 flex flex-col items-center">
          <div
            className={`rounded-2xl border px-8 py-5 text-center shadow-2xl ${
              snapshot.lastGoalTeam === 'blue'
                ? 'border-sky-400/70 bg-blue-950/90'
                : 'border-amber-400/70 bg-orange-950/90'
            }`}
          >
            <div className="font-display text-4xl sm:text-5xl font-bold tracking-wide text-white">
              {snapshot.lastGoalTeam === 'blue' ? 'BLUE SCORES!' : 'ORANGE SCORES!'}
            </div>
            <div className="mt-2 flex items-center justify-center gap-3 text-sm text-slate-200 tabular-nums">
              <span>Scored by <strong className="text-white">{snapshot.lastGoalScorer}</strong></span>
              <span className="text-slate-400">·</span>
              <span>{snapshot.lastGoalSpeedKmh} km/h</span>
            </div>
          </div>
        </div>
      )}

      {/* Post-Match Victory Overlay */}
      {snapshot.phase === 'ended' && (
        <div className="pointer-events-auto absolute inset-0 flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#0d121d]/95 p-7 text-center shadow-2xl">
            <div
              className={`font-display text-3xl sm:text-4xl font-bold tracking-wide ${
                snapshot.winner === 'blue' ? 'text-sky-400' : 'text-amber-400'
              }`}
            >
              {snapshot.winner === 'blue' ? 'BLUE TEAM WINS' : 'ORANGE TEAM WINS'}
            </div>
            <p className="mt-1 text-sm text-slate-400">
              {snapshot.winner === playerTeam ? 'Victory secured in the 1v1 arena.' : 'Match complete. Ready for the next duel?'}
            </p>

            <div className="mt-6 flex items-center justify-center gap-6 rounded-xl border border-white/10 bg-[#080b12] py-4 px-6">
              <div className="text-center">
                <div className="text-xs text-sky-400 font-semibold">{snapshot.cars.blue.name}</div>
                <div className="font-display text-4xl font-bold tabular-nums text-white mt-0.5">
                  {snapshot.score.blue}
                </div>
              </div>
              <div className="font-display text-xl text-slate-600">—</div>
              <div className="text-center">
                <div className="text-xs text-amber-400 font-semibold">{snapshot.cars.orange.name}</div>
                <div className="font-display text-4xl font-bold tabular-nums text-white mt-0.5">
                  {snapshot.score.orange}
                </div>
              </div>
            </div>

            <div className="mt-6 flex flex-col gap-2.5">
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={onRematch}
                  className="rounded-xl bg-blue-600 py-3 px-4 font-display text-sm font-bold text-white hover:bg-blue-500 transition-colors whitespace-nowrap"
                >
                  Play Rematch
                </button>
                <button
                  type="button"
                  onClick={onLeave}
                  className="rounded-xl border border-white/15 bg-white/8 py-3 px-4 font-display text-sm font-bold text-slate-200 hover:bg-white/15 transition-colors whitespace-nowrap"
                >
                  Back to Lobby
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bottom-Left Subtle Controls Guide */}
      <div className="pointer-events-auto absolute bottom-4 left-4 flex flex-col items-start gap-2">
        {showControls && (
          <div className="rounded-xl border border-white/12 bg-[#0b0e14]/86 px-3.5 py-2.5 text-[11px] text-slate-300 space-y-1">
            <div className="flex items-center gap-2">
              <span className="font-mono-tabular text-white font-semibold">W A S D</span>
              <span className="text-slate-400">Drive & Steer</span>
              <span className="text-slate-600">·</span>
              <span className="font-mono-tabular text-white font-semibold">RMB / Space</span>
              <span className="text-slate-400">Jump / Dodge Flip</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono-tabular text-white font-semibold">LMB / Shift</span>
              <span className="text-slate-400">Nitro Boost</span>
              <span className="text-slate-600">·</span>
              <span className="font-mono-tabular text-white font-semibold">E / Ctrl</span>
              <span className="text-slate-400">Drift</span>
              <span className="text-slate-600">·</span>
              <span className="font-mono-tabular text-white font-semibold">Tab / F</span>
              <span className="text-slate-400">Ball Cam</span>
            </div>
          </div>
        )}
        <button
          type="button"
          onClick={() => setShowControls((v) => !v)}
          className="flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#0b0e14]/86 px-2.5 py-1.5 text-[11px] text-slate-400 hover:text-white transition-colors"
        >
          <HelpCircle className="h-3.5 w-3.5" />
          <span>{showControls ? 'Hide Keys' : 'Show Keys'}</span>
        </button>
      </div>

      {/* Bottom-Right Radial Boost Meter (0-100) */}
      <div className="absolute bottom-5 right-5 flex items-center justify-center">
        <div className="relative h-28 w-28 rounded-full bg-[#0b0e14]/88 border border-white/12 flex items-center justify-center shadow-2xl">
          <svg className="h-24 w-24 rotate-[135deg]" viewBox="0 0 100 100">
            <circle
              cx="50"
              cy="50"
              r={radius}
              fill="none"
              stroke="rgba(255,255,255,0.1)"
              strokeWidth="8"
              strokeDasharray={`${maxArc} ${circumference}`}
              strokeLinecap="round"
            />
            <circle
              cx="50"
              cy="50"
              r={radius}
              fill="none"
              stroke={boostPct >= 99 ? '#38bdf8' : '#f59e0b'}
              strokeWidth="8"
              strokeDasharray={`${filledArc} ${circumference}`}
              strokeLinecap="round"
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="font-display text-3xl font-bold tabular-nums text-white leading-none">
              {boostPct}
            </span>
            <span className="mt-0.5 text-[10px] font-semibold tracking-wider text-amber-400 uppercase">
              Boost
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
