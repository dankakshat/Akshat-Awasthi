/**
 * Off-main-thread Web Worker baking a 1024x1024 alpine float heightmap
 * plus derived high-resolution tangent-space normal map, slope mask, and
 * wind-sculpted sastrugi micro-detail so fine ridges come from normals,
 * not triangle count.
 */

interface TerrainBakeRequest {
  size: number;
  worldSize: number;
  centerZ: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function ridgedFbm(x: number, z: number, octaves = 6): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let weight = 1;
  for (let i = 0; i < octaves; i++) {
    const n = valueNoise2(x * freq, z * freq) * 2 - 1;
    let signal = 1.0 - Math.abs(n);
    signal = signal * signal * weight;
    weight = clamp(signal * 1.75, 0, 1);
    sum += signal * amp;
    freq *= 2.08;
    amp *= 0.48;
  }
  return sum;
}

/**
 * Must stay synchronized with sampleAlpineHeight in TerrainSystem.ts.
 */
function sampleHeight(x: number, z: number): number {
  const distFromCenter = Math.hypot(x, z);
  const iglooPad = Math.exp(-(distFromCenter * distFromCenter) / 36.0);
  const ridgeMask = smoothstep(5.2, 28.0, distFromCenter);
  const backMountainWall = z < -6 ? smoothstep(6, 44, -z) * 14.5 : 0;

  const ridge = ridgedFbm(x * 0.042 + 12.4, z * 0.042 - 7.1, 6) * 15.0 * ridgeMask;
  const foregroundDrift =
    (valueNoise2(x * 0.14 + 3.1, z * 0.14 + 9.2) - 0.5) * 1.15 * (1 - iglooPad * 0.85);

  const leftFlank = x < -7 ? smoothstep(7, 36, -x) * 8.5 : 0;
  const rightFlank = x > 8 ? smoothstep(8, 38, x) * 7.2 : 0;

  // Fine anisotropic wind-sculpted sastrugi ripples (aligned with prevailing wind ~(+0.85, 0, +0.52))
  const wx = x * 0.85 + z * 0.52;
  const wz = -x * 0.52 + z * 0.85;
  const sastrugi =
    (Math.sin(wz * 0.9 + valueNoise2(wx * 0.22, wz * 0.18) * 3.8) * 0.5 + 0.5) *
    0.16 *
    (1 - iglooPad * 0.65);

  // Subtle snow mound skirt around igloo perimeter for grounded contact
  const skirt = Math.exp(-Math.pow((distFromCenter - 2.95) / 0.85, 2)) * 0.22;

  return (
    (ridge + backMountainWall * 0.65 + leftFlank + rightFlank) * (1 - iglooPad) +
    foregroundDrift +
    sastrugi +
    skirt
  );
}

self.onmessage = (e: MessageEvent<TerrainBakeRequest>) => {
  const size = e.data.size || 1024;
  const worldSize = e.data.worldSize || 190;
  const centerZ = e.data.centerZ ?? -24;

  const heightData = new Float32Array(size * size);
  const half = worldSize * 0.5;
  const step = worldSize / (size - 1);

  for (let py = 0; py < size; py++) {
    const z = centerZ - half + py * step;
    for (let px = 0; px < size; px++) {
      const x = -half + px * step;
      heightData[py * size + px] = sampleHeight(x, z);
    }
  }

  // Derive high-res tangent-space normal + slope + wind-packed variation (RGBA8)
  const normalData = new Uint8Array(size * size * 4);
  // R, G, B = normal, A = cavity/occlusion approximation
  for (let py = 0; py < size; py++) {
    const py0 = py > 0 ? py - 1 : 0;
    const py1 = py < size - 1 ? py + 1 : size - 1;
    for (let px = 0; px < size; px++) {
      const px0 = px > 0 ? px - 1 : 0;
      const px1 = px < size - 1 ? px + 1 : size - 1;

      const hL = heightData[py * size + px0];
      const hR = heightData[py * size + px1];
      const hD = heightData[py0 * size + px];
      const hU = heightData[py1 * size + px];
      const hC = heightData[py * size + px];

      const dx = (hR - hL) / ((px1 - px0) * step);
      const dz = (hU - hD) / ((py1 - py0) * step);

      // Plane is rotated -PI/2 around X so world +Y is tangent +Z, world +Z is tangent -Y
      let nx = -dx;
      let ny = -dz;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      // Cheap local curvature AO: valleys darker than crests
      const avg = (hL + hR + hD + hU) * 0.25;
      const cavity = clamp(0.86 + (hC - avg) * 1.45, 0.45, 1.0);

      const p4 = (py * size + px) * 4;
      normalData[p4] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[p4 + 1] = Math.round((-ny * 0.5 + 0.5) * 255);
      normalData[p4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[p4 + 3] = Math.round(cavity * 255);
    }
  }

  (self as unknown as Worker).postMessage(
    { size, worldSize, centerZ, heightData, normalData },
    [heightData.buffer, normalData.buffer]
  );
};
