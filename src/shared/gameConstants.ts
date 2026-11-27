export type TeamSide = 'blue' | 'orange';

export type MatchPhase = 'countdown' | 'playing' | 'goal' | 'overtime' | 'ended';

export type MatchMode = 'bot' | 'custom';

export const ARENA = {
  HALF_W: 48,
  HALF_L: 70,
  WALL_H: 30,
  CORNER_CHAMFER: 14, // |x| + |z| <= HALF_W + HALF_L - CORNER_CHAMFER = 104
  CORNER_SUM: 104,
  WALL_CURVE_R: 6.5, // Smooth quarter-pipe ramp radius between floor/ceiling and walls
  GOAL_HALF_W: 9.5,
  GOAL_H: 7.6,
  GOAL_DEPTH: 7.5,
  BALL_RADIUS: 2.35,
  CAR_HALF_W: 1.15,
  CAR_HALF_H: 0.55,
  CAR_HALF_L: 1.95,
  CAR_REST_Y: 0.55,
} as const;

export interface BoostPadDef {
  id: number;
  x: number;
  z: number;
  isBig: boolean;
  amount: number;
  respawnTime: number;
}

export const BOOST_PADS: BoostPadDef[] = [
  // 6 Big 100% Boost Orbs
  { id: 0, x: -37, z: -56, isBig: true, amount: 100, respawnTime: 10 },
  { id: 1, x: 37, z: -56, isBig: true, amount: 100, respawnTime: 10 },
  { id: 2, x: -37, z: 56, isBig: true, amount: 100, respawnTime: 10 },
  { id: 3, x: 37, z: 56, isBig: true, amount: 100, respawnTime: 10 },
  { id: 4, x: -41, z: 0, isBig: true, amount: 100, respawnTime: 10 },
  { id: 5, x: 41, z: 0, isBig: true, amount: 100, respawnTime: 10 },
  // 12 Small +12 Boost Pads
  { id: 6, x: 0, z: -48, isBig: false, amount: 12, respawnTime: 4 },
  { id: 7, x: 0, z: 48, isBig: false, amount: 12, respawnTime: 4 },
  { id: 8, x: -20, z: -34, isBig: false, amount: 12, respawnTime: 4 },
  { id: 9, x: 20, z: -34, isBig: false, amount: 12, respawnTime: 4 },
  { id: 10, x: -20, z: 34, isBig: false, amount: 12, respawnTime: 4 },
  { id: 11, x: 20, z: 34, isBig: false, amount: 12, respawnTime: 4 },
  { id: 12, x: -26, z: 0, isBig: false, amount: 12, respawnTime: 4 },
  { id: 13, x: 26, z: 0, isBig: false, amount: 12, respawnTime: 4 },
  { id: 14, x: -11, z: -18, isBig: false, amount: 12, respawnTime: 4 },
  { id: 15, x: 11, z: -18, isBig: false, amount: 12, respawnTime: 4 },
  { id: 16, x: -11, z: 18, isBig: false, amount: 12, respawnTime: 4 },
  { id: 17, x: 11, z: 18, isBig: false, amount: 12, respawnTime: 4 },
];

export interface PlayerInput {
  throttle: number; // -1..1
  steer: number; // -1..1
  boost: boolean;
  drift: boolean;
  jumpSeq: number; // increments each Spacebar press
}

export interface CarSnapshot {
  team: TeamSide;
  name: string;
  isBot: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  boost: number;
  isBoosting: boolean;
  isDrifting: boolean;
  onGround: boolean;
  steerAngle: number;
  wheelSpin: number;
  supersonic: boolean;
}

export interface BallSnapshot {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  lastTouchTeam: TeamSide | null;
}

export interface GameEvent {
  type: 'ball_hit' | 'boost_pickup' | 'jump' | 'dodge' | 'goal' | 'countdown_tick' | 'match_start' | 'match_end' | 'overtime_start' | 'player_joined' | 'player_left';
  team?: TeamSide;
  x?: number;
  y?: number;
  z?: number;
  intensity?: number;
  isBig?: boolean;
  scorerName?: string;
  speedKmh?: number;
  value?: number;
  message?: string;
}

export interface RoomSnapshot {
  roomCode: string;
  mode: MatchMode;
  isPublic: boolean;
  matchDuration: number;
  phase: MatchPhase;
  timeRemaining: number;
  overtimeElapsed: number;
  countdownTimer: number;
  goalTimer: number;
  lastGoalTeam: TeamSide | null;
  lastGoalScorer: string | null;
  lastGoalSpeedKmh: number;
  winner: TeamSide | null;
  score: {
    blue: number;
    orange: number;
  };
  cars: {
    blue: CarSnapshot;
    orange: CarSnapshot;
  };
  ball: BallSnapshot;
  boostPadCooldowns: number[]; // remaining seconds per pad (0 = active)
  events: GameEvent[];
  serverTime: number;
}

export interface PublicRoomSummary {
  roomCode: string;
  hostName: string;
  blueName: string;
  orangeName: string;
  blueIsBot: boolean;
  orangeIsBot: boolean;
  humanCount: number;
  scoreBlue: number;
  scoreOrange: number;
  timeRemaining: number;
  phase: MatchPhase;
  matchDuration: number;
}

export interface PlayerStats {
  name: string;
  matches: number;
  wins: number;
  losses: number;
  goals: number;
  winStreak: number;
  bestStreak: number;
  updatedAt: number;
}
