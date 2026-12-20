/**
 * Frame-rate independent damping, critically/under-damped springs,
 * and fast CPU noise utilities for physically believable motion.
 */

export function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Second-order mass-spring-damper (analytic semi-implicit Euler clamped to stable substeps).
 * omega: natural frequency (rad/s). zeta: damping ratio (1 = critically damped, <1 = overshoot).
 */
export class Spring1D {
  public value: number;
  public velocity = 0;

  constructor(initial = 0) {
    this.value = initial;
  }

  public reset(val: number): void {
    this.value = val;
    this.velocity = 0;
  }

  public step(target: number, omega: number, zeta: number, dt: number): number {
    // Substep if dt is large so high-omega springs never explode
    const maxSub = 0.016;
    let remaining = Math.min(dt, 0.1);
    while (remaining > 0) {
      const h = remaining > maxSub ? maxSub : remaining;
      const force = omega * omega * (target - this.value) - 2 * zeta * omega * this.velocity;
      this.velocity += force * h;
      this.value += this.velocity * h;
      remaining -= h;
    }
    return this.value;
  }
}

export class Spring3D {
  public x: number;
  public y: number;
  public z: number;
  public vx = 0;
  public vy = 0;
  public vz = 0;

  constructor(x = 0, y = 0, z = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }

  public reset(x: number, y: number, z: number): void {
    this.x = x;
    this.y = y;
    this.z = z;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
  }

  public step(
    tx: number,
    ty: number,
    tz: number,
    omega: number,
    zeta: number,
    dt: number
  ): void {
    const w2 = omega * omega;
    const c = 2 * zeta * omega;
    const maxSub = 0.016;
    let remaining = Math.min(dt, 0.1);
    while (remaining > 0) {
      const h = remaining > maxSub ? maxSub : remaining;
      const ax = w2 * (tx - this.x) - c * this.vx;
      const ay = w2 * (ty - this.y) - c * this.vy;
      const az = w2 * (tz - this.z) - c * this.vz;
      this.vx += ax * h;
      this.vy += ay * h;
      this.vz += az * h;
      this.x += this.vx * h;
      this.y += this.vy * h;
      this.z += this.vz * h;
      remaining -= h;
    }
  }
}

// Fast deterministic 1D gradient noise for decorrelated handheld camera channels
function gradHash1(i: number, seed: number): number {
  let n = Math.imul(i, 374761393) + Math.imul(seed, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return (((n ^ (n >>> 16)) >>> 0) / 4294967295) * 2 - 1;
}

export function noise1D(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10); // quintic smoothstep
  const g0 = gradHash1(i, seed) * f;
  const g1 = gradHash1(i + 1, seed) * (f - 1);
  return g0 + (g1 - g0) * u;
}

/**
 * Band-limited 1/f noise (~0.6 - 2.4 Hz when t is elapsed seconds).
 */
export function handheldNoise(t: number, seed: number): number {
  return (
    noise1D(t * 0.65, seed) * 0.56 +
    noise1D(t * 1.25, seed + 17) * 0.29 +
    noise1D(t * 2.35, seed + 41) * 0.15
  );
}

/**
 * Tileable 64x64 blue-noise-like interleaved gradient texture generator
 * for dithering, volumetric raymarch jitter, and motion blur jitter.
 */
export function createBlueNoiseBytes(size = 64): Uint8Array {
  // Void-and-cluster approximation using R2 low-discrepancy + interleaved gradient noise
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const ign = (52.9829189 * ((0.06711056 * x + 0.00583715 * y) % 1)) % 1;
      const r2x = (x * 0.7548776662 + y * 0.5698402909) % 1;
      const r2y = (x * 0.4317541736 + y * 0.8920562135) % 1;
      const v0 = Math.floor(ign * 255);
      const v1 = Math.floor(r2x * 255);
      const v2 = Math.floor(r2y * 255);
      data[idx] = v0;
      data[idx + 1] = v1;
      data[idx + 2] = v2;
      data[idx + 3] = 255;
    }
  }
  return data;
}
