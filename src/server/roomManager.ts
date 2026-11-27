import type { WebSocket } from 'ws';
import {
  type GameEvent,
  type MatchMode,
  type PlayerInput,
  type PublicRoomSummary,
  type RoomSnapshot,
  type TeamSide,
} from '../shared/gameConstants.ts';
import {
  createPhysicsWorld,
  resetKickoffPositions,
  serializeBall,
  serializeCar,
  stepPhysicsWorld,
  type PhysicsWorld,
} from './physics.ts';
import { getPlayerStats, recordMatchResult } from './statsStore.ts';

interface ClientConnection {
  ws: WebSocket;
  team: TeamSide;
  name: string;
  input: PlayerInput;
}

interface GameRoom {
  code: string;
  mode: MatchMode;
  isPublic: boolean;
  hostName: string;
  matchDuration: number;
  world: PhysicsWorld;
  clients: {
    blue: ClientConnection | null;
    orange: ClientConnection | null;
  };
  pendingEvents: GameEvent[];
  statsRecorded: boolean;
  emptySince: number | null;
  tickCount: number;
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function defaultInput(): PlayerInput {
  return {
    throttle: 0,
    steer: 0,
    boost: false,
    drift: false,
    jumpSeq: 0,
  };
}

function generateRoomCode(existing: Map<string, GameRoom>): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
    if (!existing.has(code)) return code;
  }
  return `N${Date.now().toString(36).slice(-4).toUpperCase()}`;
}

export class RoomManager {
  private allSockets = new Set<WebSocket>();
  private rooms = new Map<string, GameRoom>();
  private socketToRoom = new Map<WebSocket, { code: string; team: TeamSide }>();
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private lastTickTime = Date.now();

  start(): void {
    if (this.intervalId) return;
    this.lastTickTime = Date.now();
    this.intervalId = setInterval(() => this.tick(), 1000 / 60);
  }

  stop(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  registerSocket(ws: WebSocket): void {
    this.allSockets.add(ws);
    this.sendLobbyState(ws);
    this.broadcastLobbyState();
  }

  getOnlineCount(): number {
    let count = 0;
    for (const ws of this.allSockets) {
      if (ws.readyState === 1) count++;
    }
    return count;
  }

  listPublicRooms(): PublicRoomSummary[] {
    const list: PublicRoomSummary[] = [];
    for (const room of this.rooms.values()) {
      if (!room.isPublic || room.mode !== 'custom') continue;
      if (room.emptySince !== null) continue;
      const humanCount = (room.clients.blue ? 1 : 0) + (room.clients.orange ? 1 : 0);
      if (humanCount === 0) continue;
      list.push({
        roomCode: room.code,
        hostName: room.hostName,
        blueName: room.world.cars.blue.name,
        orangeName: room.world.cars.orange.name,
        blueIsBot: room.world.cars.blue.isBot,
        orangeIsBot: room.world.cars.orange.isBot,
        humanCount,
        scoreBlue: room.world.score.blue,
        scoreOrange: room.world.score.orange,
        timeRemaining: Math.ceil(room.world.timeRemaining),
        phase: room.world.phase,
        matchDuration: room.matchDuration,
      });
    }
    return list.sort((a, b) => a.humanCount - b.humanCount);
  }

  handleMessage(ws: WebSocket, raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    const type = msg.type;
    if (type === 'ping') {
      this.sendJson(ws, { type: 'pong' });
    } else if (type === 'start_bot_match') {
      this.handleStartBotMatch(ws, msg);
    } else if (type === 'create_room') {
      this.handleCreateRoom(ws, msg);
    } else if (type === 'join_room') {
      this.handleJoinRoom(ws, msg);
    } else if (type === 'input') {
      this.handleInput(ws, msg);
    } else if (type === 'rematch') {
      this.handleRematch(ws);
    } else if (type === 'leave_room') {
      this.leaveRoomOnly(ws, false);
      this.broadcastLobbyState();
    }
  }

  private handleStartBotMatch(ws: WebSocket, msg: Record<string, unknown>): void {
    this.leaveRoomOnly(ws, false);

    const playerName = String(msg.name || 'Driver').trim().slice(0, 18) || 'Driver';
    const side: TeamSide = msg.side === 'orange' ? 'orange' : 'blue';
    const rawDuration = Number(msg.matchDuration);
    const matchDuration = rawDuration === 300 ? 300 : 180;
    const code = generateRoomCode(this.rooms);

    const blueName = side === 'blue' ? playerName : 'NitroBot';
    const orangeName = side === 'orange' ? playerName : 'NitroBot';
    const world = createPhysicsWorld(
      matchDuration,
      blueName,
      orangeName,
      side !== 'blue',
      side !== 'orange'
    );

    const room: GameRoom = {
      code,
      mode: 'bot',
      isPublic: false,
      hostName: playerName,
      matchDuration,
      world,
      clients: {
        blue: null,
        orange: null,
      },
      pendingEvents: [],
      statsRecorded: false,
      emptySince: null,
      tickCount: 0,
    };

    room.clients[side] = {
      ws,
      team: side,
      name: playerName,
      input: defaultInput(),
    };
    this.rooms.set(code, room);
    this.socketToRoom.set(ws, { code, team: side });

    this.sendJson(ws, {
      type: 'joined',
      roomCode: code,
      team: side,
      snapshot: this.buildSnapshot(room, []),
    });
    this.broadcastLobbyState();
  }

  private handleCreateRoom(ws: WebSocket, msg: Record<string, unknown>): void {
    this.leaveRoomOnly(ws, false);

    const playerName = String(msg.name || 'Driver').trim().slice(0, 18) || 'Driver';
    const side: TeamSide = msg.side === 'orange' ? 'orange' : 'blue';
    const isPublic = msg.isPublic !== false;
    const rawDuration = Number(msg.matchDuration);
    const matchDuration = rawDuration === 300 ? 300 : 180;
    const code = generateRoomCode(this.rooms);

    const blueName = side === 'blue' ? playerName : 'NitroBot';
    const orangeName = side === 'orange' ? playerName : 'NitroBot';
    const world = createPhysicsWorld(
      matchDuration,
      blueName,
      orangeName,
      side !== 'blue',
      side !== 'orange'
    );

    const room: GameRoom = {
      code,
      mode: 'custom',
      isPublic,
      hostName: playerName,
      matchDuration,
      world,
      clients: {
        blue: null,
        orange: null,
      },
      pendingEvents: [],
      statsRecorded: false,
      emptySince: null,
      tickCount: 0,
    };

    room.clients[side] = {
      ws,
      team: side,
      name: playerName,
      input: defaultInput(),
    };
    this.rooms.set(code, room);
    this.socketToRoom.set(ws, { code, team: side });

    this.sendJson(ws, {
      type: 'joined',
      roomCode: code,
      team: side,
      snapshot: this.buildSnapshot(room, []),
    });
    this.broadcastLobbyState();
  }

  private handleJoinRoom(ws: WebSocket, msg: Record<string, unknown>): void {
    this.leaveRoomOnly(ws, false);

    const code = String(msg.roomCode || '').trim().toUpperCase();
    const playerName = String(msg.name || 'Challenger').trim().slice(0, 18) || 'Challenger';
    const preferredSide: TeamSide | null =
      msg.side === 'blue' ? 'blue' : msg.side === 'orange' ? 'orange' : null;

    const room = this.rooms.get(code);
    if (!room) {
      this.sendJson(ws, {
        type: 'error',
        message: `Room "${code}" was not found.`,
      });
      return;
    }

    if (room.mode === 'bot') {
      this.sendJson(ws, {
        type: 'error',
        message: `Room "${code}" is not open for joining.`,
      });
      return;
    }

    const ok = this.joinRoomInstance(ws, room, playerName, preferredSide);
    if (!ok) {
      this.sendJson(ws, {
        type: 'error',
        message: `Room "${code}" is already full (1v1).`,
      });
      return;
    }
    this.broadcastLobbyState();
  }

  private joinRoomInstance(
    ws: WebSocket,
    room: GameRoom,
    playerName: string,
    preferredSide: TeamSide | null
  ): boolean {
    let assignedTeam: TeamSide | null = null;
    if (preferredSide && !room.clients[preferredSide]) {
      assignedTeam = preferredSide;
    } else if (!room.clients.orange) {
      assignedTeam = 'orange';
    } else if (!room.clients.blue) {
      assignedTeam = 'blue';
    }

    if (!assignedTeam) return false;

    const car = room.world.cars[assignedTeam];
    car.isBot = false;
    car.name = playerName;
    room.emptySince = null;

    room.clients[assignedTeam] = {
      ws,
      team: assignedTeam,
      name: playerName,
      input: defaultInput(),
    };
    this.socketToRoom.set(ws, { code: room.code, team: assignedTeam });

    const joinEvent: GameEvent = {
      type: 'player_joined',
      team: assignedTeam,
      message: `${playerName} joined ${assignedTeam.toUpperCase()}`,
    };
    room.pendingEvents.push(joinEvent);

    if (room.world.phase === 'ended') {
      this.resetMatch(room);
    }

    this.sendJson(ws, {
      type: 'joined',
      roomCode: room.code,
      team: assignedTeam,
      snapshot: this.buildSnapshot(room, [joinEvent]),
    });
    return true;
  }

  private handleInput(ws: WebSocket, msg: Record<string, unknown>): void {
    const ref = this.socketToRoom.get(ws);
    if (!ref) return;
    const room = this.rooms.get(ref.code);
    if (!room) return;
    const client = room.clients[ref.team];
    if (!client) return;

    client.input = {
      throttle: typeof msg.throttle === 'number' ? msg.throttle : 0,
      steer: typeof msg.steer === 'number' ? msg.steer : 0,
      boost: Boolean(msg.boost),
      drift: Boolean(msg.drift),
      jumpSeq: typeof msg.jumpSeq === 'number' ? msg.jumpSeq : client.input.jumpSeq,
    };
  }

  private handleRematch(ws: WebSocket): void {
    const ref = this.socketToRoom.get(ws);
    if (!ref) return;
    const room = this.rooms.get(ref.code);
    if (!room) return;

    this.resetMatch(room);
    const snap = this.buildSnapshot(room, []);
    this.broadcastRoom(room, { type: 'snapshot', snapshot: snap });
  }

  private resetMatch(room: GameRoom): void {
    const blueName = room.world.cars.blue.name;
    const orangeName = room.world.cars.orange.name;
    const blueIsBot = room.world.cars.blue.isBot;
    const orangeIsBot = room.world.cars.orange.isBot;

    room.world = createPhysicsWorld(
      room.matchDuration,
      blueName,
      orangeName,
      blueIsBot,
      orangeIsBot
    );
    resetKickoffPositions(room.world);
    room.pendingEvents = [];
    room.statsRecorded = false;
  }

  private leaveRoomOnly(ws: WebSocket, notifyLeft: boolean): void {
    const ref = this.socketToRoom.get(ws);
    if (!ref) return;
    this.socketToRoom.delete(ws);

    const room = this.rooms.get(ref.code);
    if (!room) return;

    const departing = room.clients[ref.team];
    room.clients[ref.team] = null;

    const otherTeam: TeamSide = ref.team === 'blue' ? 'orange' : 'blue';
    if (!room.clients[otherTeam]) {
      room.emptySince = Date.now();
    } else if (notifyLeft) {
      const car = room.world.cars[ref.team];
      car.isBot = true;
      car.name = 'NitroBot';
      room.pendingEvents.push({
        type: 'player_left',
        team: ref.team,
        message: `${departing?.name || 'Opponent'} left · Bot stepped in`,
      });
    }
  }

  removeSocket(ws: WebSocket): void {
    this.allSockets.delete(ws);
    this.leaveRoomOnly(ws, true);
    this.broadcastLobbyState();
  }

  private tick(): void {
    const now = Date.now();
    const dt = Math.min(0.033, Math.max(0.008, (now - this.lastTickTime) / 1000));
    this.lastTickTime = now;

    for (const [code, room] of this.rooms.entries()) {
      if (room.emptySince !== null && now - room.emptySince > 15000) {
        this.rooms.delete(code);
        continue;
      }
      if (!room.clients.blue && !room.clients.orange) {
        continue;
      }

      const inputs = {
        blue: room.clients.blue?.input ?? defaultInput(),
        orange: room.clients.orange?.input ?? defaultInput(),
      };

      stepPhysicsWorld(room.world, inputs, dt);

      if (room.world.events.length > 0) {
        room.pendingEvents.push(...room.world.events);
      }

      if (room.world.phase === 'ended' && !room.statsRecorded) {
        room.statsRecorded = true;
        this.persistMatchStats(room);
      }

      room.tickCount += 1;
      if (room.tickCount % 2 === 0 || room.pendingEvents.length > 0) {
        const events = room.pendingEvents.splice(0, room.pendingEvents.length);
        const snapshot = this.buildSnapshot(room, events);
        this.broadcastRoom(room, { type: 'snapshot', snapshot });
      }
    }
  }

  private persistMatchStats(room: GameRoom): void {
    const winner = room.world.winner;
    for (const side of ['blue', 'orange'] as TeamSide[]) {
      const client = room.clients[side];
      if (!client) continue;
      const goalsScored = room.world.goalsByPlayer[client.name] || 0;
      const updated = recordMatchResult(client.name, winner === side, goalsScored);
      this.sendJson(client.ws, {
        type: 'stats_updated',
        stats: updated,
      });
    }
    for (const side of ['blue', 'orange'] as TeamSide[]) {
      const client = room.clients[side];
      if (client) {
        this.sendJson(client.ws, {
          type: 'stats_updated',
          stats: getPlayerStats(client.name),
        });
      }
    }
  }

  private buildSnapshot(room: GameRoom, events: GameEvent[]): RoomSnapshot {
    const w = room.world;
    return {
      roomCode: room.code,
      mode: room.mode,
      isPublic: room.isPublic,
      matchDuration: room.matchDuration,
      phase: w.phase,
      timeRemaining: Number(w.timeRemaining.toFixed(2)),
      overtimeElapsed: Number(w.overtimeElapsed.toFixed(2)),
      countdownTimer: Number(w.countdownTimer.toFixed(2)),
      goalTimer: Number(w.goalTimer.toFixed(2)),
      lastGoalTeam: w.lastGoalTeam,
      lastGoalScorer: w.lastGoalScorer,
      lastGoalSpeedKmh: w.lastGoalSpeedKmh,
      winner: w.winner,
      score: { ...w.score },
      cars: {
        blue: serializeCar(w.cars.blue),
        orange: serializeCar(w.cars.orange),
      },
      ball: serializeBall(w.ball),
      boostPadCooldowns: w.boostPadCooldowns.map((v) => Number(v.toFixed(2))),
      events,
      serverTime: Date.now(),
    };
  }

  private sendLobbyState(ws: WebSocket): void {
    this.sendJson(ws, {
      type: 'lobby_state',
      onlineCount: this.getOnlineCount(),
      publicRooms: this.listPublicRooms(),
    });
  }

  private broadcastLobbyState(): void {
    const payload = JSON.stringify({
      type: 'lobby_state',
      onlineCount: this.getOnlineCount(),
      publicRooms: this.listPublicRooms(),
    });
    for (const ws of this.allSockets) {
      if (ws.readyState === 1 && !this.socketToRoom.has(ws)) {
        ws.send(payload);
      }
    }
  }

  private broadcastRoom(room: GameRoom, payload: unknown): void {
    const encoded = JSON.stringify(payload);
    for (const side of ['blue', 'orange'] as TeamSide[]) {
      const client = room.clients[side];
      if (client && client.ws.readyState === 1) {
        client.ws.send(encoded);
      }
    }
  }

  private sendJson(ws: WebSocket, payload: unknown): void {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(payload));
    }
  }
}
