import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ARENA,
  BOOST_PADS,
  type PlayerInput,
  type RoomSnapshot,
  type TeamSide,
} from '../shared/gameConstants.js';
import {
  createBallRig,
  createBoostPads,
  createCarRig,
  createStadiumGroup,
} from './proceduralAssets.js';
import type { SoundEngine } from './soundEngine.js';

interface ArenaCanvasProps {
  snapshotRef: React.MutableRefObject<RoomSnapshot | null>;
  playerTeamRef: React.MutableRefObject<TeamSide>;
  ballCam: boolean;
  onToggleBallCam: () => void;
  onToggleMute: () => void;
  onSendInput: (input: PlayerInput) => void;
  soundEngine: SoundEngine;
  isInMatch: boolean;
}

interface ParticleSlot {
  active: boolean;
  life: number;
  maxLife: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  scale: number;
  color: THREE.Color;
}

// Pre-allocated math helpers (zero GC inside animation loop)
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vFwd = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _camTargetPos = new THREE.Vector3();
const _camTargetLook = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _colorTmp = new THREE.Color();

export function ArenaCanvas({
  snapshotRef,
  playerTeamRef,
  ballCam,
  onToggleBallCam,
  onToggleMute,
  onSendInput,
  soundEngine,
  isInMatch,
}: ArenaCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const ballCamRef = useRef(ballCam);
  ballCamRef.current = ballCam;

  const isInMatchRef = useRef(isInMatch);
  isInMatchRef.current = isInMatch;

  const callbacksRef = useRef({
    onToggleBallCam,
    onToggleMute,
    onSendInput,
  });
  callbacksRef.current = { onToggleBallCam, onToggleMute, onSendInput };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    // 1. Software WebGL detection
    const isSoftwareGl = (() => {
      const probeCanvas = document.createElement('canvas');
      const gl = probeCanvas.getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    // 2. Renderer & Scene Setup
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const handleContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070b14);
    scene.fog = new THREE.FogExp2(0x070b14, 0.0036);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      62,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.3,
      440
    );
    camera.position.set(0, 22, -62);
    camera.lookAt(0, 2, 0);

    // 3. 3-Point Stadium Lighting Rig (<= 3 shadow casters)
    const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.72);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 2.2);
    keyLight.position.set(36, 64, 28);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.camera.near = 5;
    keyLight.shadow.camera.far = 180;
    keyLight.shadow.camera.left = -76;
    keyLight.shadow.camera.right = 76;
    keyLight.shadow.camera.top = 80;
    keyLight.shadow.camera.bottom = -80;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.85);
    rimLight.position.set(-34, 24, -36);
    scene.add(rimLight);

    // 4. Build Stadium, Cars, Ball, Boost Pads
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const stadium = createStadiumGroup(maxAniso, isSoftwareGl);
    scene.add(stadium);

    const blueCar = createCarRig('blue', isSoftwareGl);
    const orangeCar = createCarRig('orange', isSoftwareGl);
    scene.add(blueCar.root, blueCar.shadowDisc);
    scene.add(orangeCar.root, orangeCar.shadowDisc);

    const ballRig = createBallRig(maxAniso, isSoftwareGl);
    scene.add(ballRig.root, ballRig.shadowDisc);

    const boostPads = createBoostPads();
    scene.add(boostPads.group);

    // 5. Pre-allocated Particle Pool (Boost flames, Drift sparks, Hit bursts, Goal Explosion)
    const PARTICLE_COUNT = 220;
    const particleGeo = new THREE.BoxGeometry(0.32, 0.32, 0.32);
    const particleMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const particleMesh = new THREE.InstancedMesh(particleGeo, particleMat, PARTICLE_COUNT);
    particleMesh.frustumCulled = false;
    const particles: ParticleSlot[] = [];
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      particles.push({
        active: false,
        life: 0,
        maxLife: 1,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        scale: 0,
        color: new THREE.Color(0xffffff),
      });
      _dummy.position.set(0, -50, 0);
      _dummy.scale.setScalar(0.001);
      _dummy.updateMatrix();
      particleMesh.setMatrixAt(i, _dummy.matrix);
      particleMesh.setColorAt(i, _colorTmp.setHex(0xffffff));
    }
    particleMesh.instanceMatrix.needsUpdate = true;
    if (particleMesh.instanceColor) particleMesh.instanceColor.needsUpdate = true;
    scene.add(particleMesh);

    let particleCursor = 0;
    const spawnParticle = (
      x: number,
      y: number,
      z: number,
      vx: number,
      vy: number,
      vz: number,
      scale: number,
      maxLife: number,
      hexColor: number
    ) => {
      const slot = particles[particleCursor];
      particleCursor = (particleCursor + 1) % PARTICLE_COUNT;
      slot.active = true;
      slot.life = maxLife;
      slot.maxLife = maxLife;
      slot.x = x;
      slot.y = y;
      slot.z = z;
      slot.vx = vx;
      slot.vy = vy;
      slot.vz = vz;
      slot.scale = scale;
      slot.color.setHex(hexColor);
    };

    const spawnBurst = (x: number, y: number, z: number, count: number, speed: number, hexColor: number, scale = 1.1) => {
      for (let i = 0; i < count; i++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const spd = speed * (0.4 + Math.random() * 0.8);
        spawnParticle(
          x,
          y,
          z,
          Math.sin(phi) * Math.cos(theta) * spd,
          Math.abs(Math.cos(phi)) * spd + 3,
          Math.sin(phi) * Math.sin(theta) * spd,
          scale * (0.7 + Math.random() * 0.7),
          0.45 + Math.random() * 0.65,
          hexColor
        );
      }
    };

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // 6. Keyboard & Mouse Controls
    const keys = new Set<string>();
    let leftMouseDown = false;
    let jumpSeq = 0;
    let spaceHeld = false;
    let lastSentTime = 0;
    let lastInputSig = '';

    const emitCurrentInput = (force = false) => {
      if (!isInMatchRef.current) return;
      const forward = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
        (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
      const steer = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) -
        (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      const boost = keys.has('ShiftLeft') || keys.has('ShiftRight') || leftMouseDown;
      const drift = keys.has('ControlLeft') || keys.has('ControlRight') || keys.has('KeyE');

      const sig = `${forward}|${steer}|${boost}|${drift}|${jumpSeq}`;
      const now = performance.now();
      if (force || sig !== lastInputSig || now - lastSentTime > 45) {
        lastInputSig = sig;
        lastSentTime = now;
        callbacksRef.current.onSendInput({
          throttle: forward,
          steer,
          boost,
          drift,
          jumpSeq,
        });
      }
    };

    const isTypingTarget = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e)) return;

      if (e.code === 'KeyM') {
        callbacksRef.current.onToggleMute();
        return;
      }

      if (!isInMatchRef.current) return;

      if (e.code === 'Tab' || e.code === 'KeyF') {
        e.preventDefault();
        if (!e.repeat) {
          callbacksRef.current.onToggleBallCam();
        }
        return;
      }

      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }

      soundEngine.unlock();

      if (e.code === 'Space' && !spaceHeld) {
        spaceHeld = true;
        jumpSeq += 1;
      }

      keys.add(e.code);
      emitCurrentInput(true);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceHeld = false;
      }
      keys.delete(e.code);
      emitCurrentInput(true);
    };

    const onMouseDown = (e: MouseEvent) => {
      if (!isInMatchRef.current) return;
      soundEngine.unlock();
      if (e.button === 0) {
        leftMouseDown = true;
        emitCurrentInput(true);
      } else if (e.button === 2) {
        e.preventDefault();
        jumpSeq += 1;
        emitCurrentInput(true);
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 0) {
        leftMouseDown = false;
        emitCurrentInput(true);
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      if (isInMatchRef.current) {
        e.preventDefault();
      }
    };

    const onBlur = () => {
      keys.clear();
      leftMouseDown = false;
      spaceHeld = false;
      emitCurrentInput(true);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    renderer.domElement.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    renderer.domElement.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('blur', onBlur);

    // 7. Resize Handling
    const onResize = () => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    // 8. Visual Interpolation State & Render Loop
    let lastTime = performance.now();
    let frameId = 0;
    let destroyed = false;
    let camShake = 0;
    let lastProcessedEventKey = '';
    let lastRoomCode = '';
    const camLookCurrent = new THREE.Vector3(0, 2, 0);

    const interpState = {
      bluePos: new THREE.Vector3(0, ARENA.CAR_REST_Y, -38),
      blueQuat: new THREE.Quaternion(),
      orangePos: new THREE.Vector3(0, ARENA.CAR_REST_Y, 38),
      orangeQuat: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI),
      ballPos: new THREE.Vector3(0, ARENA.BALL_RADIUS, 0),
      ballQuat: new THREE.Quaternion(),
    };

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (destroyed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (destroyed) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const elapsedSec = now * 0.001;

      const snap = snapshotRef.current;

      if (snap && isInMatchRef.current) {
        emitCurrentInput(false);

        // Process server events once per snapshot timestamp
        const eventKey = `${snap.serverTime}-${snap.events.length}`;
        if (eventKey !== lastProcessedEventKey) {
          lastProcessedEventKey = eventKey;
          for (const ev of snap.events) {
            if (ev.type === 'ball_hit') {
              soundEngine.playBallHit(ev.intensity ?? 0.6);
              if (ev.x !== undefined && ev.y !== undefined && ev.z !== undefined) {
                const col = ev.team === 'blue' ? 0x38bdf8 : ev.team === 'orange' ? 0xfb923c : 0xe2e8f0;
                spawnBurst(ev.x, ev.y, ev.z, 12, 16, col, 0.9);
              }
            } else if (ev.type === 'boost_pickup') {
              if (ev.team === playerTeamRef.current) {
                soundEngine.playBoostPickup(Boolean(ev.isBig));
              }
              if (ev.x !== undefined && ev.z !== undefined) {
                spawnBurst(ev.x, 0.8, ev.z, ev.isBig ? 14 : 6, 10, 0xfbbf24, 0.85);
              }
            } else if (ev.type === 'jump' && ev.team === playerTeamRef.current) {
              soundEngine.playJump(false);
            } else if (ev.type === 'dodge' && ev.team === playerTeamRef.current) {
              soundEngine.playJump(true);
            } else if (ev.type === 'countdown_tick') {
              soundEngine.playCountdownTick(false);
            } else if (ev.type === 'match_start') {
              soundEngine.playCountdownTick(true);
            } else if (ev.type === 'match_end') {
              soundEngine.playWhistle();
            } else if (ev.type === 'overtime_start') {
              soundEngine.playWhistle();
            } else if (ev.type === 'goal') {
              soundEngine.playGoalHorn();
              camShake = 0.95;
              const col = ev.team === 'blue' ? 0x38bdf8 : 0xf97316;
              if (ev.x !== undefined && ev.y !== undefined && ev.z !== undefined) {
                spawnBurst(ev.x, ev.y, ev.z, 55, 38, col, 1.9);
                spawnBurst(ev.x, ev.y + 1, ev.z, 30, 26, 0xfef08a, 1.4);
              }
            }
          }
        }

        // Exponential smoothing toward server snapshot + micro velocity lead
        const ageSec = Math.min(0.06, Math.max(0, (Date.now() - snap.serverTime) * 0.001));
        const posBlend = 1 - Math.exp(-26 * dt);
        const rotBlend = 1 - Math.exp(-24 * dt);

        const updateCarVisual = (
          cSnap: typeof snap.cars.blue,
          rig: typeof blueCar,
          interpPos: THREE.Vector3,
          interpQuat: THREE.Quaternion
        ) => {
          _vA.set(
            cSnap.x + cSnap.vx * ageSec * 0.55,
            cSnap.y + cSnap.vy * ageSec * 0.35,
            cSnap.z + cSnap.vz * ageSec * 0.55
          );
          interpPos.lerp(_vA, posBlend);
          _qA.set(cSnap.qx, cSnap.qy, cSnap.qz, cSnap.qw);
          interpQuat.slerp(_qA, rotBlend);

          rig.root.position.copy(interpPos);
          rig.root.quaternion.copy(interpQuat);

          // Ground shadow tracks X/Z and fades with altitude
          rig.shadowDisc.position.set(interpPos.x, 0.03, interpPos.z);
          const heightFactor = Math.max(0.2, 1 - (interpPos.y - ARENA.CAR_REST_Y) / 10);
          rig.shadowDisc.scale.setScalar(0.85 + (1 - heightFactor) * 0.5);
          (rig.shadowDisc.material as THREE.MeshBasicMaterial).opacity = 0.65 * heightFactor;

          // Front steering + wheel spin
          for (const pivot of rig.frontSteerPivots) {
            pivot.rotation.y = -cSnap.steerAngle;
          }
          for (const w of rig.wheels) {
            w.rotation.x = cSnap.wheelSpin;
          }

          // Rocket flames & exhaust particles
          const flamePulse = 0.85 + Math.sin(elapsedSec * 42) * 0.25;
          for (const flame of rig.flames) {
            flame.visible = cSnap.isBoosting;
            if (cSnap.isBoosting) {
              flame.scale.set(1, 1, flamePulse);
            }
          }
          if (rig.boostLight) {
            rig.boostLight.intensity = cSnap.isBoosting ? 2.6 * flamePulse : 0;
          }

          if (cSnap.isBoosting && Math.random() < 0.65) {
            _vFwd.set(0, 0, -2.2).applyQuaternion(interpQuat).add(interpPos);
            spawnParticle(
              _vFwd.x + (Math.random() - 0.5) * 0.4,
              _vFwd.y,
              _vFwd.z + (Math.random() - 0.5) * 0.4,
              (Math.random() - 0.5) * 3,
              1 + Math.random() * 2,
              (Math.random() - 0.5) * 3,
              0.75,
              0.28,
              cSnap.team === 'blue' ? 0x38bdf8 : 0xfbbf24
            );
          }

          if (cSnap.isDrifting && Math.random() < 0.55) {
            _vFwd.set(0, -0.25, -1.2).applyQuaternion(interpQuat).add(interpPos);
            spawnParticle(
              _vFwd.x + (Math.random() - 0.5) * 1.4,
              0.2,
              _vFwd.z + (Math.random() - 0.5) * 1.4,
              (Math.random() - 0.5) * 6,
              2 + Math.random() * 3,
              (Math.random() - 0.5) * 6,
              0.45,
              0.25,
              0xfef08a
            );
          }
        };

        if (snap.roomCode !== lastRoomCode) {
          lastRoomCode = snap.roomCode;
          interpState.bluePos.set(snap.cars.blue.x, snap.cars.blue.y, snap.cars.blue.z);
          interpState.blueQuat.set(snap.cars.blue.qx, snap.cars.blue.qy, snap.cars.blue.qz, snap.cars.blue.qw);
          interpState.orangePos.set(snap.cars.orange.x, snap.cars.orange.y, snap.cars.orange.z);
          interpState.orangeQuat.set(snap.cars.orange.qx, snap.cars.orange.qy, snap.cars.orange.qz, snap.cars.orange.qw);
          interpState.ballPos.set(snap.ball.x, snap.ball.y, snap.ball.z);
          interpState.ballQuat.set(snap.ball.qx, snap.ball.qy, snap.ball.qz, snap.ball.qw);
        }

        blueCar.root.visible = true;
        blueCar.shadowDisc.visible = true;
        orangeCar.root.visible = true;
        orangeCar.shadowDisc.visible = true;

        updateCarVisual(snap.cars.blue, blueCar, interpState.bluePos, interpState.blueQuat);
        updateCarVisual(snap.cars.orange, orangeCar, interpState.orangePos, interpState.orangeQuat);

        // Ball interpolation
        _vB.set(
          snap.ball.x + snap.ball.vx * ageSec * 0.65,
          Math.max(ARENA.BALL_RADIUS, snap.ball.y + snap.ball.vy * ageSec * 0.45),
          snap.ball.z + snap.ball.vz * ageSec * 0.65
        );
        interpState.ballPos.lerp(_vB, posBlend);
        _qB.set(snap.ball.qx, snap.ball.qy, snap.ball.qz, snap.ball.qw);
        interpState.ballQuat.slerp(_qB, rotBlend);

        ballRig.root.position.copy(interpState.ballPos);
        ballRig.sphere.quaternion.copy(interpState.ballQuat);

        const ballHeightScale = Math.max(0.35, 1 - (interpState.ballPos.y - ARENA.BALL_RADIUS) / 20);
        ballRig.shadowDisc.position.set(interpState.ballPos.x, 0.04, interpState.ballPos.z);
        ballRig.shadowDisc.scale.setScalar(ballHeightScale);
        (ballRig.shadowDisc.material as THREE.MeshBasicMaterial).opacity = 0.72 * ballHeightScale;

        // Tint ball equator glow ring by last touching team
        const ringColor =
          snap.ball.lastTouchTeam === 'blue'
            ? 0x38bdf8
            : snap.ball.lastTouchTeam === 'orange'
              ? 0xf97316
              : 0x94a3b8;
        ballRig.ringMat.color.setHex(ringColor);
        ballRig.ringMat.emissive.setHex(ringColor);

        // Update Boost Pads visual cooldowns & spin
        for (let i = 0; i < boostPads.rigs.length; i++) {
          const rig = boostPads.rigs[i];
          const cd = snap.boostPadCooldowns[i] ?? 0;
          const active = cd <= 0.01;
          if (rig.orbMesh) {
            rig.orbMesh.visible = active;
            if (active) {
              rig.orbMesh.rotation.y = elapsedSec * 2.4 + i;
              rig.orbMesh.position.y = 1.08 + Math.sin(elapsedSec * 3.5 + i) * 0.14;
            }
          }
          if (active) {
            rig.glowMat.color.setHex(0xf59e0b);
            rig.glowMat.emissive.setHex(0xf59e0b);
            rig.glowMat.emissiveIntensity = 1.8;
          } else {
            const pct = 1 - cd / BOOST_PADS[i].respawnTime;
            rig.glowMat.color.setHex(0x334155);
            rig.glowMat.emissive.setHex(0x475569);
            rig.glowMat.emissiveIntensity = 0.15 + pct * 0.4;
          }
        }

        // Camera Tracking (Chase Cam vs Ball Cam)
        const myTeam = playerTeamRef.current;
        const mySnap = snap.cars[myTeam];
        const myPos = myTeam === 'blue' ? interpState.bluePos : interpState.orangePos;
        const myQuat = myTeam === 'blue' ? interpState.blueQuat : interpState.orangeQuat;

        const carSpeed = Math.hypot(mySnap.vx, mySnap.vz);
        soundEngine.updateContinuous(
          carSpeed,
          mySnap.isBoosting,
          snap.phase === 'playing' || snap.phase === 'overtime'
        );

        // Dynamic FOV kick when boosting / supersonic
        const targetFov = mySnap.isBoosting || mySnap.supersonic ? 74 : 62;
        const nextFov = THREE.MathUtils.damp(camera.fov, targetFov, 7, dt);
        if (Math.abs(nextFov - camera.fov) > 0.05) {
          camera.fov = nextFov;
          camera.updateProjectionMatrix();
        }

        if (ballCamRef.current) {
          // Ball Cam: keep both car and ball framed cleanly
          _vC.copy(interpState.ballPos).sub(myPos);
          _vC.y = 0;
          if (_vC.lengthSq() < 0.5) {
            _vFwd.set(0, 0, 1).applyQuaternion(myQuat);
            _vFwd.y = 0;
            if (_vFwd.lengthSq() < 0.05) _vFwd.set(0, 0, 1);
            _vC.copy(_vFwd);
          }
          _vC.normalize();

          _camTargetPos.copy(myPos).addScaledVector(_vC, -12.4);
          _camTargetPos.y = THREE.MathUtils.clamp(myPos.y + 4.3, 2.6, ARENA.WALL_H - 1.8);

          _camTargetPos.x = THREE.MathUtils.clamp(_camTargetPos.x, -ARENA.HALF_W + 2.4, ARENA.HALF_W - 2.4);
          _camTargetPos.z = THREE.MathUtils.clamp(_camTargetPos.z, -ARENA.HALF_L - 2, ARENA.HALF_L + 2);

          _camTargetLook.copy(interpState.ballPos).lerp(myPos, 0.25);
          _camTargetLook.y = Math.max(1.2, _camTargetLook.y);
        } else {
          // Car Chase Cam: follows 3D car heading + gently biases offset away from walls when climbing
          _vFwd.set(0, 0, 1).applyQuaternion(myQuat);
          _vUp.set(0, 1, 0).applyQuaternion(myQuat);
          if (_vFwd.lengthSq() < 0.01) _vFwd.set(0, 0, 1);
          _vFwd.normalize();

          _camTargetPos
            .copy(myPos)
            .addScaledVector(_vFwd, -10.8)
            .addScaledVector(_vUp, 2.4);
          _camTargetPos.y = THREE.MathUtils.clamp(_camTargetPos.y + 1.8, 2.5, ARENA.WALL_H - 1.8);
          _camTargetPos.x = THREE.MathUtils.clamp(_camTargetPos.x, -ARENA.HALF_W + 2.4, ARENA.HALF_W - 2.4);
          _camTargetPos.z = THREE.MathUtils.clamp(_camTargetPos.z, -ARENA.HALF_L - 2, ARENA.HALF_L + 2);

          _camTargetLook.copy(myPos).addScaledVector(_vFwd, 8).addScaledVector(_vUp, 1.2);
        }

        const camLerp = 1 - Math.exp(-12 * dt);
        camera.position.lerp(_camTargetPos, camLerp);
        camLookCurrent.lerp(_camTargetLook, 1 - Math.exp(-15 * dt));

        if (camShake > 0.01) {
          camShake = Math.max(0, camShake - dt * 1.4);
          camera.position.x += (Math.random() - 0.5) * camShake * 1.1;
          camera.position.y += (Math.random() - 0.5) * camShake * 0.9;
        }
        camera.lookAt(camLookCurrent);
      } else {
        // Lobby preview mode: cinematic slow orbit around live stadium & idling cars
        lastRoomCode = '';
        blueCar.root.visible = true;
        blueCar.shadowDisc.visible = true;
        orangeCar.root.visible = true;
        orangeCar.shadowDisc.visible = true;
        soundEngine.updateContinuous(0, false, false);
        blueCar.root.position.set(0, ARENA.CAR_REST_Y, -20);
        blueCar.root.rotation.set(0, 0.28, 0);
        blueCar.shadowDisc.position.set(0, 0.03, -20);
        orangeCar.root.position.set(0, ARENA.CAR_REST_Y, 20);
        orangeCar.root.rotation.set(0, Math.PI + 0.28, 0);
        orangeCar.shadowDisc.position.set(0, 0.03, 20);

        ballRig.root.position.set(0, ARENA.BALL_RADIUS + Math.abs(Math.sin(elapsedSec * 1.6)) * 0.6, 0);
        ballRig.sphere.rotation.y = elapsedSec * 0.45;
        ballRig.shadowDisc.position.set(0, 0.04, 0);

        for (let i = 0; i < boostPads.rigs.length; i++) {
          const rig = boostPads.rigs[i];
          if (rig.orbMesh) {
            rig.orbMesh.visible = true;
            rig.orbMesh.rotation.y = elapsedSec * 2.0 + i;
          }
        }

        const orbitAngle = elapsedSec * 0.18;
        camera.position.set(Math.cos(orbitAngle) * 44, 19.5, Math.sin(orbitAngle) * 58);
        camera.lookAt(0, 2.5, 0);
      }

      // Advance Particle Pool
      let anyParticleDirty = false;
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const p = particles[i];
        if (!p.active) continue;
        anyParticleDirty = true;
        p.life -= dt;
        if (p.life <= 0) {
          p.active = false;
          _dummy.position.set(0, -50, 0);
          _dummy.scale.setScalar(0.001);
          _dummy.updateMatrix();
          particleMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        p.vy -= 12 * dt;
        p.x += p.vx * dt;
        p.y = Math.max(0.15, p.y + p.vy * dt);
        p.z += p.vz * dt;
        const lifeRatio = p.life / p.maxLife;
        _dummy.position.set(p.x, p.y, p.z);
        _dummy.rotation.set(p.life * 5, p.life * 3, 0);
        _dummy.scale.setScalar(p.scale * lifeRatio);
        _dummy.updateMatrix();
        particleMesh.setMatrixAt(i, _dummy.matrix);
        particleMesh.setColorAt(i, p.color);
      }
      if (anyParticleDirty) {
        particleMesh.instanceMatrix.needsUpdate = true;
        if (particleMesh.instanceColor) particleMesh.instanceColor.needsUpdate = true;
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    if (isSoftwareGl) {
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      destroyed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);

      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', onBlur);
      renderer.domElement.removeEventListener('mousedown', onMouseDown);
      renderer.domElement.removeEventListener('contextmenu', onContextMenu);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [snapshotRef, playerTeamRef, soundEngine]);

  return (
    <div className="relative w-full h-full bg-[#070b14]">
      <div ref={mountRef} className="w-full h-full" />
      {contextLost && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#070b14]/90 text-slate-100">
          <div className="rounded-xl border border-white/15 bg-[#121722] px-6 py-4 text-center">
            <p className="font-display text-lg font-bold">Graphics Context Restoring</p>
            <p className="mt-1 text-sm text-slate-400">Reinitializing the 3D arena viewport.</p>
          </div>
        </div>
      )}
    </div>
  );
}
