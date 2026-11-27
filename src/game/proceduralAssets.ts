import * as THREE from 'three';
import { ARENA, BOOST_PADS, type TeamSide } from '../shared/gameConstants.js';

export interface CarRig {
  root: THREE.Group;
  bodyTilt: THREE.Group;
  wheels: THREE.Group[]; // [FL, FR, RL, RR]
  frontSteerPivots: THREE.Group[]; // [FL, FR]
  flames: THREE.Mesh[];
  boostLight: THREE.PointLight | null;
  shadowDisc: THREE.Mesh;
}

export interface BallRig {
  root: THREE.Group;
  sphere: THREE.Mesh;
  ring: THREE.Mesh;
  ringMat: THREE.MeshStandardMaterial;
  shadowDisc: THREE.Mesh;
}

export interface BoostPadRig {
  id: number;
  isBig: boolean;
  group: THREE.Group;
  orbMesh: THREE.Mesh | null;
  glowRing: THREE.Mesh;
  glowMat: THREE.MeshStandardMaterial;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.35)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTurfTexture(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;

  const stripeCount = 20;
  const stripeH = canvas.height / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#164e36' : '#1b5a3f';
    ctx.fillRect(0, i * stripeH, canvas.width, stripeH);
  }

  ctx.fillStyle = 'rgba(255, 255, 255, 0.02)';
  for (let i = 0; i < 3600; i++) {
    const x = Math.random() * canvas.width;
    const y = Math.random() * canvas.height;
    ctx.fillRect(x, y, 2, 2);
  }

  const blueWash = ctx.createLinearGradient(0, 0, 0, canvas.height * 0.32);
  blueWash.addColorStop(0, 'rgba(37, 99, 235, 0.22)');
  blueWash.addColorStop(1, 'rgba(37, 99, 235, 0)');
  ctx.fillStyle = blueWash;
  ctx.fillRect(0, 0, canvas.width, canvas.height * 0.32);

  const orangeWash = ctx.createLinearGradient(0, canvas.height, 0, canvas.height * 0.68);
  orangeWash.addColorStop(0, 'rgba(234, 88, 12, 0.22)');
  orangeWash.addColorStop(1, 'rgba(234, 88, 12, 0)');
  ctx.fillStyle = orangeWash;
  ctx.fillRect(0, canvas.height * 0.68, canvas.width, canvas.height * 0.32);

  ctx.strokeStyle = 'rgba(241, 245, 249, 0.72)';
  ctx.lineWidth = 5;

  ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);

  ctx.beginPath();
  ctx.moveTo(24, canvas.height / 2);
  ctx.lineTo(canvas.width - 24, canvas.height / 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(canvas.width / 2, canvas.height / 2, 110, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = 'rgba(241, 245, 249, 0.85)';
  ctx.beginPath();
  ctx.arc(canvas.width / 2, canvas.height / 2, 10, 0, Math.PI * 2);
  ctx.fill();

  const boxW = 320;
  const boxH = 135;
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.85)';
  ctx.strokeRect((canvas.width - boxW) / 2, 24, boxW, boxH);

  ctx.strokeStyle = 'rgba(251, 146, 60, 0.85)';
  ctx.strokeRect((canvas.width - boxW) / 2, canvas.height - 24 - boxH, boxW, boxH);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createHexWallTexture(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
  ctx.lineWidth = 2;

  const r = 24;
  const dx = r * 1.5;
  const dy = r * Math.sqrt(3);
  for (let row = -1; row < 10; row++) {
    for (let col = -1; col < 10; col++) {
      const cx = col * dx;
      const cy = row * dy + (col % 2 === 0 ? 0 : dy / 2);
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i;
        const px = cx + r * Math.cos(a);
        const py = cy + r * Math.sin(a);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 4);
  tex.anisotropy = maxAniso;
  return tex;
}

function createBallTexture(maxAniso: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(0, 0, 512, 512);

  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 8;
  for (let y = 0; y <= 512; y += 128) {
    for (let x = 0; x <= 512; x += 128) {
      ctx.fillStyle = ((x / 128 + y / 128) % 2 === 0) ? '#0f172a' : '#f1f5f9';
      ctx.beginPath();
      ctx.arc(x + 64, y + 64, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 3;
  for (let i = 0; i < 512; i += 128) {
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

// Create a watertight curved quarter-pipe ramp geometry along local X [-width/2, +width/2]
// Curves from floor (z = R, y = 0) up to vertical wall (z = 0, y = R) facing inward (+Z, +Y)
function createMiteredQuarterPipeGeometry(
  width: number,
  radius: number,
  miterLeft: boolean,
  miterRight: boolean,
  segments = 8
): THREE.BufferGeometry {
  const tan225 = Math.tan(Math.PI / 8); // 0.41421356 for 45-degree octagon corners
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const angle = t * (Math.PI / 2);
    const y = radius * (1 - Math.cos(angle));
    const z = radius * (1 - Math.sin(angle));

    const leftInset = miterLeft ? z * tan225 : 0;
    const rightInset = miterRight ? z * tan225 : 0;

    const xL = -width * 0.5 + leftInset;
    const xR = width * 0.5 - rightInset;

    positions.push(xL, y, z);
    positions.push(xR, y, z);

    uvs.push(0, t);
    uvs.push(1, t);
  }

  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    indices.push(a, c, b);
    indices.push(b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function createCarRig(team: TeamSide, isSoftwareGl: boolean): CarRig {
  const root = new THREE.Group();
  const bodyTilt = new THREE.Group();
  root.add(bodyTilt);

  const primaryHex = team === 'blue' ? 0x2563eb : 0xea580c;
  const accentHex = team === 'blue' ? 0x38bdf8 : 0xfbbf24;

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: primaryHex,
    metalness: 0.72,
    roughness: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.1,
  });

  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x161b22,
    metalness: 0.15,
    roughness: 0.74,
  });

  const metalTrimMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    metalness: 0.9,
    roughness: 0.22,
  });

  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: 0x090d16,
    metalness: 0.25,
    roughness: 0.08,
    clearcoat: 1.0,
  });

  const ledMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    emissive: accentHex,
    emissiveIntensity: 2.2,
    roughness: 0.2,
  });

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x111418,
    metalness: 0.05,
    roughness: 0.88,
  });

  const hullShape = new THREE.Shape();
  hullShape.moveTo(-1.85, 0.22);
  hullShape.lineTo(1.88, 0.20);
  hullShape.lineTo(1.94, 0.42);
  hullShape.lineTo(1.25, 0.68);
  hullShape.lineTo(0.45, 1.06);
  hullShape.lineTo(-0.78, 1.04);
  hullShape.lineTo(-1.72, 0.76);
  hullShape.lineTo(-1.90, 0.36);
  hullShape.closePath();

  const hullGeo = new THREE.ExtrudeGeometry(hullShape, {
    depth: 1.92,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.08,
    bevelSegments: 2,
  });
  hullGeo.translate(0, 0, -0.96);
  hullGeo.rotateY(-Math.PI / 2);

  const hullMesh = new THREE.Mesh(hullGeo, paintMat);
  hullMesh.castShadow = !isSoftwareGl;
  hullMesh.receiveShadow = !isSoftwareGl;
  bodyTilt.add(hullMesh);

  const splitterGeo = new THREE.BoxGeometry(2.26, 0.14, 3.86);
  const splitterMesh = new THREE.Mesh(splitterGeo, carbonMat);
  splitterMesh.position.set(0, 0.22, 0.02);
  splitterMesh.castShadow = !isSoftwareGl;
  bodyTilt.add(splitterMesh);

  const stripeGeo = new THREE.BoxGeometry(0.42, 0.06, 2.7);
  const stripeMesh = new THREE.Mesh(stripeGeo, ledMat);
  stripeMesh.position.set(0, 0.72, 0.35);
  stripeMesh.rotation.x = 0.22;
  bodyTilt.add(stripeMesh);

  const canopyGeo = new THREE.BoxGeometry(1.52, 0.36, 1.65);
  const canopyMesh = new THREE.Mesh(canopyGeo, canopyMat);
  canopyMesh.position.set(0, 0.92, -0.15);
  bodyTilt.add(canopyMesh);

  const wingGeo = new THREE.BoxGeometry(2.28, 0.08, 0.52);
  const wingMesh = new THREE.Mesh(wingGeo, carbonMat);
  wingMesh.position.set(0, 1.24, -1.66);
  wingMesh.rotation.x = 0.14;
  wingMesh.castShadow = !isSoftwareGl;
  bodyTilt.add(wingMesh);

  for (const sx of [-0.62, 0.62]) {
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.44, 0.22), metalTrimMat);
    strut.position.set(sx, 1.0, -1.62);
    bodyTilt.add(strut);
  }
  for (const ex of [-1.14, 1.14]) {
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.24, 0.56), paintMat);
    plate.position.set(ex, 1.24, -1.66);
    bodyTilt.add(plate);
  }

  const headlight = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.09, 0.1), ledMat);
  headlight.position.set(0, 0.46, 1.94);
  bodyTilt.add(headlight);

  const taillight = new THREE.Mesh(
    new THREE.BoxGeometry(1.62, 0.1, 0.08),
    new THREE.MeshStandardMaterial({
      color: 0xff3b30,
      emissive: 0xff3b30,
      emissiveIntensity: 1.8,
    })
  );
  taillight.position.set(0, 0.66, -1.86);
  bodyTilt.add(taillight);

  const flames: THREE.Mesh[] = [];
  const nozzleGeo = new THREE.CylinderGeometry(0.16, 0.2, 0.35, 14);
  nozzleGeo.rotateX(Math.PI / 2);

  const flameGeo = new THREE.ConeGeometry(0.18, 1.25, 12);
  flameGeo.rotateX(-Math.PI / 2);
  flameGeo.translate(0, 0, -0.62);

  const flameMat = new THREE.MeshBasicMaterial({
    color: team === 'blue' ? 0x38bdf8 : 0xfbbf24,
    transparent: true,
    opacity: 0.9,
  });

  for (const nx of [-0.42, 0.42]) {
    const nozzle = new THREE.Mesh(nozzleGeo, metalTrimMat);
    nozzle.position.set(nx, 0.44, -1.9);
    bodyTilt.add(nozzle);

    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(nx, 0.44, -2.02);
    flame.visible = false;
    bodyTilt.add(flame);
    flames.push(flame);
  }

  const boostLight = isSoftwareGl
    ? null
    : new THREE.PointLight(accentHex, 0, 8, 2);
  if (boostLight) {
    boostLight.position.set(0, 0.5, -2.3);
    bodyTilt.add(boostLight);
  }

  const wheels: THREE.Group[] = [];
  const frontSteerPivots: THREE.Group[] = [];
  const wheelCoords: [number, number, number, boolean][] = [
    [-1.08, 0.38, 1.24, true],
    [1.08, 0.38, 1.24, true],
    [-1.08, 0.38, -1.24, false],
    [1.08, 0.38, -1.24, false],
  ];

  const tireGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.34, 18);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.36, 12);
  rimGeo.rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.38, 10);
  hubGeo.rotateZ(Math.PI / 2);

  for (const [wx, wy, wz, isFront] of wheelCoords) {
    const steerPivot = new THREE.Group();
    steerPivot.position.set(wx, wy, wz);
    bodyTilt.add(steerPivot);

    const wheelSpinGroup = new THREE.Group();
    steerPivot.add(wheelSpinGroup);

    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.castShadow = !isSoftwareGl;
    wheelSpinGroup.add(tire);

    const rim = new THREE.Mesh(rimGeo, metalTrimMat);
    wheelSpinGroup.add(rim);

    const hub = new THREE.Mesh(hubGeo, ledMat);
    wheelSpinGroup.add(hub);

    wheels.push(wheelSpinGroup);
    if (isFront) {
      frontSteerPivots.push(steerPivot);
    }
  }

  const shadowMat = new THREE.MeshBasicMaterial({
    map: createContactShadowTexture(),
    transparent: true,
    depthWrite: false,
    opacity: 0.65,
  });
  const shadowDisc = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 5.2), shadowMat);
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.set(0, 0.03, 0);

  bodyTilt.position.y = -ARENA.CAR_REST_Y;

  return {
    root,
    bodyTilt,
    wheels,
    frontSteerPivots,
    flames,
    boostLight,
    shadowDisc,
  };
}

export function createBallRig(maxAniso: number, isSoftwareGl: boolean): BallRig {
  const root = new THREE.Group();
  const ballTex = createBallTexture(maxAniso);

  const ballMat = new THREE.MeshPhysicalMaterial({
    map: ballTex,
    roughness: 0.34,
    metalness: 0.35,
    clearcoat: 0.65,
    clearcoatRoughness: 0.2,
  });

  const sphere = new THREE.Mesh(
    new THREE.SphereGeometry(ARENA.BALL_RADIUS, 32, 24),
    ballMat
  );
  sphere.castShadow = !isSoftwareGl;
  sphere.receiveShadow = !isSoftwareGl;
  root.add(sphere);

  const ringMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    emissive: 0x94a3b8,
    emissiveIntensity: 1.1,
    roughness: 0.3,
  });
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(ARENA.BALL_RADIUS * 1.005, 0.07, 10, 40),
    ringMat
  );
  sphere.add(ring);

  const shadowMat = new THREE.MeshBasicMaterial({
    map: createContactShadowTexture(),
    transparent: true,
    depthWrite: false,
    opacity: 0.72,
  });
  const shadowDisc = new THREE.Mesh(
    new THREE.PlaneGeometry(ARENA.BALL_RADIUS * 2.7, ARENA.BALL_RADIUS * 2.7),
    shadowMat
  );
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.set(0, 0.04, 0);

  return { root, sphere, ring, ringMat, shadowDisc };
}

export function createBoostPads(): { group: THREE.Group; rigs: BoostPadRig[] } {
  const group = new THREE.Group();
  const rigs: BoostPadRig[] = [];

  const baseMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    metalness: 0.75,
    roughness: 0.32,
  });

  for (const pad of BOOST_PADS) {
    const padGroup = new THREE.Group();
    padGroup.position.set(pad.x, 0.04, pad.z);

    const baseGeo = new THREE.CylinderGeometry(pad.isBig ? 1.35 : 0.95, pad.isBig ? 1.5 : 1.05, 0.12, 16);
    const base = new THREE.Mesh(baseGeo, baseMat);
    padGroup.add(base);

    const glowMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.8,
      roughness: 0.25,
    });

    const ringGeo = new THREE.RingGeometry(pad.isBig ? 0.85 : 0.52, pad.isBig ? 1.25 : 0.85, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const glowRing = new THREE.Mesh(ringGeo, glowMat);
    glowRing.position.y = 0.07;
    padGroup.add(glowRing);

    let orbMesh: THREE.Mesh | null = null;
    if (pad.isBig) {
      const orbGeo = new THREE.OctahedronGeometry(0.75, 1);
      orbMesh = new THREE.Mesh(orbGeo, glowMat);
      orbMesh.position.y = 1.15;
      padGroup.add(orbMesh);
    }

    group.add(padGroup);
    rigs.push({
      id: pad.id,
      isBig: pad.isBig,
      group: padGroup,
      orbMesh,
      glowRing,
      glowMat,
    });
  }

  return { group, rigs };
}

export function createStadiumGroup(maxAniso: number, isSoftwareGl: boolean): THREE.Group {
  const stadium = new THREE.Group();

  // 1. Playable Pitch Turf
  const turfTex = createTurfTexture(maxAniso);
  const turfGeo = new THREE.PlaneGeometry(ARENA.HALF_W * 2, ARENA.HALF_L * 2);
  turfGeo.rotateX(-Math.PI / 2);
  const turfMat = new THREE.MeshStandardMaterial({
    map: turfTex,
    roughness: 0.82,
    metalness: 0.05,
  });
  const turfMesh = new THREE.Mesh(turfGeo, turfMat);
  turfMesh.receiveShadow = !isSoftwareGl;
  stadium.add(turfMesh);

  // Outer stadium apron
  const apronGeo = new THREE.RingGeometry(82, 260, 56);
  apronGeo.rotateX(-Math.PI / 2);
  const apronMat = new THREE.MeshStandardMaterial({
    color: 0x0b111c,
    roughness: 0.9,
    metalness: 0.1,
  });
  const apronMesh = new THREE.Mesh(apronGeo, apronMat);
  apronMesh.position.y = -0.1;
  stadium.add(apronMesh);

  // 2. Arena Perimeter Walls + Driveable Curved Quarter-Pipe Ramps
  const wallTex = createHexWallTexture(maxAniso);
  const wallMat = new THREE.MeshPhysicalMaterial({
    map: wallTex,
    color: 0x334155,
    transparent: true,
    opacity: 0.44,
    roughness: 0.18,
    metalness: 0.4,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const rampMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.48,
    metalness: 0.35,
    side: THREE.DoubleSide,
  });

  const railMatNeutral = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    emissive: 0x38bdf8,
    emissiveIntensity: 0.3,
    metalness: 0.7,
    roughness: 0.25,
  });

  const R = ARENA.WALL_CURVE_R;
  const H = ARENA.WALL_H;
  const sideLen = (ARENA.HALF_L - ARENA.CORNER_CHAMFER) * 2;
  const endHalfSpan = ARENA.HALF_W - ARENA.CORNER_CHAMFER - ARENA.GOAL_HALF_W;
  const cornerLen = Math.hypot(ARENA.CORNER_CHAMFER, ARENA.CORNER_CHAMFER);

  const addWallSegment = (
    w: number,
    x: number,
    z: number,
    ry: number,
    miterLeft: boolean,
    miterRight: boolean,
    includeRamp = true
  ) => {
    const wallH = includeRamp ? H - R : H;
    const wallY = includeRamp ? R + wallH / 2 : H / 2;

    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, wallH), wallMat);
    mesh.position.set(x, wallY, z);
    mesh.rotation.y = ry;
    stadium.add(mesh);

    if (includeRamp) {
      const rampGeo = createMiteredQuarterPipeGeometry(w, R, miterLeft, miterRight, 8);
      const rampMesh = new THREE.Mesh(rampGeo, rampMat);
      rampMesh.position.set(x, 0.02, z);
      rampMesh.rotation.y = ry;
      rampMesh.receiveShadow = !isSoftwareGl;
      stadium.add(rampMesh);

      // Glowing seam rail at top of the curved transition ramp
      const seamRail = new THREE.Mesh(new THREE.BoxGeometry(w, 0.24, 0.22), railMatNeutral);
      seamRail.position.set(x, R, z);
      seamRail.rotation.y = ry;
      stadium.add(seamRail);
    }
  };

  // Left & Right sidelines (both ends meet 45-deg corners -> miter both ends)
  addWallSegment(sideLen, -ARENA.HALF_W, 0, Math.PI / 2, true, true);
  addWallSegment(sideLen, ARENA.HALF_W, 0, -Math.PI / 2, true, true);

  // 4 Angled 45-degree corners (both ends miter)
  const cx = ARENA.HALF_W - ARENA.CORNER_CHAMFER * 0.5;
  const cz = ARENA.HALF_L - ARENA.CORNER_CHAMFER * 0.5;
  addWallSegment(cornerLen, -cx, -cz, Math.PI / 4, true, true);
  addWallSegment(cornerLen, cx, -cz, -Math.PI / 4, true, true);
  addWallSegment(cornerLen, -cx, cz, (Math.PI * 3) / 4, true, true);
  addWallSegment(cornerLen, cx, cz, (-Math.PI * 3) / 4, true, true);

  // End walls flanking goals (miter only on outer corner side, square against goalpost!)
  const endOffsetX = ARENA.GOAL_HALF_W + endHalfSpan * 0.5;
  // Blue end (-Z, facing +Z): left segment is -X (outer corner is left), right segment is +X (outer corner is right)
  addWallSegment(endHalfSpan, -endOffsetX, -ARENA.HALF_L, 0, true, false);
  addWallSegment(endHalfSpan, endOffsetX, -ARENA.HALF_L, 0, false, true);
  // Orange end (+Z, facing -Z, rotated PI): local -X is world +X, local +X is world -X
  addWallSegment(endHalfSpan, endOffsetX, ARENA.HALF_L, Math.PI, true, false);
  addWallSegment(endHalfSpan, -endOffsetX, ARENA.HALF_L, Math.PI, false, true);

  // Upper wall above both goals
  for (const endSign of [-1, 1]) {
    const z = endSign * ARENA.HALF_L;
    const ry = endSign === -1 ? 0 : Math.PI;
    const upperH = H - ARENA.GOAL_H;
    const upperWall = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA.GOAL_HALF_W * 2, upperH),
      wallMat
    );
    upperWall.position.set(0, ARENA.GOAL_H + upperH / 2, z);
    upperWall.rotation.y = ry;
    stadium.add(upperWall);
  }

  // Subtle glowing ceiling grid outline
  const ceilingRim = new THREE.Mesh(
    new THREE.RingGeometry(40, 40.6, 32),
    railMatNeutral
  );
  ceilingRim.rotation.x = Math.PI / 2;
  ceilingRim.position.y = H - 0.05;
  stadium.add(ceilingRim);

  // 3. Glowing Blue (-Z) & Orange (+Z) Goals
  const buildGoal = (team: TeamSide) => {
    const isBlue = team === 'blue';
    const zSign = isBlue ? -1 : 1;
    const zFront = zSign * ARENA.HALF_L;
    const zBack = zSign * (ARENA.HALF_L + ARENA.GOAL_DEPTH);
    const glowColor = isBlue ? 0x3b82f6 : 0xf97316;

    const frameMat = new THREE.MeshStandardMaterial({
      color: glowColor,
      emissive: glowColor,
      emissiveIntensity: 1.9,
      roughness: 0.25,
      metalness: 0.6,
    });

    const netMat = new THREE.MeshBasicMaterial({
      color: glowColor,
      wireframe: true,
      transparent: true,
      opacity: 0.22,
    });

    const postGeo = new THREE.CylinderGeometry(0.3, 0.3, ARENA.GOAL_H, 12);
    const leftPost = new THREE.Mesh(postGeo, frameMat);
    leftPost.position.set(-ARENA.GOAL_HALF_W, ARENA.GOAL_H / 2, zFront);
    stadium.add(leftPost);

    const rightPost = new THREE.Mesh(postGeo, frameMat);
    rightPost.position.set(ARENA.GOAL_HALF_W, ARENA.GOAL_H / 2, zFront);
    stadium.add(rightPost);

    const crossbarGeo = new THREE.CylinderGeometry(0.3, 0.3, ARENA.GOAL_HALF_W * 2 + 0.6, 12);
    crossbarGeo.rotateZ(Math.PI / 2);
    const crossbar = new THREE.Mesh(crossbarGeo, frameMat);
    crossbar.position.set(0, ARENA.GOAL_H, zFront);
    stadium.add(crossbar);

    const goalLine = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA.GOAL_HALF_W * 2, 0.38),
      frameMat
    );
    goalLine.rotation.x = -Math.PI / 2;
    goalLine.position.set(0, 0.03, zFront);
    stadium.add(goalLine);

    const cavityFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA.GOAL_HALF_W * 2, ARENA.GOAL_DEPTH),
      new THREE.MeshStandardMaterial({
        color: isBlue ? 0x172554 : 0x431407,
        roughness: 0.7,
      })
    );
    cavityFloor.rotation.x = -Math.PI / 2;
    cavityFloor.position.set(0, 0.02, (zFront + zBack) * 0.5);
    stadium.add(cavityFloor);

    const netBox = new THREE.Mesh(
      new THREE.BoxGeometry(ARENA.GOAL_HALF_W * 2, ARENA.GOAL_H, ARENA.GOAL_DEPTH, 12, 6, 4),
      netMat
    );
    netBox.position.set(0, ARENA.GOAL_H / 2, (zFront + zBack) * 0.5);
    stadium.add(netBox);
  };

  buildGoal('blue');
  buildGoal('orange');

  // 4. Stadium Outer Bowl & Grandstand Tiers (InstancedMesh)
  const tierGeo = new THREE.BoxGeometry(10, 2.8, 5.2);
  const tierMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.75,
    metalness: 0.2,
  });

  const blocks: { x: number; y: number; z: number; ry: number; color: number }[] = [];
  for (let tier = 0; tier < 3; tier++) {
    const offset = 12 + tier * 7;
    const height = 3 + tier * 4;
    for (let z = -56; z <= 56; z += 13) {
      blocks.push({ x: -(ARENA.HALF_W + offset), y: height, z, ry: Math.PI / 2, color: tier === 1 ? 0x1e3a5f : 0x172030 });
      blocks.push({ x: ARENA.HALF_W + offset, y: height, z, ry: -Math.PI / 2, color: tier === 1 ? 0x432318 : 0x172030 });
    }
    for (let x = -38; x <= 38; x += 13) {
      blocks.push({ x, y: height, z: -(ARENA.HALF_L + offset + 5), ry: 0, color: 0x1e3a8a });
      blocks.push({ x, y: height, z: ARENA.HALF_L + offset + 5, ry: Math.PI, color: 0x7c2d12 });
    }
  }

  const instancedStands = new THREE.InstancedMesh(tierGeo, tierMat, blocks.length);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  blocks.forEach((b, i) => {
    dummy.position.set(b.x, b.y, b.z);
    dummy.rotation.set(0, b.ry, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    instancedStands.setMatrixAt(i, dummy.matrix);
    instancedStands.setColorAt(i, color.setHex(b.color));
  });
  instancedStands.instanceMatrix.needsUpdate = true;
  if (instancedStands.instanceColor) instancedStands.instanceColor.needsUpdate = true;
  instancedStands.computeBoundingSphere();
  stadium.add(instancedStands);

  // 5. Overhead Stadium Light Trusses & Floodlight Panels
  const trussMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    metalness: 0.85,
    roughness: 0.3,
  });
  const floodMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xe2e8f0,
    emissiveIntensity: 2.5,
  });

  for (const lz of [-44, 0, 44]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(ARENA.HALF_W * 2 + 16, 0.9, 1.4), trussMat);
    beam.position.set(0, ARENA.WALL_H + 4, lz);
    stadium.add(beam);

    for (const lx of [-28, 0, 28]) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(7.0, 0.45, 2.0), floodMat);
      lamp.position.set(lx, ARENA.WALL_H + 3.3, lz);
      stadium.add(lamp);
    }
  }

  return stadium;
}
