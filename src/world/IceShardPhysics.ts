import * as THREE from 'three';

interface ShardSlot {
  active: boolean;
  age: number;
  body: unknown; // RAPIER.RigidBody
}

const MAX_SHARDS = 72;

/**
 * Lazy-loaded Rapier3D ice shard physics burst (feature-flagged, ultra/high only).
 * Triggered when closing a crystal slab inspection without delaying camera transitions.
 * Pooled bodies capped at MAX_SHARDS, auto-sleeping after 3 s.
 */
export class IceShardPhysics {
  public readonly group = new THREE.Group();
  private readonly instanced: THREE.InstancedMesh;
  private readonly slots: ShardSlot[] = [];
  private rapier: typeof import('@dimforge/rapier3d-compat') | null = null;
  private world: import('@dimforge/rapier3d-compat').World | null = null;
  private loading = false;
  private enabled = false;
  private cursor = 0;
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    const geo = new THREE.OctahedronGeometry(0.11, 0);
    // Elongate slightly into sharp crystal shards
    geo.scale(0.65, 1.45, 0.45);
    const mat = new THREE.MeshPhysicalMaterial({
      color: '#dce9f7',
      roughness: 0.16,
      metalness: 0.05,
      transparent: true,
      opacity: 0.78,
      ior: 1.31,
      envMapIntensity: 1.6,
    });

    this.instanced = new THREE.InstancedMesh(geo, mat, MAX_SHARDS);
    this.instanced.frustumCulled = false;
    this.tmpMat.makeScale(0, 0, 0);
    for (let i = 0; i < MAX_SHARDS; i++) {
      this.instanced.setMatrixAt(i, this.tmpMat);
      this.slots.push({ active: false, age: 0, body: null });
    }
    this.instanced.instanceMatrix.needsUpdate = true;
    this.group.add(this.instanced);
    scene.add(this.group);
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.group.visible = enabled;
    if (enabled && !this.rapier && !this.loading) {
      this.loading = true;
      void import('@dimforge/rapier3d-compat')
        .then(async (R) => {
          await R.init();
          this.rapier = R;
          this.world = new R.World({ x: 0, y: -9.81 * 0.55, z: 0 });
        })
        .catch(() => {
          this.loading = false;
        });
    }
  }

  public spawnBurst(origin: THREE.Vector3, count = 16): void {
    if (!this.enabled || !this.rapier || !this.world) return;
    const R = this.rapier;
    const w = this.world;

    for (let i = 0; i < count; i++) {
      const idx = this.cursor;
      this.cursor = (this.cursor + 1) % MAX_SHARDS;
      const slot = this.slots[idx];

      if (slot.body) {
        w.removeRigidBody(slot.body as import('@dimforge/rapier3d-compat').RigidBody);
      }

      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const spread = 0.65 + Math.random() * 0.9;
      const rx = origin.x + Math.cos(angle) * spread;
      const ry = origin.y + (Math.random() - 0.3) * 1.4;
      const rz = origin.z + Math.sin(angle) * spread * 0.65;

      const bodyDesc = R.RigidBodyDesc.dynamic()
        .setTranslation(rx, ry, rz)
        .setLinvel(
          Math.cos(angle) * (1.4 + Math.random() * 2.2),
          1.2 + Math.random() * 2.4,
          Math.sin(angle) * (1.1 + Math.random() * 1.8)
        )
        .setAngvel({
          x: (Math.random() - 0.5) * 9,
          y: (Math.random() - 0.5) * 9,
          z: (Math.random() - 0.5) * 9,
        })
        .setLinearDamping(0.25)
        .setAngularDamping(0.2);

      const body = w.createRigidBody(bodyDesc);
      const colDesc = R.ColliderDesc.cuboid(0.06, 0.12, 0.04)
        .setRestitution(0.3)
        .setFriction(0.6);
      w.createCollider(colDesc, body);

      slot.active = true;
      slot.age = 0;
      slot.body = body;
    }
  }

  public update(delta: number): void {
    if (!this.enabled || !this.world || !this.rapier) return;

    let anyActive = false;
    for (let i = 0; i < MAX_SHARDS; i++) {
      if (this.slots[i].active) {
        anyActive = true;
        break;
      }
    }
    if (!anyActive) return;

    this.world.timestep = Math.min(delta, 0.033);
    this.world.step();

    let dirty = false;
    for (let i = 0; i < MAX_SHARDS; i++) {
      const slot = this.slots[i];
      if (!slot.active || !slot.body) continue;

      slot.age += delta;
      if (slot.age >= 3.0) {
        this.world.removeRigidBody(slot.body as import('@dimforge/rapier3d-compat').RigidBody);
        slot.body = null;
        slot.active = false;
        this.tmpMat.makeScale(0, 0, 0);
        this.instanced.setMatrixAt(i, this.tmpMat);
        dirty = true;
        continue;
      }

      const b = slot.body as import('@dimforge/rapier3d-compat').RigidBody;
      const t = b.translation();
      const r = b.rotation();
      const fade = slot.age > 2.2 ? Math.max(0, 1 - (slot.age - 2.2) / 0.8) : 1;
      const s = (0.65 + (i % 4) * 0.18) * fade;
      this.tmpPos.set(t.x, t.y, t.z);
      this.tmpQuat.set(r.x, r.y, r.z, r.w);
      this.tmpScale.setScalar(s);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.instanced.setMatrixAt(i, this.tmpMat);
      dirty = true;
    }

    if (dirty) this.instanced.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.instanced.geometry.dispose();
    (this.instanced.material as THREE.Material).dispose();
    if (this.world) {
      this.world.free();
      this.world = null;
    }
  }
}
