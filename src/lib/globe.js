// Globo 3D compartido (diapositivas 2 y 8): esfera oscura con borde iluminado,
// atmósfera, retícula, fronteras y costas de Natural Earth (el mismo JSON que usa
// la web), balizas con ondas y polvo de estrellas.
import * as THREE from "three";
import world from "../../assets/data/globo-110m.json";

export const D2R = Math.PI / 180;

export function xyz(lon, lat, r = 1) {
  const la = lat * D2R;
  const lo = lon * D2R;
  return [r * Math.cos(la) * Math.sin(lo), r * Math.sin(la), r * Math.cos(la) * Math.cos(lo)];
}

// Líneas del JSON de la web: [lon0, lat0, dlon1, dlat1, …] en décimas de grado.
function decode(lines, r) {
  const out = [];
  for (const L of lines) {
    let lon = L[0];
    let lat = L[1];
    let prev = xyz(lon / 10, lat / 10, r);
    for (let i = 2; i < L.length; i += 2) {
      lon += L[i];
      lat += L[i + 1];
      const p = xyz(lon / 10, lat / 10, r);
      out.push(...prev, ...p);
      prev = p;
    }
  }
  return new Float32Array(out);
}

function graticule(r) {
  const out = [];
  const step = 4;
  for (let lat = -75; lat <= 75; lat += 15) {
    for (let lon = -180; lon < 180; lon += step) out.push(...xyz(lon, lat, r), ...xyz(lon + step, lat, r));
  }
  for (let lon = -180; lon < 180; lon += 15) {
    for (let lat = -88; lat < 88; lat += step) out.push(...xyz(lon, lat, r), ...xyz(lon, lat + step, r));
  }
  return new Float32Array(out);
}

function lines(positions, color, opacity) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
}

/** Añade a la escena el globo (en un grupo que se gira), la atmósfera y las estrellas. */
export function buildGlobe(scene) {
  const globe = new THREE.Group();
  globe.rotation.order = "XYZ";
  scene.add(globe);

  // Esfera oscura con el borde iluminado.
  globe.add(
    new THREE.Mesh(
      new THREE.SphereGeometry(1, 96, 64),
      new THREE.ShaderMaterial({
        vertexShader: `varying vec3 vN; varying vec3 vV;
          void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }`,
        fragmentShader: `varying vec3 vN; varying vec3 vV;
          void main(){ float f = pow(1.0 - max(dot(vN, vV), 0.0), 2.2);
            vec3 c = mix(vec3(0.016,0.043,0.09), vec3(0.03,0.36,0.75), f);
            gl_FragColor = vec4(c, 1.0); }`,
      })
    )
  );

  // Atmósfera.
  scene.add(
    new THREE.Mesh(
      new THREE.SphereGeometry(1.07, 64, 48),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: `varying vec3 vN; void main(){ vN = normalize(normalMatrix*normal); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
        fragmentShader: `varying vec3 vN; void main(){ float i = pow(max(0.0, 0.7 - dot(vN, vec3(0.0,0.0,1.0))), 2.0) * 1.1;
          gl_FragColor = vec4(vec3(0.03,0.45,1.0) * i, 1.0); }`,
      })
    )
  );

  globe.add(lines(graticule(1.001), 0x0796fe, 0.1));
  globe.add(lines(decode(world.borders, 1.0025), 0x0796fe, 0.45));
  globe.add(lines(decode(world.coast, 1.003), 0x7cc8ff, 0.95));

  // Polvo de estrellas tenue.
  const nS = 700;
  const sp = new Float32Array(nS * 3);
  for (let i = 0; i < nS; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(14 + Math.random() * 18);
    sp.set([v.x, v.y, v.z], i * 3);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute("position", new THREE.BufferAttribute(sp, 3));
  scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0x5aa9e6, size: 0.06, transparent: true, opacity: 0.6, depthWrite: false })));

  return globe;
}

/** Baliza en (lon, lat): punto, dos ondas y un haz de luz, según la normal de la superficie. */
export function createPin(globe, lon, lat, { beam: withBeam = true, rings: withRings = true } = {}) {
  const pin = new THREE.Group();
  const n = new THREE.Vector3(...xyz(lon, lat, 1));
  pin.position.copy(n).multiplyScalar(1.003);
  pin.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
  globe.add(pin);

  const dot = new THREE.Mesh(
    new THREE.CircleGeometry(0.011, 32),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 })
  );
  pin.add(dot);
  const rings = (withRings ? [0, 1] : []).map(() => {
    const r = new THREE.Mesh(
      new THREE.RingGeometry(0.0145, 0.0165, 64),
      new THREE.MeshBasicMaterial({ color: 0x3fb0ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    pin.add(r);
    return r;
  });
  const beamGeo = new THREE.CylinderGeometry(0.0035, 0.006, 0.32, 16, 1, true);
  beamGeo.rotateX(Math.PI / 2);
  beamGeo.translate(0, 0, 0.16);
  const beam = new THREE.Mesh(
    beamGeo,
    new THREE.MeshBasicMaterial({ color: 0x8fd3ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  if (withBeam) pin.add(beam);

  return {
    pin,
    /** p: 0 → 1 aparición; now: reloj para las ondas. */
    update(p, now) {
      beam.scale.set(1, 1, Math.max(0.001, 1 - Math.pow(1 - p, 3)));
      beam.material.opacity = 0.75 * p;
      dot.material.opacity = p;
      rings.forEach((r, i) => {
        const c = (now / 1800 + i / rings.length) % 1;
        r.scale.setScalar(1 + c * 5);
        r.material.opacity = p * (1 - c) * 0.9;
      });
    },
  };
}

/** Posición en pantalla (px) de un objeto 3D, para pegarle una etiqueta HTML. */
export function toScreen(object, camera, out = new THREE.Vector3()) {
  object.getWorldPosition(out);
  out.project(camera);
  return { x: (out.x * 0.5 + 0.5) * innerWidth, y: (-out.y * 0.5 + 0.5) * innerHeight, z: out.z };
}
