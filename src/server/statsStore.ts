import fs from 'fs';
import path from 'path';
import type { PlayerStats } from '../shared/gameConstants.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATS_FILE = path.join(DATA_DIR, 'stats.json');

let statsMap: Record<string, PlayerStats> = {};

function ensureLoaded() {
  if (Object.keys(statsMap).length > 0) return;
  try {
    if (fs.existsSync(STATS_FILE)) {
      const raw = fs.readFileSync(STATS_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        statsMap = parsed;
      }
    }
  } catch {
    statsMap = {};
  }
}

function persist() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(STATS_FILE, JSON.stringify(statsMap, null, 2), 'utf-8');
  } catch {
    // Ignore disk write issues in read-only environments
  }
}

function normalizeName(name: string): string {
  return name.trim().slice(0, 20) || 'Driver';
}

export function getPlayerStats(name: string): PlayerStats {
  ensureLoaded();
  const clean = normalizeName(name);
  const key = clean.toLowerCase();
  if (!statsMap[key]) {
    return {
      name: clean,
      matches: 0,
      wins: 0,
      losses: 0,
      goals: 0,
      winStreak: 0,
      bestStreak: 0,
      updatedAt: Date.now(),
    };
  }
  return statsMap[key];
}

export function recordMatchResult(name: string, won: boolean, goalsScored: number): PlayerStats {
  ensureLoaded();
  const clean = normalizeName(name);
  const key = clean.toLowerCase();
  const prev = getPlayerStats(clean);

  const nextStreak = won ? prev.winStreak + 1 : 0;
  const updated: PlayerStats = {
    name: clean,
    matches: prev.matches + 1,
    wins: prev.wins + (won ? 1 : 0),
    losses: prev.losses + (won ? 0 : 1),
    goals: prev.goals + Math.max(0, Math.floor(goalsScored)),
    winStreak: nextStreak,
    bestStreak: Math.max(prev.bestStreak, nextStreak),
    updatedAt: Date.now(),
  };

  statsMap[key] = updated;
  persist();
  return updated;
}

export function getLeaderboard(limit = 10): PlayerStats[] {
  ensureLoaded();
  return Object.values(statsMap)
    .sort((a, b) => b.wins - a.wins || b.goals - a.goals)
    .slice(0, limit);
}
