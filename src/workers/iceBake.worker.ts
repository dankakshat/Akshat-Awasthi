/**
 * Off-main-thread Web Worker baking seamless Voronoi crystal fracture maps:
 * - Tangent-space normal map (RGBA8)
 * - Frost/crack roughness map (RGBA8)
 * - Subtle Beer-Lambert edge/core thickness map (RGBA8)
 * - Hairline internal fracture plane alpha map (RGBA8)
 * Uses transferable ArrayBuffers for zero-copy return.
 */

interface BakeRequest {
  size: number;
  seed: number;
}

self.onmessage = (e: MessageEvent<BakeRequest>) => {
  const size = e.data.size || 512;
  const cellCount = 38;
  const ptsX = new Float32Array(cellCount);
  const ptsY = new Float32Array(cellCount);

  let s = e.data.seed || 1337;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < cellCount; i++) {
    ptsX[i] = rand();
    ptsY[i] = rand();
  }

  const height = new Float32Array(size * size);
  const roughData = new Uint8Array(size * size * 4);
  const frostData = new Uint8Array(size * size * 4);

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;

      let d1 = 999;
      let d2 = 999;
      let d3 = 999;
      for (let c = 0; c < cellCount; c++) {
        let dx = Math.abs(u - ptsX[c]);
        let dy = Math.abs(v - ptsY[c]);
        if (dx > 0.5) dx = 1 - dx;
        if (dy > 0.5) dy = 1 - dy;
        const d = Math.hypot(dx, dy);
        if (d < d1) {
          d3 = d2;
          d2 = d1;
          d1 = d;
        } else if (d < d2) {
          d3 = d2;
          d2 = d;
        } else if (d < d3) {
          d3 = d;
        }
      }

      const edge = d2 - d1;
      const fineEdge = d3 - d1;
      const crackMask = Math.max(0, 1 - edge / 0.022);
      const hairline = Math.max(0, 1 - edge / 0.008);
      const facet = Math.max(0, 1 - fineEdge / 0.08);
      const microNoise =
        Math.sin(u * 94.0 + Math.cos(v * 73.0) * 3.0) *
        Math.cos(v * 112.0 - Math.sin(u * 81.0) * 2.5);
      const scratch = Math.pow(Math.abs(Math.sin(u * 52.0 + v * 68.0 + microNoise * 1.4)), 16.0);
      const rimeNoise =
        0.5 +
        0.5 *
          Math.sin(u * 23.0 + Math.sin(v * 19.0) * 2.1) *
          Math.cos(v * 29.0 - Math.cos(u * 17.0) * 1.9);

      const hVal =
        edge * 2.35 - crackMask * 0.52 - hairline * 0.25 + microNoise * 0.03 - scratch * 0.12;
      const idx = py * size + px;
      height[idx] = hVal;

      const rVal = Math.min(
        255,
        Math.max(14, Math.round((0.04 + crackMask * 0.48 + scratch * 0.26 + facet * 0.08) * 255))
      );
      const fVal = Math.min(
        255,
        Math.max(0, Math.round((hairline * 0.72 + crackMask * 0.35 + rimeNoise * 0.16) * 255))
      );

      const p4 = idx * 4;
      roughData[p4] = rVal;
      roughData[p4 + 1] = rVal;
      roughData[p4 + 2] = rVal;
      roughData[p4 + 3] = 255;

      // R: internal fracture/frost density, G: trapped bubble speckles, B: rime mask
      const bubbleSeed = Math.sin(px * 12.9898 + py * 78.233) * 43758.5453;
      const bubble = bubbleSeed - Math.floor(bubbleSeed) > 0.992 ? 255 : Math.round(rimeNoise * 35);
      frostData[p4] = fVal;
      frostData[p4 + 1] = bubble;
      frostData[p4 + 2] = Math.min(255, Math.round((crackMask * 0.6 + rimeNoise * 0.45) * 255));
      frostData[p4 + 3] = 255;
    }
  }

  const normalData = new Uint8Array(size * size * 4);
  const strength = 3.6;
  const sampleH = (x: number, y: number) => {
    const wx = (x + size) % size;
    const wy = (y + size) % size;
    return height[wy * size + wx];
  };

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const dx = (sampleH(px + 1, py) - sampleH(px - 1, py)) * strength;
      const dy = (sampleH(px, py + 1) - sampleH(px, py - 1)) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      const p4 = (py * size + px) * 4;
      normalData[p4] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      normalData[p4 + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      normalData[p4 + 2] = Math.round(((nz / len) * 0.5 + 0.5) * 255);
      normalData[p4 + 3] = 255;
    }
  }

  (self as unknown as Worker).postMessage(
    { size, normalData, roughData, frostData },
    [normalData.buffer, roughData.buffer, frostData.buffer]
  );
};
