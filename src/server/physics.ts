import {
  ARENA,
  BOOST_PADS,
  type BallSnapshot,
  type CarSnapshot,
  type GameEvent,
  type MatchPhase,
  type PlayerInput,
  type TeamSide,
} from '../shared/gameConstants.ts';

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

function v3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

function quatIdentity(): Quat {
  return { x: 0, y: 0, z: 0, w: 1 };
}

function quatFromAxisAngle(ax: number, ay: number, az: number, angle: number): Quat {
  const half = angle * 0.5;
  const s = Math.sin(half);
  return { x: ax * s, y: ay * s, z: az * s, w: Math.cos(half) };
}

function quatMultiply(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

function quatNormalize(q: Quat): Quat {
  const len = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
}

function quatRotateVec(q: Quat, v: Vec3): Vec3 {
  const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
  const ix = qw * v.x + qy * v.z - qz * v.y;
  const iy = qw * v.y + qz * v.x - qx * v.z;
  const iz = qw * v.z + qx * v.y - qy * v.x;
  const iw = -qx * v.x - qy * v.y - qz * v.z;
  return {
    x: ix * qw + iw * -qx + iy * -qz - iz * -qy,
    y: iy * qw + iw * -qy + iz * -qx - ix * -qz,
    z: iz * qw + iw * -qz + ix * -qy - iy * -qx,
  };
}

function quatUnrotateVec(q: Quat, v: Vec3): Vec3 {
  return quatRotateVec({ x: -q.x, y: -q.y, z: -q.z, w: q.w }, v);
}

function quatFromTo(from: Vec3, to: Vec3): Quat {
  const dot = from.x * to.x + from.y * to.y + from.z * to.z;
  if (dot > 0.99999) return quatIdentity();
  if (dot < -0.99999) {
    // 180 deg rotation around an orthogonal axis
    let ax = 1, ay = 0, az = 0;
    if (Math.abs(from.x) > 0.8) {
      ax = 0; ay = 0; az = 1;
    }
    const cx = from.y * az - from.z * ay;
    const cy = from.z * ax - from.x * az;
    const cz = from.x * ay - from.y * ax;
    const len = Math.hypot(cx, cy, cz) || 1;
    return quatFromAxisAngle(cx / len, cy / len, cz / len, Math.PI);
  }
  const cx = from.y * to.z - from.z * to.y;
  const cy = from.z * to.x - from.x * to.z;
  const cz = from.x * to.y - from.y * to.x;
  return quatNormalize({ x: cx, y: cy, z: cz, w: 1 + dot });
}

function quatSlerp(a: Quat, b: Quat, t: number): Quat {
  let bx = b.x, by = b.y, bz = b.z, bw = b.w;
  let dot = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  if (dot > 0.9995) {
    return quatNormalize({
      x: a.x + (bx - a.x) * t,
      y: a.y + (by - a.y) * t,
      z: a.z + (bz - a.z) * t,
      w: a.w + (bw - a.w) * t,
    });
  }
  const theta0 = Math.acos(Math.min(1, Math.max(-1, dot)));
  const theta = theta0 * t;
  const sinTheta = Math.sin(theta);
  const sinTheta0 = Math.sin(theta0);
  const s0 = Math.cos(theta) - (dot * sinTheta) / sinTheta0;
  const s1 = sinTheta / sinTheta0;
  return {
    x: a.x * s0 + bx * s1,
    y: a.y * s0 + by * s1,
    z: a.z * s0 + bz * s1,
    w: a.w * s0 + bw * s1,
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

// Closest point inside the shrunk inner octagon (inset by R = WALL_CURVE_R)
function closestPointInShrunkOctagon(x: number, z: number, R: number): { ix: number; iz: number } {
  const maxW = ARENA.HALF_W - R;
  const maxL = ARENA.HALF_L - R;
  const cornerMax = ARENA.CORNER_SUM - R * Math.SQRT2;

  let ix = clamp(x, -maxW, maxW);
  let iz = clamp(z, -maxL, maxL);

  const absSum = Math.abs(ix) + Math.abs(iz);
  if (absSum > cornerMax) {
    const excess = (absSum - cornerMax) * 0.5;
    ix -= Math.sign(ix || 1) * excess;
    iz -= Math.sign(iz || 1) * excess;
  }

  return { ix, iz };
}

interface SurfaceContact {
  hit: boolean;
  normal: Vec3;
  penetration: number;
}

// Evaluate smooth C1-continuous arena walls, curved quarter-pipe ramps, corners, floor & ceiling
function queryArenaSurface(pos: Vec3, radius: number, allowGoalCavity: boolean): SurfaceContact {
  const R = ARENA.WALL_CURVE_R;
  const inGoalLane =
    allowGoalCavity &&
    Math.abs(pos.x) < ARENA.GOAL_HALF_W - radius * 0.4 &&
    pos.y < ARENA.GOAL_H - radius * 0.4 &&
    Math.abs(pos.z) > ARENA.HALF_L - R - 0.5;

  if (inGoalLane) {
    // Inside or entering goal cavity: flat turf + goal posts/back net
    let bestPen = 0;
    let bestNorm = v3(0, 1, 0);

    if (pos.y < radius) {
      bestPen = radius - pos.y;
      bestNorm = v3(0, 1, 0);
    }
    if (Math.abs(pos.z) > ARENA.HALF_L) {
      const sidePenX = Math.abs(pos.x) - (ARENA.GOAL_HALF_W - radius);
      if (sidePenX > bestPen) {
        bestPen = sidePenX;
        bestNorm = v3(pos.x >= 0 ? -1 : 1, 0, 0);
      }
      const roofPen = pos.y - (ARENA.GOAL_H - radius);
      if (roofPen > bestPen) {
        bestPen = roofPen;
        bestNorm = v3(0, -1, 0);
      }
    }
    const backPen = Math.abs(pos.z) - (ARENA.HALF_L + ARENA.GOAL_DEPTH - radius);
    if (backPen > bestPen) {
      bestPen = backPen;
      bestNorm = v3(0, 0, pos.z >= 0 ? -1 : 1);
    }

    return { hit: bestPen > 0, normal: bestNorm, penetration: bestPen };
  }

  const { ix, iz } = closestPointInShrunkOctagon(pos.x, pos.z, R);
  const dx = pos.x - ix;
  const dz = pos.z - iz;
  const horizDist = Math.hypot(dx, dz);

  // Inside the central flat floor / ceiling zone
  if (horizDist < 0.0001) {
    if (pos.y < radius) {
      return { hit: true, normal: v3(0, 1, 0), penetration: radius - pos.y };
    }
    if (pos.y > ARENA.WALL_H - radius) {
      return { hit: true, normal: v3(0, -1, 0), penetration: pos.y - (ARENA.WALL_H - radius) };
    }
    return { hit: false, normal: v3(0, 1, 0), penetration: 0 };
  }

  // Bottom curved transition (y < R)
  if (pos.y < R) {
    const dy = pos.y - R; // negative
    const dArc = Math.hypot(horizDist, dy);
    const limit = R - radius;
    const pen = dArc - limit;
    const inv = 1 / (dArc || 1);
    return {
      hit: pen > 0,
      normal: v3(-dx * inv, -dy * inv, -dz * inv),
      penetration: pen,
    };
  }

  // Top curved transition to ceiling (y > WALL_H - R)
  if (pos.y > ARENA.WALL_H - R) {
    const dy = pos.y - (ARENA.WALL_H - R); // positive
    const dArc = Math.hypot(horizDist, dy);
    const limit = R - radius;
    const pen = dArc - limit;
    const inv = 1 / (dArc || 1);
    return {
      hit: pen > 0,
      normal: v3(-dx * inv, -dy * inv, -dz * inv),
      penetration: pen,
    };
  }

  // Vertical side / end / angled corner walls (R <= y <= WALL_H - R)
  const limit = R - radius;
  const pen = horizDist - limit;
  const inv = 1 / horizDist;
  return {
    hit: pen > 0,
    normal: v3(-dx * inv, 0, -dz * inv),
    penetration: pen,
  };
}

export interface CarState {
  team: TeamSide;
  name: string;
  isBot: boolean;
  pos: Vec3;
  vel: Vec3;
  baseQuat: Quat; // Physical surface/air orientation without cosmetic flip spin
  quat: Quat;     // Visual orientation (baseQuat * flip spin)
  surfaceNormal: Vec3;
  boost: number;
  isBoosting: boolean;
  isDrifting: boolean;
  onGround: boolean;
  steerAngle: number;
  wheelSpin: number;
  supersonic: boolean;
  lastJumpSeq: number;
  canDoubleJump: boolean;
  airTime: number;
  flipTimer: number;
  flipAxis: 'pitch' | 'roll';
  flipDir: number;
  upsideDownTimer: number;
  botJumpCooldown: number;
  botStuckTimer: number;
}

export interface BallState {
  pos: Vec3;
  vel: Vec3;
  angVel: Vec3;
  quat: Quat;
  lastTouchTeam: TeamSide | null;
  lastTouchName: string | null;
  hitCooldown: number;
}

export interface PhysicsWorld {
  cars: {
    blue: CarState;
    orange: CarState;
  };
  ball: BallState;
  boostPadCooldowns: number[];
  phase: MatchPhase;
  matchDuration: number;
  timeRemaining: number;
  overtimeElapsed: number;
  countdownTimer: number;
  lastCountdownWhole: number;
  goalTimer: number;
  lastGoalTeam: TeamSide | null;
  lastGoalScorer: string | null;
  lastGoalSpeedKmh: number;
  winner: TeamSide | null;
  score: {
    blue: number;
    orange: number;
  };
  goalsByPlayer: Record<string, number>;
  events: GameEvent[];
}

function createInitialCar(team: TeamSide, name: string, isBot: boolean): CarState {
  const isBlue = team === 'blue';
  const yaw = isBlue ? 0 : Math.PI;
  const q = quatFromAxisAngle(0, 1, 0, yaw);
  return {
    team,
    name,
    isBot,
    pos: v3(0, ARENA.CAR_REST_Y, isBlue ? -38 : 38),
    vel: v3(0, 0, 0),
    baseQuat: { ...q },
    quat: { ...q },
    surfaceNormal: v3(0, 1, 0),
    boost: 34,
    isBoosting: false,
    isDrifting: false,
    onGround: true,
    steerAngle: 0,
    wheelSpin: 0,
    supersonic: false,
    lastJumpSeq: 0,
    canDoubleJump: false,
    airTime: 0,
    flipTimer: 0,
    flipAxis: 'pitch',
    flipDir: 1,
    upsideDownTimer: 0,
    botJumpCooldown: 0,
    botStuckTimer: 0,
  };
}

export function resetKickoffPositions(world: PhysicsWorld): void {
  const blue = world.cars.blue;
  const orange = world.cars.orange;

  const kickoffVariant = (world.score.blue + world.score.orange) % 3;
  let offsetX = 0;
  let offsetZ = 38;
  if (kickoffVariant === 1) {
    offsetX = 15;
    offsetZ = 34;
  } else if (kickoffVariant === 2) {
    offsetX = -15;
    offsetZ = 34;
  }

  const blueYaw = Math.atan2(-offsetX, offsetZ);
  blue.pos = v3(offsetX, ARENA.CAR_REST_Y, -offsetZ);
  blue.vel = v3(0, 0, 0);
  blue.baseQuat = quatFromAxisAngle(0, 1, 0, blueYaw);
  blue.quat = { ...blue.baseQuat };
  blue.surfaceNormal = v3(0, 1, 0);
  blue.boost = 34;
  blue.isBoosting = false;
  blue.isDrifting = false;
  blue.onGround = true;
  blue.canDoubleJump = false;
  blue.airTime = 0;
  blue.flipTimer = 0;
  blue.upsideDownTimer = 0;

  const orangeYaw = Math.atan2(offsetX, -offsetZ);
  orange.pos = v3(-offsetX, ARENA.CAR_REST_Y, offsetZ);
  orange.vel = v3(0, 0, 0);
  orange.baseQuat = quatFromAxisAngle(0, 1, 0, orangeYaw);
  orange.quat = { ...orange.baseQuat };
  orange.surfaceNormal = v3(0, 1, 0);
  orange.boost = 34;
  orange.isBoosting = false;
  orange.isDrifting = false;
  orange.onGround = true;
  orange.canDoubleJump = false;
  orange.airTime = 0;
  orange.flipTimer = 0;
  orange.upsideDownTimer = 0;

  world.ball = {
    pos: v3(0, ARENA.BALL_RADIUS, 0),
    vel: v3(0, 0, 0),
    angVel: v3(0, 0, 0),
    quat: quatIdentity(),
    lastTouchTeam: null,
    lastTouchName: null,
    hitCooldown: 0,
  };

  for (let i = 0; i < world.boostPadCooldowns.length; i++) {
    world.boostPadCooldowns[i] = 0;
  }
}

export function createPhysicsWorld(
  matchDuration = 180,
  blueName = 'Blue Striker',
  orangeName = 'NitroBot',
  blueIsBot = false,
  orangeIsBot = true
): PhysicsWorld {
  const world: PhysicsWorld = {
    cars: {
      blue: createInitialCar('blue', blueName, blueIsBot),
      orange: createInitialCar('orange', orangeName, orangeIsBot),
    },
    ball: {
      pos: v3(0, ARENA.BALL_RADIUS, 0),
      vel: v3(0, 0, 0),
      angVel: v3(0, 0, 0),
      quat: quatIdentity(),
      lastTouchTeam: null,
      lastTouchName: null,
      hitCooldown: 0,
    },
    boostPadCooldowns: BOOST_PADS.map(() => 0),
    phase: 'countdown',
    matchDuration,
    timeRemaining: matchDuration,
    overtimeElapsed: 0,
    countdownTimer: 3.0,
    lastCountdownWhole: 4,
    goalTimer: 0,
    lastGoalTeam: null,
    lastGoalScorer: null,
    lastGoalSpeedKmh: 0,
    winner: null,
    score: { blue: 0, orange: 0 },
    goalsByPlayer: {},
    events: [],
  };
  resetKickoffPositions(world);
  return world;
}

function computeBotInput(world: PhysicsWorld, car: CarState, dt: number): PlayerInput {
  car.botJumpCooldown = Math.max(0, car.botJumpCooldown - dt);
  const ball = world.ball;
  const isBlue = car.team === 'blue';
  const attackGoalZ = isBlue ? ARENA.HALF_L + 3 : -(ARENA.HALF_L + 3);
  const ownGoalZ = isBlue ? -ARENA.HALF_L : ARENA.HALF_L;

  const predX = clamp(ball.pos.x + ball.vel.x * 0.3, -ARENA.HALF_W + 4, ARENA.HALF_W - 4);
  const predZ = clamp(ball.pos.z + ball.vel.z * 0.3, -ARENA.HALF_L + 4, ARENA.HALF_L - 4);

  const toGoalX = 0 - predX;
  const toGoalZ = attackGoalZ - predZ;
  const toGoalLen = Math.hypot(toGoalX, toGoalZ) || 1;
  const dirGoalX = toGoalX / toGoalLen;
  const dirGoalZ = toGoalZ / toGoalLen;

  let targetX = predX - dirGoalX * 4.5;
  let targetZ = predZ - dirGoalZ * 4.5;

  const ballToOwnDist = Math.abs(ball.pos.z - ownGoalZ);
  const carToOwnDist = Math.abs(car.pos.z - ownGoalZ);
  if (carToOwnDist > ballToOwnDist + 5) {
    const sideOffset = car.pos.x > ball.pos.x ? 9 : -9;
    targetX = clamp(ball.pos.x + sideOffset, -ARENA.HALF_W + 7, ARENA.HALF_W - 7);
    targetZ = isBlue
      ? clamp(ball.pos.z - 15, -ARENA.HALF_L + 7, ARENA.HALF_L - 7)
      : clamp(ball.pos.z + 15, -ARENA.HALF_L + 7, ARENA.HALF_L - 7);
  }

  const distToBall = Math.hypot(ball.pos.x - car.pos.x, ball.pos.z - car.pos.z);
  if (car.boost < 20 && distToBall > 32 && carToOwnDist < ballToOwnDist) {
    let bestPadDist = 999;
    for (let i = 0; i < 6; i++) {
      if (world.boostPadCooldowns[i] <= 0) {
        const pad = BOOST_PADS[i];
        const d = Math.hypot(pad.x - car.pos.x, pad.z - car.pos.z);
        if (d < bestPadDist) {
          bestPadDist = d;
          targetX = pad.x;
          targetZ = pad.z;
        }
      }
    }
  }

  const carFwd = quatRotateVec(car.baseQuat, v3(0, 0, 1));
  const carRight = quatRotateVec(car.baseQuat, v3(1, 0, 0));
  const toBallX = predX - car.pos.x;
  const toBallZ = predZ - car.pos.z;
  const alignment = (toBallX * carFwd.x + toBallZ * carFwd.z) / (Math.hypot(toBallX, toBallZ) || 1);

  if (distToBall < 13 && alignment > 0.7 && carToOwnDist <= ballToOwnDist + 3) {
    targetX = predX;
    targetZ = predZ;
  }

  const dx = targetX - car.pos.x;
  const dz = targetZ - car.pos.z;
  const targetLen = Math.hypot(dx, dz) || 1;
  const dirX = dx / targetLen;
  const dirZ = dz / targetLen;

  // Signed lateral offset relative to car's actual 3D forward/right vectors
  const fwdDot = dirX * carFwd.x + dirZ * carFwd.z;
  const rightDot = dirX * carRight.x + dirZ * carRight.z;
  const angleDiff = Math.atan2(rightDot, fwdDot); // +rightDot -> steer left or right? Note right is +X, steer=+1 turns right (-yaw)

  const speed = Math.hypot(car.vel.x, car.vel.z);
  if (speed < 2.2) {
    car.botStuckTimer += dt;
  } else {
    car.botStuckTimer = 0;
  }

  let throttle = 1;
  let steer = clamp(-angleDiff * 2.2, -1, 1);
  let drift = Math.abs(angleDiff) > 1.15 && speed > 14;
  let boost = Math.abs(angleDiff) < 0.32 && car.boost > 8 && distToBall > 12;
  let jumpSeq = car.lastJumpSeq;

  if (car.botStuckTimer > 0.85) {
    throttle = -1;
    steer = angleDiff > 0 ? 1 : -1;
    boost = false;
    if (car.botStuckTimer > 1.6) {
      car.botStuckTimer = 0;
    }
  } else if (Math.abs(angleDiff) > 2.35 && targetLen < 14) {
    throttle = -1;
    steer = -steer;
    drift = false;
    boost = false;
  }

  if (
    distToBall < 7 &&
    alignment > 0.82 &&
    ball.pos.y > 1.7 &&
    ball.pos.y < 6.5 &&
    car.botJumpCooldown <= 0 &&
    car.onGround &&
    car.surfaceNormal.y > 0.7
  ) {
    jumpSeq = car.lastJumpSeq + 1;
    car.botJumpCooldown = 1.6;
  } else if (
    !car.onGround &&
    car.canDoubleJump &&
    car.airTime > 0.14 &&
    car.airTime < 0.5 &&
    distToBall < 5.5 &&
    alignment > 0.75
  ) {
    jumpSeq = car.lastJumpSeq + 1;
  }

  return { throttle, steer, boost, drift, jumpSeq };
}

function updateCarPhysics(
  world: PhysicsWorld,
  car: CarState,
  input: PlayerInput,
  dt: number,
  allowMove: boolean
): void {
  const throttle = allowMove ? clamp(input.throttle, -1, 1) : 0;
  const steerInput = allowMove ? clamp(input.steer, -1, 1) : 0;
  const wantBoost = allowMove && input.boost && car.boost > 0.5;
  const wantDrift = allowMove && input.drift;
  const jumpTriggered = allowMove && input.jumpSeq !== car.lastJumpSeq;
  car.lastJumpSeq = input.jumpSeq;

  car.isBoosting = wantBoost;
  car.isDrifting = wantDrift && car.onGround;
  car.steerAngle += (steerInput * 0.45 - car.steerAngle) * Math.min(1, dt * 14);

  const carFwd = quatRotateVec(car.baseQuat, v3(0, 0, 1));
  const carRight = quatRotateVec(car.baseQuat, v3(1, 0, 0));
  const carUp = quatRotateVec(car.baseQuat, v3(0, 1, 0));

  let fwdSpeed = car.vel.x * carFwd.x + car.vel.y * carFwd.y + car.vel.z * carFwd.z;
  let latSpeed = car.vel.x * carRight.x + car.vel.y * carRight.y + car.vel.z * carRight.z;
  const normSpeed = car.vel.x * car.surfaceNormal.x + car.vel.y * car.surfaceNormal.y + car.vel.z * car.surfaceNormal.z;

  if (car.onGround) {
    const N = car.surfaceNormal;
    // Align car's local UP smoothly to the surface normal (floor, curved ramp, vertical wall, or ceiling!)
    const alignDelta = quatFromTo(carUp, N);
    const alignedQuat = quatNormalize(quatMultiply(alignDelta, car.baseQuat));
    car.baseQuat = quatSlerp(car.baseQuat, alignedQuat, Math.min(1, dt * 24));

    // Steering rotates around surface normal N
    const speedFactor = clamp(Math.abs(fwdSpeed) / 10, 0.25, 1.0);
    const reverseSign = fwdSpeed >= -1.0 ? 1 : -1;
    const turnRate = wantDrift ? 4.35 : 2.95;
    const steerAngleDelta = -steerInput * turnRate * speedFactor * reverseSign * dt;
    if (Math.abs(steerAngleDelta) > 0.00001) {
      const qSteer = quatFromAxisAngle(N.x, N.y, N.z, steerAngleDelta);
      car.baseQuat = quatNormalize(quatMultiply(qSteer, car.baseQuat));
    }

    // Recompute basis after steering & alignment
    const newFwd = quatRotateVec(car.baseQuat, v3(0, 0, 1));
    const newRight = quatRotateVec(car.baseQuat, v3(1, 0, 0));

    const accel = 46;
    const maxNormalSpeed = 37;
    const maxBoostSpeed = 52;

    if (throttle !== 0) {
      if (throttle > 0 && fwdSpeed < maxNormalSpeed) {
        fwdSpeed += throttle * accel * dt;
      } else if (throttle < 0 && fwdSpeed > -24) {
        const brakeMult = fwdSpeed > 1 ? 1.85 : 1.0;
        fwdSpeed += throttle * accel * brakeMult * dt;
      }
    } else if (!wantBoost) {
      fwdSpeed *= Math.max(0, 1 - 1.8 * dt);
    }

    if (wantBoost) {
      fwdSpeed = Math.min(maxBoostSpeed, fwdSpeed + 56 * dt);
      car.boost = Math.max(0, car.boost - 32 * dt);
    }

    const latGrip = wantDrift ? 2.6 : 11.5;
    latSpeed *= Math.max(0, 1 - latGrip * dt);

    // Reconstruct velocity on the surface plane + preserve normal push into surface
    const totalSurfaceSpeed = Math.hypot(fwdSpeed, latSpeed);
    const onSteepWallOrCeiling = N.y < 0.65;

    // Gravity component along surface when climbing walls (lightened slightly while driving so wall climbs feel brisk)
    let gravAlongFwd = -11.0 * newFwd.y * dt;
    if (wantBoost || Math.abs(throttle) > 0.1) {
      gravAlongFwd *= 0.45;
    }
    fwdSpeed += gravAlongFwd;

    car.vel.x = newFwd.x * fwdSpeed + newRight.x * latSpeed;
    car.vel.y = newFwd.y * fwdSpeed + newRight.y * latSpeed;
    car.vel.z = newFwd.z * fwdSpeed + newRight.z * latSpeed;

    // Tire adhesion on walls/ceiling when moving at speed (> 4.5 u/s) or boosting
    if (onSteepWallOrCeiling) {
      if (totalSurfaceSpeed > 4.5 || wantBoost) {
        // Gentle inward tire suction keeps wheels planted while climbing curved ramps/walls/ceiling
        car.vel.x -= N.x * 11 * dt;
        car.vel.y -= N.y * 11 * dt;
        car.vel.z -= N.z * 11 * dt;
      } else {
        // Stalled on a steep wall or ceiling -> detach and fall gracefully under gravity
        car.onGround = false;
        car.vel.x += N.x * 2.5;
        car.vel.y += N.y * 2.5 - 2.0;
        car.vel.z += N.z * 2.5;
      }
    } else if (normSpeed < 0) {
      // Keep grounded cleanly on floor/ramps
      car.vel.x -= N.x * normSpeed;
      car.vel.y -= N.y * normSpeed;
      car.vel.z -= N.z * normSpeed;
    }
  } else {
    // Airborne physics
    car.airTime += dt;
    car.vel.y -= 24.5 * dt;

    if (car.flipTimer <= 0) {
      // Mid-air yaw (around local up) and pitch (around local right)
      const yawDelta = -steerInput * 2.25 * dt;
      const pitchDelta = throttle * 2.55 * dt;
      if (Math.abs(yawDelta) > 0.00001) {
        const qYaw = quatFromAxisAngle(0, 1, 0, yawDelta);
        car.baseQuat = quatNormalize(quatMultiply(qYaw, car.baseQuat));
      }
      if (Math.abs(pitchDelta) > 0.00001) {
        const qPitch = quatFromAxisAngle(1, 0, 0, pitchDelta);
        car.baseQuat = quatNormalize(quatMultiply(car.baseQuat, qPitch));
      }
    }

    if (wantBoost) {
      const boostFwd = quatRotateVec(car.baseQuat, v3(0, 0, 1));
      car.vel.x += boostFwd.x * 46 * dt;
      car.vel.y += boostFwd.y * 46 * dt;
      car.vel.z += boostFwd.z * 46 * dt;
      car.boost = Math.max(0, car.boost - 32 * dt);
    }

    const totalSpd = Math.hypot(car.vel.x, car.vel.y, car.vel.z);
    if (totalSpd > 56) {
      const s = 56 / totalSpd;
      car.vel.x *= s;
      car.vel.y *= s;
      car.vel.z *= s;
    }
  }

  // Jump & Double-jump / Dodge-flip
  if (jumpTriggered) {
    if (car.onGround) {
      const N = car.surfaceNormal;
      car.onGround = false;
      // Launch perpendicular to whichever surface the car is driving on (floor OR wall!)
      car.vel.x += N.x * 14.5;
      car.vel.y += N.y * 14.5 + (N.y < 0.7 ? 3.5 : 0);
      car.vel.z += N.z * 14.5;
      car.pos.x += N.x * 0.14;
      car.pos.y += N.y * 0.14;
      car.pos.z += N.z * 0.14;
      car.canDoubleJump = true;
      car.airTime = 0;
      world.events.push({
        type: 'jump',
        team: car.team,
        x: car.pos.x,
        y: car.pos.y,
        z: car.pos.z,
      });
    } else if (car.canDoubleJump && car.airTime < 1.4) {
      car.canDoubleJump = false;
      const hasDir = Math.abs(throttle) > 0.25 || Math.abs(steerInput) > 0.25;
      if (hasDir) {
        let localDirX = -steerInput;
        let localDirZ = throttle;
        const mag = Math.hypot(localDirX, localDirZ) || 1;
        localDirX /= mag;
        localDirZ /= mag;

        // Project horizontal dodge direction from car forward/right
        let hFwdX = carFwd.x, hFwdZ = carFwd.z;
        const hFwdLen = Math.hypot(hFwdX, hFwdZ) || 1;
        hFwdX /= hFwdLen; hFwdZ /= hFwdLen;
        let hRightX = carRight.x, hRightZ = carRight.z;
        const hRightLen = Math.hypot(hRightX, hRightZ) || 1;
        hRightX /= hRightLen; hRightZ /= hRightLen;

        const dodgeWorldX = hFwdX * localDirZ + hRightX * localDirX;
        const dodgeWorldZ = hFwdZ * localDirZ + hRightZ * localDirX;
        car.vel.x += dodgeWorldX * 20.0;
        car.vel.z += dodgeWorldZ * 20.0;
        car.vel.y = Math.max(car.vel.y * 0.35, 3.2);

        car.flipTimer = 0.42;
        if (Math.abs(localDirZ) >= Math.abs(localDirX)) {
          car.flipAxis = 'pitch';
          car.flipDir = localDirZ >= 0 ? 1 : -1;
        } else {
          car.flipAxis = 'roll';
          car.flipDir = localDirX >= 0 ? 1 : -1;
        }

        world.events.push({
          type: 'dodge',
          team: car.team,
          x: car.pos.x,
          y: car.pos.y,
          z: car.pos.z,
        });
      } else {
        car.vel.y = Math.max(car.vel.y, 0) + 11.5;
        world.events.push({
          type: 'jump',
          team: car.team,
          x: car.pos.x,
          y: car.pos.y,
          z: car.pos.z,
        });
      }
    }
  }

  // Integrate position
  car.pos.x += car.vel.x * dt;
  car.pos.y += car.vel.y * dt;
  car.pos.z += car.vel.z * dt;

  car.wheelSpin += fwdSpeed * dt * 1.4;
  car.supersonic = Math.hypot(car.vel.x, car.vel.y, car.vel.z) > 43;

  // Query smooth stadium surface contact (floor, curved wall ramps, vertical walls, corners, ceiling)
  const contact = queryArenaSurface(car.pos, ARENA.CAR_REST_Y, true);
  // Also allow a small sticky snap distance (0.35u) if already driving on a wall/ramp
  const stickyContact = car.onGround
    ? queryArenaSurface(car.pos, ARENA.CAR_REST_Y + 0.35, true)
    : contact;

  if (contact.hit) {
    const N = contact.normal;
    car.pos.x += N.x * contact.penetration;
    car.pos.y += N.y * contact.penetration;
    car.pos.z += N.z * contact.penetration;

    const vn = car.vel.x * N.x + car.vel.y * N.y + car.vel.z * N.z;
    if (vn < 0) {
      // Soft suspension absorption when landing on wheels vs slight bounce on roof
      const currentUp = quatRotateVec(car.baseQuat, v3(0, 1, 0));
      const wheelAlignment = currentUp.x * N.x + currentUp.y * N.y + currentUp.z * N.z;
      const bounce = wheelAlignment > 0.3 ? 0.05 : 0.35;
      car.vel.x -= (1 + bounce) * vn * N.x;
      car.vel.y -= (1 + bounce) * vn * N.y;
      car.vel.z -= (1 + bounce) * vn * N.z;
    }

    car.surfaceNormal = N;

    // Check if landed upside down on floor
    const currentUp = quatRotateVec(car.baseQuat, v3(0, 1, 0));
    const alignedToSurface = currentUp.x * N.x + currentUp.y * N.y + currentUp.z * N.z;
    if (N.y > 0.7 && alignedToSurface < 0.25) {
      car.upsideDownTimer += dt;
      car.onGround = false;
      if (car.upsideDownTimer > 0.25) {
        const rightFix = quatFromTo(currentUp, N);
        car.baseQuat = quatNormalize(quatMultiply(rightFix, car.baseQuat));
        car.flipTimer = 0;
        car.upsideDownTimer = 0;
        car.onGround = true;
      }
    } else {
      car.upsideDownTimer = 0;
      car.onGround = true;
      car.canDoubleJump = false;
      car.airTime = 0;
    }
  } else if (car.onGround && stickyContact.hit && (Math.hypot(car.vel.x, car.vel.y, car.vel.z) > 4.5 || wantBoost)) {
    // Keep wheels smoothly tracking curved wall-to-floor or wall-to-ceiling transitions at speed
    const N = stickyContact.normal;
    const gap = 0.35 - stickyContact.penetration;
    if (gap > 0) {
      car.pos.x -= N.x * gap * 0.65;
      car.pos.y -= N.y * gap * 0.65;
      car.pos.z -= N.z * gap * 0.65;
    }
    car.surfaceNormal = N;
  } else {
    car.onGround = false;
    car.upsideDownTimer = 0;
  }

  // Update visual quaternion (baseQuat + active flip spin)
  if (car.flipTimer > 0) {
    car.flipTimer = Math.max(0, car.flipTimer - dt);
    const progress = 1 - car.flipTimer / 0.42;
    const flipAngle = progress * Math.PI * 2 * car.flipDir;
    const qFlip =
      car.flipAxis === 'pitch'
        ? quatFromAxisAngle(1, 0, 0, flipAngle)
        : quatFromAxisAngle(0, 0, 1, flipAngle);
    car.quat = quatNormalize(quatMultiply(car.baseQuat, qFlip));
  } else {
    car.quat = { ...car.baseQuat };
  }

  // Boost pad pickup check
  for (let i = 0; i < BOOST_PADS.length; i++) {
    if (world.boostPadCooldowns[i] > 0) continue;
    if (car.boost >= 99.5) continue;
    const pad = BOOST_PADS[i];
    const pickupRadius = pad.isBig ? 2.8 : 2.1;
    const dx = car.pos.x - pad.x;
    const dz = car.pos.z - pad.z;
    if (car.pos.y < 2.4 && dx * dx + dz * dz < pickupRadius * pickupRadius) {
      car.boost = Math.min(100, car.boost + pad.amount);
      world.boostPadCooldowns[i] = pad.respawnTime;
      world.events.push({
        type: 'boost_pickup',
        team: car.team,
        isBig: pad.isBig,
        x: pad.x,
        y: 0.6,
        z: pad.z,
      });
    }
  }
}

function resolveCarVsCar(world: PhysicsWorld): void {
  const a = world.cars.blue;
  const b = world.cars.orange;
  const dx = b.pos.x - a.pos.x;
  const dy = b.pos.y - a.pos.y;
  const dz = b.pos.z - a.pos.z;
  const dist = Math.hypot(dx, dy, dz);
  const minDist = 2.85;
  if (dist > 0.001 && dist < minDist) {
    const nx = dx / dist;
    const ny = dy / dist;
    const nz = dz / dist;
    const overlap = minDist - dist;
    a.pos.x -= nx * overlap * 0.5;
    a.pos.y -= ny * overlap * 0.5;
    a.pos.z -= nz * overlap * 0.5;
    b.pos.x += nx * overlap * 0.5;
    b.pos.y += ny * overlap * 0.5;
    b.pos.z += nz * overlap * 0.5;

    const rvx = b.vel.x - a.vel.x;
    const rvy = b.vel.y - a.vel.y;
    const rvz = b.vel.z - a.vel.z;
    const vn = rvx * nx + rvy * ny + rvz * nz;
    if (vn < 0) {
      const restitution = 0.75;
      const j = -(1 + restitution) * vn * 0.5;
      a.vel.x -= j * nx;
      a.vel.y -= j * ny;
      a.vel.z -= j * nz;
      b.vel.x += j * nx;
      b.vel.y += j * ny;
      b.vel.z += j * nz;
    }
  }
}

function resolveCarVsBall(world: PhysicsWorld, car: CarState): void {
  const ball = world.ball;
  const relWorld = v3(ball.pos.x - car.pos.x, ball.pos.y - car.pos.y, ball.pos.z - car.pos.z);
  const relLocal = quatUnrotateVec(car.quat, relWorld);

  const closestLocal = v3(
    clamp(relLocal.x, -ARENA.CAR_HALF_W, ARENA.CAR_HALF_W),
    clamp(relLocal.y, -ARENA.CAR_HALF_H, ARENA.CAR_HALF_H),
    clamp(relLocal.z, -ARENA.CAR_HALF_L, ARENA.CAR_HALF_L)
  );

  const diffLocal = v3(
    relLocal.x - closestLocal.x,
    relLocal.y - closestLocal.y,
    relLocal.z - closestLocal.z
  );
  const distSq = diffLocal.x * diffLocal.x + diffLocal.y * diffLocal.y + diffLocal.z * diffLocal.z;

  if (distSq >= ARENA.BALL_RADIUS * ARENA.BALL_RADIUS) return;

  const dist = Math.sqrt(distSq);
  let normalLocal: Vec3;
  if (dist > 0.0001) {
    normalLocal = v3(diffLocal.x / dist, diffLocal.y / dist, diffLocal.z / dist);
  } else {
    normalLocal = v3(0, 1, 0);
  }

  const normalWorld = quatRotateVec(car.quat, normalLocal);
  const penetration = ARENA.BALL_RADIUS - dist;

  ball.pos.x += normalWorld.x * penetration * 1.02;
  ball.pos.y += normalWorld.y * penetration * 1.02;
  ball.pos.z += normalWorld.z * penetration * 1.02;

  const rvx = ball.vel.x - car.vel.x;
  const rvy = ball.vel.y - car.vel.y;
  const rvz = ball.vel.z - car.vel.z;
  const vn = rvx * normalWorld.x + rvy * normalWorld.y + rvz * normalWorld.z;

  if (vn < 0) {
    const flipBonus = car.flipTimer > 0 ? 1.35 : 1.0;
    const restitution = 0.85 * flipBonus;
    const impulse = -(1 + restitution) * vn;

    ball.vel.x += normalWorld.x * impulse + car.vel.x * 0.22 * flipBonus;
    ball.vel.y += normalWorld.y * impulse + Math.max(0, car.vel.y * 0.18) + (car.flipTimer > 0 ? 3.5 : 1.5);
    ball.vel.z += normalWorld.z * impulse + car.vel.z * 0.22 * flipBonus;

    car.vel.x -= normalWorld.x * impulse * 0.12;
    car.vel.z -= normalWorld.z * impulse * 0.12;

    ball.angVel.x = ball.vel.z / ARENA.BALL_RADIUS;
    ball.angVel.z = -ball.vel.x / ARENA.BALL_RADIUS;
    ball.angVel.y += (car.vel.x * normalWorld.z - car.vel.z * normalWorld.x) * 0.15;

    ball.lastTouchTeam = car.team;
    ball.lastTouchName = car.name;

    if (ball.hitCooldown <= 0) {
      ball.hitCooldown = 0.08;
      const hitSpeed = Math.abs(vn) + Math.hypot(car.vel.x, car.vel.z) * 0.3;
      world.events.push({
        type: 'ball_hit',
        team: car.team,
        x: ball.pos.x,
        y: ball.pos.y,
        z: ball.pos.z,
        intensity: clamp(hitSpeed / 40, 0.2, 1.0),
      });
    }
  }
}

function updateBallPhysics(world: PhysicsWorld, dt: number): TeamSide | null {
  const ball = world.ball;
  ball.hitCooldown = Math.max(0, ball.hitCooldown - dt);

  ball.vel.y -= 22.0 * dt;
  const airDrag = Math.max(0, 1 - 0.15 * dt);
  ball.vel.x *= airDrag;
  ball.vel.z *= airDrag;

  ball.pos.x += ball.vel.x * dt;
  ball.pos.y += ball.vel.y * dt;
  ball.pos.z += ball.vel.z * dt;

  const maxBallSpeed = 80;
  const bSpd = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);
  if (bSpd > maxBallSpeed) {
    const s = maxBallSpeed / bSpd;
    ball.vel.x *= s;
    ball.vel.y *= s;
    ball.vel.z *= s;
  }

  const wx = ball.angVel.x * dt;
  const wy = ball.angVel.y * dt;
  const wz = ball.angVel.z * dt;
  const wLen = Math.hypot(wx, wy, wz);
  if (wLen > 0.0001) {
    const dq = quatFromAxisAngle(wx / wLen, wy / wLen, wz / wLen, wLen);
    ball.quat = quatNormalize(quatMultiply(dq, ball.quat));
  }

  const R = ARENA.BALL_RADIUS;
  const surface = queryArenaSurface(ball.pos, R, true);
  if (surface.hit) {
    const N = surface.normal;
    ball.pos.x += N.x * surface.penetration;
    ball.pos.y += N.y * surface.penetration;
    ball.pos.z += N.z * surface.penetration;

    const vn = ball.vel.x * N.x + ball.vel.y * N.y + ball.vel.z * N.z;
    if (vn < 0) {
      if (ball.hitCooldown <= 0 && Math.abs(vn) > 7.5) {
        ball.hitCooldown = 0.1;
        world.events.push({
          type: 'ball_hit',
          x: ball.pos.x,
          y: ball.pos.y,
          z: ball.pos.z,
          intensity: clamp(Math.abs(vn) / 36, 0.15, 0.75),
        });
      }
      const restitution = N.y > 0.8 ? 0.72 : 0.82;
      if (N.y > 0.8 && Math.abs(vn) < 1.5) {
        ball.vel.x -= vn * N.x;
        ball.vel.y -= vn * N.y;
        ball.vel.z -= vn * N.z;
      } else {
        ball.vel.x -= (1 + restitution) * vn * N.x;
        ball.vel.y -= (1 + restitution) * vn * N.y;
        ball.vel.z -= (1 + restitution) * vn * N.z;
      }
    }

    if (N.y > 0.85) {
      ball.vel.x *= Math.max(0, 1 - 0.3 * dt);
      ball.vel.z *= Math.max(0, 1 - 0.3 * dt);
      ball.angVel.x = ball.vel.z / R;
      ball.angVel.z = -ball.vel.x / R;
      ball.angVel.y *= Math.max(0, 1 - 1.5 * dt);
    }
  }

  // Goal Detection
  const inGoalMouth =
    Math.abs(ball.pos.x) < ARENA.GOAL_HALF_W - R * 0.25 &&
    ball.pos.y < ARENA.GOAL_H - R * 0.25;

  if (inGoalMouth) {
    if (ball.pos.z > ARENA.HALF_L + R * 0.45) {
      return 'blue';
    }
    if (ball.pos.z < -(ARENA.HALF_L + R * 0.45)) {
      return 'orange';
    }
  }

  return null;
}

export function stepPhysicsWorld(
  world: PhysicsWorld,
  inputs: { blue: PlayerInput; orange: PlayerInput },
  dt: number
): void {
  world.events = [];

  for (let i = 0; i < world.boostPadCooldowns.length; i++) {
    if (world.boostPadCooldowns[i] > 0) {
      world.boostPadCooldowns[i] = Math.max(0, world.boostPadCooldowns[i] - dt);
    }
  }

  if (world.phase === 'ended') {
    return;
  }

  if (world.phase === 'countdown') {
    world.countdownTimer -= dt;
    const whole = Math.ceil(world.countdownTimer);
    if (whole !== world.lastCountdownWhole && whole >= 1 && whole <= 3) {
      world.lastCountdownWhole = whole;
      world.events.push({ type: 'countdown_tick', value: whole });
    }
    if (world.countdownTimer <= 0) {
      world.countdownTimer = 0;
      world.phase = world.overtimeElapsed > 0 || world.timeRemaining <= 0 ? 'overtime' : 'playing';
      world.events.push({ type: 'match_start' });
    }
    return;
  }

  if (world.phase === 'goal') {
    world.goalTimer -= dt;
    const blueInput = world.cars.blue.isBot ? computeBotInput(world, world.cars.blue, dt) : inputs.blue;
    const orangeInput = world.cars.orange.isBot ? computeBotInput(world, world.cars.orange, dt) : inputs.orange;
    updateCarPhysics(world, world.cars.blue, blueInput, dt, true);
    updateCarPhysics(world, world.cars.orange, orangeInput, dt, true);

    if (world.goalTimer <= 0) {
      if (world.overtimeElapsed > 0) {
        world.phase = 'ended';
        world.winner = world.score.blue > world.score.orange ? 'blue' : 'orange';
        world.events.push({ type: 'match_end', team: world.winner });
      } else {
        resetKickoffPositions(world);
        world.phase = 'countdown';
        world.countdownTimer = 2.6;
        world.lastCountdownWhole = 4;
      }
    }
    return;
  }

  const blueInput = world.cars.blue.isBot ? computeBotInput(world, world.cars.blue, dt) : inputs.blue;
  const orangeInput = world.cars.orange.isBot ? computeBotInput(world, world.cars.orange, dt) : inputs.orange;

  updateCarPhysics(world, world.cars.blue, blueInput, dt, true);
  updateCarPhysics(world, world.cars.orange, orangeInput, dt, true);
  resolveCarVsCar(world);
  resolveCarVsBall(world, world.cars.blue);
  resolveCarVsBall(world, world.cars.orange);

  const scoredBy = updateBallPhysics(world, dt);

  if (scoredBy) {
    world.score[scoredBy] += 1;
    const scorerCar = world.cars[scoredBy];
    const scorerName = world.ball.lastTouchTeam === scoredBy && world.ball.lastTouchName
      ? world.ball.lastTouchName
      : scorerCar.name;

    world.goalsByPlayer[scorerName] = (world.goalsByPlayer[scorerName] || 0) + 1;

    const ballSpeed = Math.hypot(world.ball.vel.x, world.ball.vel.y, world.ball.vel.z);
    const speedKmh = Math.round(ballSpeed * 3.1);

    world.lastGoalTeam = scoredBy;
    world.lastGoalScorer = scorerName;
    world.lastGoalSpeedKmh = speedKmh;
    world.phase = 'goal';
    world.goalTimer = 2.8;

    const goalPos = v3(0, 2.5, scoredBy === 'blue' ? ARENA.HALF_L : -ARENA.HALF_L);
    for (const car of [world.cars.blue, world.cars.orange]) {
      const dx = car.pos.x - goalPos.x;
      const dy = car.pos.y - goalPos.y + 1.5;
      const dz = car.pos.z - goalPos.z;
      const dist = Math.max(4, Math.hypot(dx, dy, dz));
      const blast = Math.min(44, 540 / dist);
      car.vel.x += (dx / dist) * blast;
      car.vel.y += Math.max(8, (dy / dist) * blast * 0.7);
      car.vel.z += (dz / dist) * blast;
      car.onGround = false;
    }

    world.events.push({
      type: 'goal',
      team: scoredBy,
      scorerName,
      speedKmh,
      x: goalPos.x,
      y: goalPos.y,
      z: goalPos.z,
    });
    return;
  }

  if (world.phase === 'playing') {
    world.timeRemaining = Math.max(0, world.timeRemaining - dt);
    if (world.timeRemaining <= 0) {
      if (world.score.blue === world.score.orange) {
        resetKickoffPositions(world);
        world.phase = 'countdown';
        world.countdownTimer = 2.6;
        world.lastCountdownWhole = 4;
        world.overtimeElapsed = 0.001;
        world.events.push({ type: 'overtime_start' });
      } else {
        world.phase = 'ended';
        world.winner = world.score.blue > world.score.orange ? 'blue' : 'orange';
        world.events.push({ type: 'match_end', team: world.winner });
      }
    }
  } else if (world.phase === 'overtime') {
    world.overtimeElapsed += dt;
  }
}

export function serializeCar(c: CarState): CarSnapshot {
  return {
    team: c.team,
    name: c.name,
    isBot: c.isBot,
    x: Number(c.pos.x.toFixed(3)),
    y: Number(c.pos.y.toFixed(3)),
    z: Number(c.pos.z.toFixed(3)),
    vx: Number(c.vel.x.toFixed(2)),
    vy: Number(c.vel.y.toFixed(2)),
    vz: Number(c.vel.z.toFixed(2)),
    qx: Number(c.quat.x.toFixed(4)),
    qy: Number(c.quat.y.toFixed(4)),
    qz: Number(c.quat.z.toFixed(4)),
    qw: Number(c.quat.w.toFixed(4)),
    boost: Math.round(c.boost),
    isBoosting: c.isBoosting,
    isDrifting: c.isDrifting,
    onGround: c.onGround,
    steerAngle: Number(c.steerAngle.toFixed(3)),
    wheelSpin: Number(c.wheelSpin.toFixed(2)),
    supersonic: c.supersonic,
  };
}

export function serializeBall(b: BallState): BallSnapshot {
  return {
    x: Number(b.pos.x.toFixed(3)),
    y: Number(b.pos.y.toFixed(3)),
    z: Number(b.pos.z.toFixed(3)),
    vx: Number(b.vel.x.toFixed(2)),
    vy: Number(b.vel.y.toFixed(2)),
    vz: Number(b.vel.z.toFixed(2)),
    qx: Number(b.quat.x.toFixed(4)),
    qy: Number(b.quat.y.toFixed(4)),
    qz: Number(b.quat.z.toFixed(4)),
    qw: Number(b.quat.w.toFixed(4)),
    lastTouchTeam: b.lastTouchTeam,
  };
}
