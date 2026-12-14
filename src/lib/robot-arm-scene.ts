// Copia del robot 3D de la web de iONAP (src/components/site/robot-arm-scene.ts)
// con dos añadidos para la presentación: viewShift/idleSpanMax y reboot().
import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  PMREMGenerator,
  PointLight,
  Raycaster,
  RingGeometry,
  Scene,
  ShadowMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export type ReticleSizes = { search: number; locked: number };

export type RobotArmSceneOptions = {
  canvas: HTMLCanvasElement;
  reducedMotion: boolean;
  /** Screen-space reticle sizes (CSS px), so the camera frustum frames the HTML reticle. */
  reticle: ReticleSizes;
  onDetectChange: (detected: boolean) => void;
  /** Joint angles J1–J6 in degrees, throttled. */
  onTelemetry?: (joints: number[]) => void;
  /** Presentación: encuadre; se relee en cada resize(). */
  view?: {
    /** Desplaza el robot hacia la derecha (fracción del ancho). */
    viewShift?: number;
    /** >1 aleja la cámara (robot más pequeño). */
    viewScale?: number;
    /** Sube el robot (fracción del alto). */
    viewLift?: number;
  };
  /** Presentación: amplitud máxima del barrido en reposo. */
  idleSpanMax?: number;
};

export type RobotArmScene = {
  /** Pointer position in CSS px, relative to the canvas. */
  setPointer: (x: number, y: number) => void;
  clearPointer: () => void;
  resize: (width: number, height: number) => void;
  setActive: (active: boolean) => void;
  dispose: () => void;
  /** Presentación: vuelve a la postura plegada y repite el arranque. */
  reboot: () => void;
};

const ACCENT = new Color("#1ecee2");
const DETECT = new Color("#3dff8a");

/*
 * Kinematic chain in scene units (≈ dm). Joint origins stay on the arm plane so
 * the IK is planar; link meshes carry the cobot-style side offsets.
 */
const BASE_HEIGHT = 0.86;
const SHOULDER_HEIGHT = 0.9;
const UPPER_ARM = 2.5;
const FOREARM = 2.2;
const WRIST_LINK = 0.5;
/** Side offset of the J5 axis relative to the arm plane. */
const WRIST_OFFSET = -0.17;
const SHOULDER = new Vector3(0, BASE_HEIGHT + SHOULDER_HEIGHT, 0);
const REACH_MIN = 1.3;
const REACH_MAX = UPPER_ARM + FOREARM - 0.15;
/** Distance the camera keeps from whatever it is looking at. */
const STANDOFF = 1.6;
/** The stereo camera is drawn oversized so its status LED reads at a glance. */
const CAMERA_SCALE = 1.3;
const LED_POSITION = new Vector3(-0.13, 0, 0.494);
/** The pointer is projected onto this vertical plane, in front of the robot. */
const TARGET_PLANE_Z = 2.6;

const FOV = 30;
const LOOK_HEIGHT = 2.6;
/** Envelope kept in frame; narrow (portrait) stages let the arm's sweep get closer to the edges. */
const FRAME_HALF_HEIGHT = { narrow: 3.2, wide: 3.8 };
const FRAME_HALF_WIDTH = { narrow: 3, wide: 5.4 };
/** Pixel budget for the drawing buffer (≈ 1600×1500), so wide HiDPI stages stay smooth. */
const MAX_DRAWING_PIXELS = 2_400_000;

/** Heavy links follow slowly; the wrist camera is light and quick. */
const ARM_STIFFNESS = 4.5;
const AIM_STIFFNESS = 13;
/** The pointer must sit this close (px) to the optical axis to be acquired… */
const ACQUIRE_PX = 18;
/** …and is only lost after drifting this far away for LOSE_DELAY seconds. */
const LOSE_PX = 150;
const ACQUIRE_DELAY = 0.12;
const LOSE_DELAY = 0.35;
/** After the pointer leaves, the camera keeps looking there before resuming its scan. */
const IDLE_RESUME_DELAY = 0.9;
const BOOT_DURATION = 1.4;

type Spring = { value: Vector3; velocity: Vector3 };

/** Critically damped spring, implicit Euler (stable for any dt). */
function stepSpring(
  spring: Spring,
  target: Vector3,
  omega: number,
  dt: number,
) {
  const f = 1 + 2 * dt * omega;
  const hoo = dt * omega * omega;
  const hhoo = dt * hoo;
  const detInv = 1 / (f + hhoo);

  for (const axis of ["x", "y", "z"] as const) {
    const x = spring.value[axis];
    const v = spring.velocity[axis];
    const t = target[axis];
    spring.value[axis] = (f * x + dt * v + hhoo * t) * detInv;
    spring.velocity[axis] = (v + hoo * (t - x)) * detInv;
  }
}

function createGlowTexture() {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context) {
    const gradient = context.createRadialGradient(
      size / 2,
      size / 2,
      0,
      size / 2,
      size / 2,
      size / 2,
    );
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.16, "rgba(255,255,255,0.8)");
    gradient.addColorStop(0.42, "rgba(255,255,255,0.2)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function createMaterials() {
  return {
    shell: new MeshPhysicalMaterial({
      color: 0xe4e9ef,
      roughness: 0.34,
      metalness: 0,
      clearcoat: 0.7,
      clearcoatRoughness: 0.22,
    }),
    graphite: new MeshStandardMaterial({
      color: 0x232a35,
      roughness: 0.42,
      metalness: 0.5,
    }),
    seam: new MeshStandardMaterial({
      color: 0x0e1218,
      roughness: 0.6,
      metalness: 0.2,
    }),
    metal: new MeshStandardMaterial({
      color: 0xb9c2cf,
      roughness: 0.22,
      metalness: 0.95,
    }),
    ring: new MeshStandardMaterial({
      color: 0x061418,
      emissive: ACCENT,
      emissiveIntensity: 0,
      roughness: 0.4,
    }),
    cameraBody: new MeshPhysicalMaterial({
      color: 0x1a1f28,
      roughness: 0.36,
      metalness: 0.6,
      clearcoat: 0.4,
      clearcoatRoughness: 0.3,
    }),
    glass: new MeshPhysicalMaterial({
      color: 0x040609,
      roughness: 0.06,
      metalness: 0.1,
      clearcoat: 1,
      clearcoatRoughness: 0.04,
    }),
    lens: new MeshPhysicalMaterial({
      color: 0x0a0d14,
      roughness: 0.04,
      metalness: 0.3,
      clearcoat: 1,
      iridescence: 1,
      iridescenceIOR: 1.6,
      iridescenceThicknessMinimum: 180,
      iridescenceThicknessMaximum: 520,
    }),
    led: new MeshStandardMaterial({
      color: 0x0c2416,
      emissive: DETECT,
      emissiveIntensity: 0,
      roughness: 0.25,
    }),
    infrared: new MeshStandardMaterial({
      color: 0x1a0606,
      emissive: 0x6a1010,
      emissiveIntensity: 0.5,
      roughness: 0.3,
    }),
  };
}

type Materials = ReturnType<typeof createMaterials>;

/** Cylinder lying along the X axis (the pitch joints' axis). */
function cylinderX(
  radius: number,
  length: number,
  material: Material,
  x: number,
  y = 0,
) {
  const mesh = new Mesh(
    new CylinderGeometry(radius, radius, length, 72),
    material,
  );
  mesh.rotation.z = Math.PI / 2;
  mesh.position.set(x, y, 0);
  return mesh;
}

/** Dark end cap with the illuminated ring that marks every joint. */
function jointCap(
  materials: Materials,
  radius: number,
  x: number,
  y: number,
  side: 1 | -1,
) {
  const cap = new Group();
  cap.add(
    cylinderX(radius * 0.9, 0.05, materials.graphite, x + side * 0.02, y),
  );
  const ring = new Mesh(
    new TorusGeometry(radius * 0.62, radius * 0.05, 12, 72),
    materials.ring,
  );
  ring.rotation.y = Math.PI / 2;
  ring.position.set(x + side * 0.05, y, 0);
  cap.add(ring);
  return cap;
}

function buildRobot(materials: Materials) {
  const root = new Group();

  // Pedestal and J1 stator
  const plate = new Mesh(
    new CylinderGeometry(1.15, 1.2, 0.08, 96),
    materials.graphite,
  );
  plate.position.y = 0.04;
  root.add(plate);
  for (let i = 0; i < 8; i += 1) {
    const angle = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const bolt = new Mesh(
      new CylinderGeometry(0.045, 0.045, 0.05, 16),
      materials.metal,
    );
    bolt.position.set(Math.cos(angle) * 1.0, 0.1, Math.sin(angle) * 1.0);
    root.add(bolt);
  }
  const column = new Mesh(
    new CylinderGeometry(0.62, 0.7, 0.42, 96),
    materials.graphite,
  );
  column.position.y = 0.29;
  root.add(column);
  const stator = new Mesh(
    new CylinderGeometry(0.6, 0.6, 0.36, 96),
    materials.shell,
  );
  stator.position.y = 0.68;
  root.add(stator);
  const statusRing = new Mesh(
    new TorusGeometry(0.606, 0.016, 12, 128),
    materials.ring,
  );
  statusRing.rotation.x = Math.PI / 2;
  statusRing.position.y = 0.8;
  root.add(statusRing);

  // J1 — base yaw
  const j1 = new Group();
  j1.position.y = BASE_HEIGHT;
  root.add(j1);
  const drum = new Mesh(
    new CylinderGeometry(0.56, 0.58, 0.7, 96),
    materials.shell,
  );
  drum.position.y = 0.35;
  j1.add(drum);
  const drumSeam = new Mesh(
    new CylinderGeometry(0.585, 0.585, 0.035, 96),
    materials.seam,
  );
  drumSeam.position.y = 0.02;
  j1.add(drumSeam);
  j1.add(cylinderX(0.46, 0.8, materials.shell, 0, SHOULDER_HEIGHT));
  j1.add(jointCap(materials, 0.46, -0.4, SHOULDER_HEIGHT, -1));

  // J2 — shoulder pitch
  const j2 = new Group();
  j2.position.y = SHOULDER_HEIGHT;
  j1.add(j2);
  j2.add(cylinderX(0.47, 0.025, materials.seam, 0.4));
  // Wider than the elbow housing so the upper arm's flared foot stays inside the cap
  j2.add(cylinderX(0.44, 0.5, materials.shell, 0.65));
  j2.add(jointCap(materials, 0.44, 0.9, 0, 1));
  const upperArm = new Mesh(
    new CylinderGeometry(0.25, 0.29, UPPER_ARM, 72),
    materials.shell,
  );
  upperArm.position.set(0.61, UPPER_ARM / 2, 0);
  j2.add(upperArm);
  j2.add(cylinderX(0.37, 0.42, materials.shell, 0.61, UPPER_ARM));
  j2.add(jointCap(materials, 0.37, 0.82, UPPER_ARM, 1));

  // J3 — elbow pitch
  const j3 = new Group();
  j3.position.y = UPPER_ARM;
  j2.add(j3);
  j3.add(cylinderX(0.38, 0.025, materials.seam, 0.4));
  j3.add(cylinderX(0.35, 0.4, materials.shell, 0.2));
  j3.add(jointCap(materials, 0.35, 0, 0, -1));
  const forearm = new Mesh(
    new CylinderGeometry(0.2, 0.24, FOREARM, 72),
    materials.shell,
  );
  forearm.position.set(0.2, FOREARM / 2, 0);
  j3.add(forearm);
  j3.add(cylinderX(0.27, 0.4, materials.shell, 0.2, FOREARM));
  j3.add(jointCap(materials, 0.27, 0.4, FOREARM, 1));

  // J4 — wrist pitch
  const j4 = new Group();
  j4.position.y = FOREARM;
  j3.add(j4);
  j4.add(cylinderX(0.28, 0.02, materials.seam, 0));
  j4.add(cylinderX(0.26, 0.34, materials.shell, WRIST_OFFSET));
  j4.add(jointCap(materials, 0.26, WRIST_OFFSET * 2, 0, -1));
  const wristLink = new Mesh(
    new CylinderGeometry(0.2, 0.2, WRIST_LINK, 64),
    materials.shell,
  );
  wristLink.position.set(WRIST_OFFSET, WRIST_LINK / 2, 0);
  j4.add(wristLink);

  // J5 — wrist yaw, around the wrist link
  const j5 = new Group();
  j5.position.set(WRIST_OFFSET, WRIST_LINK, 0);
  j4.add(j5);
  j5.add(new Mesh(new CylinderGeometry(0.24, 0.24, 0.42, 64), materials.shell));
  const topCap = new Mesh(
    new CylinderGeometry(0.21, 0.21, 0.04, 64),
    materials.graphite,
  );
  topCap.position.y = 0.22;
  j5.add(topCap);
  const topRing = new Mesh(
    new TorusGeometry(0.14, 0.012, 12, 64),
    materials.ring,
  );
  topRing.rotation.x = Math.PI / 2;
  topRing.position.y = 0.245;
  j5.add(topRing);
  const flangeKnuckle = new Mesh(
    new CylinderGeometry(0.21, 0.21, 0.3, 64),
    materials.shell,
  );
  flangeKnuckle.rotation.x = Math.PI / 2;
  flangeKnuckle.position.z = 0.2;
  j5.add(flangeKnuckle);

  // J6 — tool flange roll, carrying the stereo camera
  const j6 = new Group();
  j6.position.z = 0.35;
  j5.add(j6);
  const flange = new Mesh(
    new CylinderGeometry(0.2, 0.2, 0.05, 64),
    materials.metal,
  );
  flange.rotation.x = Math.PI / 2;
  flange.position.z = 0.025;
  j6.add(flange);
  const flangeRing = new Mesh(
    new TorusGeometry(0.205, 0.012, 12, 72),
    materials.ring,
  );
  j6.add(flangeRing);
  const cameraHead = new Group();
  cameraHead.scale.setScalar(CAMERA_SCALE);
  j6.add(cameraHead);
  const bracket = new Mesh(
    new RoundedBoxGeometry(0.24, 0.2, 0.14, 2, 0.03),
    materials.graphite,
  );
  bracket.position.z = 0.11;
  cameraHead.add(bracket);
  const body = new Mesh(
    new RoundedBoxGeometry(0.98, 0.3, 0.32, 4, 0.08),
    materials.cameraBody,
  );
  body.position.z = 0.32;
  cameraHead.add(body);
  const glass = new Mesh(
    new RoundedBoxGeometry(0.9, 0.22, 0.02, 2, 0.008),
    materials.glass,
  );
  glass.position.z = 0.482;
  cameraHead.add(glass);
  for (const x of [-0.3, 0.3]) {
    const lens = new Mesh(
      new CylinderGeometry(0.085, 0.085, 0.03, 48),
      materials.lens,
    );
    lens.rotation.x = Math.PI / 2;
    lens.position.set(x, 0, 0.495);
    cameraHead.add(lens);
    const bezel = new Mesh(
      new TorusGeometry(0.09, 0.011, 12, 48),
      materials.metal,
    );
    bezel.position.set(x, 0, 0.505);
    cameraHead.add(bezel);
  }
  const projector = new Mesh(
    new CylinderGeometry(0.035, 0.035, 0.02, 24),
    materials.infrared,
  );
  projector.rotation.x = Math.PI / 2;
  projector.position.set(0.13, 0, 0.494);
  cameraHead.add(projector);

  const led = new Mesh(new SphereGeometry(0.036, 20, 20), materials.led);
  led.position.copy(LED_POSITION);
  cameraHead.add(led);

  const lensAnchor = new Object3D();
  lensAnchor.position.z = 0.5;
  cameraHead.add(lensAnchor);

  root.traverse((object) => {
    if (object instanceof Mesh) {
      object.castShadow = true;
      object.receiveShadow = true;
    }
  });

  return { root, j1, j2, j3, j4, j5, j6, cameraHead, lensAnchor };
}

export function createRobotArmScene(
  options: RobotArmSceneOptions,
): RobotArmScene {
  const { canvas, reducedMotion, reticle, onDetectChange, onTelemetry } =
    options;
  const idleSpanMax = options.idleSpanMax ?? 3.6;

  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environment = pmrem.fromScene(room, 0.04).texture;
  room.dispose();
  scene.environment = environment;
  scene.environmentIntensity = 0.55;

  const camera = new PerspectiveCamera(FOV, 1, 0.1, 120);
  const tanHalfFov = Math.tan(MathUtils.degToRad(FOV / 2));

  // Lighting: white key with soft shadows, cyan/violet rims echoing the section gradient
  scene.add(new HemisphereLight(0xa8c4ff, 0x0a0e16, 0.7));
  const key = new DirectionalLight(0xffffff, 2.4);
  key.position.set(4.5, 11, 7);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -7;
  key.shadow.camera.right = 7;
  key.shadow.camera.top = 9;
  key.shadow.camera.bottom = -3;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 30;
  key.shadow.radius = 6;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.025;
  scene.add(key);
  const rimCyan = new DirectionalLight(0x38d6ff, 2.6);
  rimCyan.position.set(-7, 5, -6);
  scene.add(rimCyan);
  const rimViolet = new DirectionalLight(0x7f72ff, 1.6);
  rimViolet.position.set(7, 7, -7);
  scene.add(rimViolet);
  const fill = new DirectionalLight(0xc6d6ff, 0.45);
  fill.position.set(-6, 2.5, 8);
  scene.add(fill);

  // Floor: transparent shadow catcher, glow pool and a heading ring around the base
  const glowTexture = createGlowTexture();
  const floor = new Mesh(
    new PlaneGeometry(80, 80),
    new ShadowMaterial({ opacity: 0.42 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const pool = new Mesh(
    new PlaneGeometry(10, 10),
    new MeshBasicMaterial({
      map: glowTexture,
      color: ACCENT,
      transparent: true,
      opacity: 0.16,
      blending: AdditiveBlending,
      depthWrite: false,
    }),
  );
  pool.rotation.x = -Math.PI / 2;
  pool.position.y = 0.004;
  scene.add(pool);

  const hudMaterial = new MeshBasicMaterial({
    color: ACCENT,
    transparent: true,
    opacity: 0.4,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
  });
  const floorRing = new Mesh(new RingGeometry(1.62, 1.645, 160), hudMaterial);
  floorRing.rotation.x = -Math.PI / 2;
  floorRing.position.y = 0.01;
  scene.add(floorRing);

  const tickPositions: number[] = [];
  for (let i = 0; i < 72; i += 1) {
    const angle = (i / 72) * Math.PI * 2;
    const outer = i % 6 === 0 ? 1.88 : 1.77;
    tickPositions.push(Math.cos(angle) * 1.7, 0.01, Math.sin(angle) * 1.7);
    tickPositions.push(Math.cos(angle) * outer, 0.01, Math.sin(angle) * outer);
  }
  const tickGeometry = new BufferGeometry();
  tickGeometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(tickPositions), 3),
  );
  const ticks = new LineSegments(
    tickGeometry,
    new LineBasicMaterial({
      color: ACCENT,
      transparent: true,
      opacity: 0.32,
      blending: AdditiveBlending,
      depthWrite: false,
    }),
  );
  scene.add(ticks);

  const heading = new Group();
  heading.position.y = 0.012;
  const headingArc = new Mesh(
    new RingGeometry(1.94, 2.04, 48, 1, -Math.PI / 2 - 0.22, 0.44),
    hudMaterial,
  );
  headingArc.rotation.x = -Math.PI / 2;
  heading.add(headingArc);
  scene.add(heading);

  // Robot
  const materials = createMaterials();
  const robot = buildRobot(materials);
  scene.add(robot.root);

  // Status LED: emissive bead + halo sprite + green spill light on the camera body
  const ledGlow = new Sprite(
    new SpriteMaterial({
      map: glowTexture,
      color: DETECT,
      transparent: true,
      opacity: 0,
      blending: AdditiveBlending,
      depthWrite: false,
    }),
  );
  ledGlow.position.copy(LED_POSITION).setZ(LED_POSITION.z + 0.04);
  ledGlow.scale.setScalar(0.5);
  robot.cameraHead.add(ledGlow);
  const ledLight = new PointLight(DETECT, 0, 3, 2);
  ledLight.position.copy(LED_POSITION).setZ(LED_POSITION.z + 0.12);
  robot.cameraHead.add(ledLight);

  // Vision frustum from the lens to the target: edges, translucent faces and a travelling scan frame
  const frustumColor = new Color().copy(ACCENT);
  const edgePositions = new Float32Array(16 * 3);
  const edgeGeometry = new BufferGeometry();
  edgeGeometry.setAttribute("position", new BufferAttribute(edgePositions, 3));
  const edgeMaterial = new LineBasicMaterial({
    color: ACCENT,
    transparent: true,
    opacity: 0.6,
    blending: AdditiveBlending,
    depthWrite: false,
  });
  const edges = new LineSegments(edgeGeometry, edgeMaterial);
  edges.frustumCulled = false;
  scene.add(edges);

  const facePositions = new Float32Array(12 * 3);
  const faceColors = new Float32Array(12 * 4);
  const faceGeometry = new BufferGeometry();
  faceGeometry.setAttribute("position", new BufferAttribute(facePositions, 3));
  faceGeometry.setAttribute("color", new BufferAttribute(faceColors, 4));
  const faces = new Mesh(
    faceGeometry,
    new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
    }),
  );
  faces.frustumCulled = false;
  scene.add(faces);

  const scanPositions = new Float32Array(8 * 3);
  const scanGeometry = new BufferGeometry();
  scanGeometry.setAttribute("position", new BufferAttribute(scanPositions, 3));
  const scanMaterial = new LineBasicMaterial({
    color: ACCENT,
    transparent: true,
    opacity: 0,
    blending: AdditiveBlending,
    depthWrite: false,
  });
  const scan = new LineSegments(scanGeometry, scanMaterial);
  scan.frustumCulled = false;
  scene.add(scan);

  // Interaction state
  let width = 1;
  let height = 1;
  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const targetPlane = new Plane(new Vector3(0, 0, 1), -TARGET_PLANE_Z);
  const pointerPx = new Vector2();
  const pointerTarget = new Vector3();
  let pointerActive = false;
  let pointerReleasedAt = -Infinity;
  let hasPointerTarget = false;

  const goal = new Vector3();
  const foldedGoal = new Vector3(0.6, 1.2, TARGET_PLANE_Z);
  const armSpring: Spring = {
    value: foldedGoal.clone(),
    velocity: new Vector3(),
  };
  const aimSpring: Spring = {
    value: foldedGoal.clone(),
    velocity: new Vector3(),
  };

  let detected = false;
  let acquireTimer = 0;
  let loseTimer = 0;
  let ledLevel = 0;
  let flash = 0;
  let theta1 = 0;
  let armPitch = 0;
  let time = 0;
  let telemetryTimer = 0;
  let idleSpan = 3.6;

  // Scratch objects reused every frame
  const wrist = new Vector3();
  const wristPivot = new Vector3();
  const localTarget = new Vector3();
  const direction = new Vector3();
  const head = new Vector3();
  const forward = new Vector3();
  const lookPoint = new Vector3();
  const frameCenter = new Vector3();
  const cameraRight = new Vector3();
  const cameraUp = new Vector3();
  const cameraForward = new Vector3();
  const projected = new Vector3();
  const corners = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  const cornerSigns = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const;

  function frameCamera() {
    const viewShift = options.view?.viewShift ?? 0;
    const viewScale = options.view?.viewScale ?? 1;
    const viewLift = options.view?.viewLift ?? 0;
    camera.aspect = width / height;
    camera.clearViewOffset();
    // 0 on portrait stages, 1 on wide (desktop) ones
    const wideness = MathUtils.smoothstep(camera.aspect, 0.8, 1.6);
    const halfWidth = MathUtils.lerp(
      FRAME_HALF_WIDTH.narrow,
      FRAME_HALF_WIDTH.wide,
      wideness,
    );
    const halfHeight = MathUtils.lerp(
      FRAME_HALF_HEIGHT.narrow,
      FRAME_HALF_HEIGHT.wide,
      wideness,
    );
    const distance =
      Math.max(
        halfHeight / tanHalfFov,
        halfWidth / (tanHalfFov * camera.aspect),
      ) * viewScale;
    camera.position.set(0, LOOK_HEIGHT + distance * 0.1, distance);
    camera.lookAt(0, LOOK_HEIGHT, 0);
    if (viewShift || viewLift) {
      // El encuadre se calcula con el ancho visible; luego se desplaza el robot
      // a la derecha sin deformarlo (mismo truco que en las otras diapositivas).
      const fullWidth = width * (1 + 2 * viewShift);
      camera.aspect = fullWidth / height;
      camera.setViewOffset(fullWidth, height, 0, viewLift * height, width, height);
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    // Idle sweep stays inside what is visible on the target plane
    idleSpan = Math.min(
      idleSpanMax,
      (distance - TARGET_PLANE_Z) * tanHalfFov * camera.aspect * 0.7,
    );
  }

  function screenToTarget(x: number, y: number, out: Vector3) {
    ndc.set((x / width) * 2 - 1, -(y / height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    return raycaster.ray.intersectPlane(targetPlane, out) !== null;
  }

  function idleGoal(out: Vector3) {
    if (reducedMotion) return out.set(2.2, 2.4, TARGET_PLANE_Z);
    const t = time;
    return out.set(
      (Math.sin(t * 0.31) * 0.88 + Math.sin(t * 0.83) * 0.12) * idleSpan,
      2.3 + Math.sin(t * 0.47 + 1.2) * 1.1,
      TARGET_PLANE_Z + Math.sin(t * 0.23) * 0.9,
    );
  }

  /** Base yaw + two-link planar IK placing the wrist short of the target. */
  function solveArm(target: Vector3) {
    direction.copy(target);
    direction.y = Math.max(direction.y, 0.5);
    direction.sub(SHOULDER);
    const distance = direction.length();
    direction.divideScalar(distance || 1);
    const reach = MathUtils.clamp(distance - STANDOFF, REACH_MIN, REACH_MAX);
    wrist.copy(SHOULDER).addScaledVector(direction, reach);
    wrist.y = Math.max(wrist.y, 1.05);

    theta1 = Math.atan2(wrist.x, wrist.z);
    const r = Math.hypot(wrist.x, wrist.z);
    const h = wrist.y - SHOULDER.y;
    const d = MathUtils.clamp(
      Math.hypot(r, h),
      Math.abs(UPPER_ARM - FOREARM) + 0.05,
      UPPER_ARM + FOREARM - 0.02,
    );
    const gamma = Math.atan2(h, r);
    const cosAlpha =
      (UPPER_ARM ** 2 + d ** 2 - FOREARM ** 2) / (2 * UPPER_ARM * d);
    const phi1 = gamma + Math.acos(MathUtils.clamp(cosAlpha, -1, 1));
    const elbowR = UPPER_ARM * Math.cos(phi1);
    const elbowH = UPPER_ARM * Math.sin(phi1);
    const phi2 = Math.atan2(
      d * Math.sin(gamma) - elbowH,
      d * Math.cos(gamma) - elbowR,
    );

    robot.j1.rotation.y = theta1;
    robot.j2.rotation.x = Math.PI / 2 - phi1;
    robot.j3.rotation.x = phi1 - phi2;
    armPitch = Math.PI / 2 - phi2;
  }

  /**
   * Wrist pitch + yaw aim the camera at the target; J6 keeps the horizon level.
   * The optical axis passes through the J5 pivot, which sits WRIST_LINK away
   * from J4 perpendicular to that axis, so the pitch has a closed form.
   */
  function solveWrist(target: Vector3) {
    robot.root.updateMatrixWorld(true);
    localTarget.copy(target);
    robot.j1.worldToLocal(localTarget);
    robot.j4.getWorldPosition(wristPivot);
    robot.j1.worldToLocal(wristPivot);

    const qy = localTarget.y - wristPivot.y;
    const qz = localTarget.z - wristPivot.z;
    const q = Math.max(Math.hypot(qy, qz), WRIST_LINK);
    const pitch = Math.atan2(qz, qy) - Math.acos(WRIST_LINK / q);
    const yaw = Math.atan2(
      localTarget.x - WRIST_OFFSET,
      Math.hypot(
        localTarget.y - (wristPivot.y + WRIST_LINK * Math.cos(pitch)),
        localTarget.z - (wristPivot.z + WRIST_LINK * Math.sin(pitch)),
      ),
    );

    robot.j4.rotation.x = pitch - armPitch;
    robot.j5.rotation.y = yaw;
    robot.j6.rotation.z = Math.atan2(
      -Math.sin(yaw) * Math.sin(pitch),
      Math.cos(pitch),
    );
    robot.root.updateMatrixWorld(true);
  }

  function setDetected(next: boolean) {
    if (next === detected) return;
    detected = next;
    acquireTimer = 0;
    loseTimer = 0;
    if (next) flash = 1;
    onDetectChange(next);
  }

  function toScreen(point: Vector3, out: Vector2) {
    projected.copy(point).project(camera);
    return out.set(
      ((projected.x + 1) / 2) * width,
      ((1 - projected.y) / 2) * height,
    );
  }

  const lookPx = new Vector2();

  function updateDetection(dt: number) {
    if (!pointerActive) {
      setDetected(false);
      return;
    }

    const error = toScreen(lookPoint, lookPx).distanceTo(pointerPx);
    if (!detected) {
      acquireTimer = error < ACQUIRE_PX ? acquireTimer + dt : 0;
      if (acquireTimer >= ACQUIRE_DELAY) setDetected(true);
    } else {
      loseTimer = error > LOSE_PX ? loseTimer + dt : 0;
      if (loseTimer >= LOSE_DELAY) setDetected(false);
    }
  }

  function updateFrustum() {
    // Frame center: on the optical axis, snapping onto the reticle once locked
    frameCenter.copy(lookPoint);
    if (pointerActive) frameCenter.lerp(pointerTarget, ledLevel);

    cameraForward.setFromMatrixColumn(camera.matrixWorld, 2).negate();
    cameraRight.setFromMatrixColumn(camera.matrixWorld, 0);
    cameraUp.setFromMatrixColumn(camera.matrixWorld, 1);
    const depth = projected
      .subVectors(frameCenter, camera.position)
      .dot(cameraForward);
    const worldPerPx = (2 * depth * tanHalfFov) / height;
    const sizePx = MathUtils.lerp(reticle.search, reticle.locked, ledLevel);
    const half = (sizePx / 2) * worldPerPx;

    corners.forEach((corner, index) => {
      const [sx, sy] = cornerSigns[index];
      corner
        .copy(frameCenter)
        .addScaledVector(cameraRight, sx * half)
        .addScaledVector(cameraUp, sy * half);
    });

    // Apex → corners, then the far rectangle (hidden while the HTML reticle draws it)
    for (let i = 0; i < 4; i += 1) {
      head.toArray(edgePositions, i * 6);
      corners[i].toArray(edgePositions, i * 6 + 3);
      corners[i].toArray(edgePositions, 24 + i * 6);
      corners[(i + 1) % 4].toArray(edgePositions, 24 + i * 6 + 3);
    }
    edgeGeometry.setDrawRange(0, pointerActive ? 8 : 16);
    edgeGeometry.attributes.position.needsUpdate = true;

    frustumColor.lerpColors(ACCENT, DETECT, ledLevel);
    const presence = (pointerActive ? 1 : 0.55) * bootLevel();
    edgeMaterial.color.copy(frustumColor);
    edgeMaterial.opacity = 0.55 * presence;

    for (let i = 0; i < 4; i += 1) {
      const base = i * 9;
      head.toArray(facePositions, base);
      corners[i].toArray(facePositions, base + 3);
      corners[(i + 1) % 4].toArray(facePositions, base + 6);
      for (let v = 0; v < 3; v += 1) {
        const c = (i * 3 + v) * 4;
        faceColors[c] = frustumColor.r;
        faceColors[c + 1] = frustumColor.g;
        faceColors[c + 2] = frustumColor.b;
        faceColors[c + 3] = (v === 0 ? 0.2 : 0.025) * presence;
      }
    }
    faceGeometry.attributes.position.needsUpdate = true;
    faceGeometry.attributes.color.needsUpdate = true;

    // Scan frame travelling from the lens to the target
    const phase = reducedMotion ? 0 : (time * 0.85) % 1;
    for (let i = 0; i < 4; i += 1) {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      scanPositions[i * 6] = head.x + (a.x - head.x) * phase;
      scanPositions[i * 6 + 1] = head.y + (a.y - head.y) * phase;
      scanPositions[i * 6 + 2] = head.z + (a.z - head.z) * phase;
      scanPositions[i * 6 + 3] = head.x + (b.x - head.x) * phase;
      scanPositions[i * 6 + 4] = head.y + (b.y - head.y) * phase;
      scanPositions[i * 6 + 5] = head.z + (b.z - head.z) * phase;
    }
    scanGeometry.attributes.position.needsUpdate = true;
    scanMaterial.color.copy(frustumColor);
    scanMaterial.opacity = reducedMotion
      ? 0
      : Math.sin(phase * Math.PI) * 0.5 * presence;
  }

  /** Rings and frustum fade in while the robot powers up. */
  function bootLevel() {
    return MathUtils.smoothstep(time, 0, BOOT_DURATION);
  }

  function update(dt: number) {
    time += dt;

    if (
      pointerActive ||
      (hasPointerTarget && time - pointerReleasedAt < IDLE_RESUME_DELAY)
    ) {
      goal.copy(pointerTarget);
    } else if (time < BOOT_DURATION * 0.6) {
      goal.copy(foldedGoal);
    } else {
      idleGoal(goal);
    }

    stepSpring(armSpring, goal, ARM_STIFFNESS, dt);
    stepSpring(aimSpring, goal, AIM_STIFFNESS, dt);
    solveArm(armSpring.value);
    solveWrist(aimSpring.value);

    robot.lensAnchor.getWorldPosition(head);
    forward.setFromMatrixColumn(robot.lensAnchor.matrixWorld, 2).normalize();
    lookPoint
      .copy(head)
      .addScaledVector(forward, head.distanceTo(aimSpring.value));

    updateDetection(dt);

    const ledTarget = detected ? 1 : 0;
    ledLevel +=
      (ledTarget - ledLevel) * (1 - Math.exp(-dt * (detected ? 28 : 10)));
    flash = Math.max(0, flash - dt * 3.2);
    materials.led.emissiveIntensity = ledLevel * 7 + flash * 4;
    const glowMaterial = ledGlow.material;
    glowMaterial.opacity = Math.min(1, ledLevel * 0.95 + flash * 0.4);
    ledGlow.scale.setScalar(0.42 + ledLevel * 0.18 + flash * 0.9);
    ledLight.intensity = ledLevel * 2.6;

    materials.ring.emissiveIntensity = 2.2 * bootLevel();
    heading.rotation.y = theta1;

    updateFrustum();

    telemetryTimer += dt;
    if (onTelemetry && telemetryTimer > 0.12) {
      telemetryTimer = 0;
      onTelemetry(
        [
          robot.j1.rotation.y,
          robot.j2.rotation.x,
          robot.j3.rotation.x,
          robot.j4.rotation.x,
          robot.j5.rotation.y,
          robot.j6.rotation.z,
        ].map((angle) => MathUtils.radToDeg(angle)),
      );
    }
  }

  let frame = 0;
  let running = false;
  let lastTime = 0;

  function loop(now: number) {
    frame = requestAnimationFrame(loop);
    // RAF timestamps can predate the moment the loop was (re)started
    const dt = MathUtils.clamp((now - lastTime) / 1000, 0, 1 / 20);
    lastTime = now;
    update(dt);
    renderer.render(scene, camera);
  }

  function resize(nextWidth: number, nextHeight: number) {
    width = Math.max(1, nextWidth);
    height = Math.max(1, nextHeight);
    renderer.setPixelRatio(
      Math.max(
        1,
        Math.min(
          window.devicePixelRatio || 1,
          2,
          Math.sqrt(MAX_DRAWING_PIXELS / (width * height)),
        ),
      ),
    );
    renderer.setSize(width, height, false);
    frameCamera();
    if (pointerActive) screenToTarget(pointerPx.x, pointerPx.y, pointerTarget);
    if (!running) {
      update(0);
      renderer.render(scene, camera);
    }
  }

  // Settle into the folded start pose before the first frame
  frameCamera();
  update(0);

  return {
    setPointer(x, y) {
      pointerPx.set(x, y);
      if (!screenToTarget(x, y, pointerTarget)) return;
      pointerActive = true;
      hasPointerTarget = true;
    },
    clearPointer() {
      if (!pointerActive) return;
      pointerActive = false;
      pointerReleasedAt = time;
    },
    resize,
    reboot() {
      time = 0;
      armSpring.value.copy(foldedGoal);
      armSpring.velocity.set(0, 0, 0);
      aimSpring.value.copy(foldedGoal);
      aimSpring.velocity.set(0, 0, 0);
      pointerActive = false;
      hasPointerTarget = false;
      pointerReleasedAt = -Infinity;
      setDetected(false);
      ledLevel = 0;
      flash = 0;
      update(0);
    },
    setActive(active) {
      if (active === running) return;
      running = active;
      if (active) {
        lastTime = performance.now();
        frame = requestAnimationFrame(loop);
      } else {
        cancelAnimationFrame(frame);
      }
    },
    dispose() {
      cancelAnimationFrame(frame);
      running = false;
      scene.traverse((object) => {
        // Sprites share one module-level geometry inside three.js: only their material is ours
        if (object instanceof Sprite) {
          object.material.dispose();
        } else if (object instanceof Mesh || object instanceof LineSegments) {
          object.geometry.dispose();
          const material = object.material as Material | Material[];
          for (const item of Array.isArray(material) ? material : [material])
            item.dispose();
        }
      });
      key.shadow.dispose();
      glowTexture.dispose();
      environment.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
