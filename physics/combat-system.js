const { CollisionMath } = require('./collision-math');
const { PHYSICS } = require('../shared/physics-config');

const MELEE_DURATION = 6; // ~100 ms при 60 Hz
const MELEE_COOLDOWN_MS = 280;
const POTATO_RADIUS = 4;
const EXPLOSION_RADIUS = 50;

/** Спецификации оружия ближнего боя (сектор / Cone Trigger) */
const MELEE_WEAPONS = {
  stick: { range: 50, halfAngle: Math.PI / 8, knock: 20 },
  crowbar: { range: 65, halfAngle: Math.PI / 7, knock: 32 },
  swordfish: { range: 80, halfAngle: Math.PI / 8, knock: 48 },
};

class CombatSystem {
  constructor() {
    this.meleeZones = [];
    this.projectiles = [];
    this.meleeCooldown = new Map();
    this.explosions = [];
  }

  clear() {
    this.meleeZones = [];
    this.projectiles = [];
    this.explosions = [];
  }

  /** attack() — сектор 100 ms перед игроком */
  attack(ownerId, ox, oy, angle, itemId) {
    const spec = MELEE_WEAPONS[itemId];
    if (!spec) return false;
    const now = Date.now();
    const cd = this.meleeCooldown.get(ownerId) || 0;
    if (now - cd < MELEE_COOLDOWN_MS) return false;
    this.meleeCooldown.set(ownerId, now);
    this.meleeZones.push({
      ownerId,
      ox,
      oy,
      angle,
      range: spec.range,
      halfAngle: spec.halfAngle,
      knock: spec.knock,
      life: MELEE_DURATION,
      itemId,
    });
    return true;
  }

  /** fire() — снаряд-картошка с микро-хитбоксом */
  fire(ownerId, x, y, angle, speed = 10) {
    this.projectiles.push({
      ownerId,
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 100,
      radius: POTATO_RADIUS,
    });
    return true;
  }

  _explode(x, y, playerStates, map, applyKnock) {
    this.explosions.push({ x, y, radius: EXPLOSION_RADIUS, life: 8 });
    const hits = [];

    for (const id of Object.keys(playerStates)) {
      const t = playerStates[id];
      if (t.role !== 'zombie') continue;
      const tsz = t.size || PHYSICS.BASE_SIZE;
      const tx = t.x + tsz / 2;
      const ty = t.y + tsz / 2;
      const dx = tx - x;
      const dy = ty - y;
      const dist = Math.hypot(dx, dy);
      if (dist > EXPLOSION_RADIUS || dist < 0.001) continue;
      const force = (1 - dist / EXPLOSION_RADIUS) * 38;
      const kx = (dx / dist) * force;
      const ky = (dy / dist) * force;
      applyKnock(t, kx, ky, tsz);
      hits.push({ type: 'explosion', targetId: id, kx, ky });
    }

    for (const f of map.furniture) {
      const fcx = f.x + f.w / 2;
      const fcy = f.y + f.h / 2;
      const dx = fcx - x;
      const dy = fcy - y;
      const dist = Math.hypot(dx, dy);
      if (dist > EXPLOSION_RADIUS || dist < 0.001) continue;
      const push = (1 - dist / EXPLOSION_RADIUS) * 12;
      f.x += (dx / dist) * push;
      f.y += (dy / dist) * push;
    }

    return hits;
  }

  tick(playerStates, map, clampFn) {
    const hits = [];

    for (let i = this.meleeZones.length - 1; i >= 0; i--) {
      const zone = this.meleeZones[i];
      zone.life--;
      if (zone.life <= 0) {
        this.meleeZones.splice(i, 1);
        continue;
      }
      const attacker = playerStates[zone.ownerId];
      if (!attacker || attacker.role !== 'human') continue;

      for (const id of Object.keys(playerStates)) {
        if (id === zone.ownerId) continue;
        const t = playerStates[id];
        if (t.role !== 'zombie') continue;
        const tsz = t.size || PHYSICS.BASE_SIZE;
        const tx = t.x + tsz / 2;
        const ty = t.y + tsz / 2;
        if (!CollisionMath.pointInSector(tx, ty, zone.ox, zone.oy, zone.angle, zone.range, zone.halfAngle)) continue;
        const kx = Math.cos(zone.angle) * zone.knock;
        const ky = Math.sin(zone.angle) * zone.knock;
        t.x += kx;
        t.y += ky;
        clampFn(t, tsz);
        hits.push({ type: 'melee', targetId: id, attackerId: zone.ownerId, kx, ky, itemId: zone.itemId });
      }
    }

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const proj = this.projectiles[i];
      proj.x += proj.vx;
      proj.y += proj.vy;
      proj.life--;
      if (proj.life <= 0) {
        this.projectiles.splice(i, 1);
        continue;
      }

      let exploded = false;
      for (const wall of map.walls) {
        if (CollisionMath.circleAabb(proj.x, proj.y, proj.radius, wall.x, wall.y, wall.w, wall.h)) {
          exploded = true;
          break;
        }
      }
      if (!exploded) {
        for (const f of map.furniture) {
          if (CollisionMath.circleAabb(proj.x, proj.y, proj.radius, f.x, f.y, f.w, f.h)) {
            exploded = true;
            break;
          }
        }
      }
      if (!exploded) {
        for (const id of Object.keys(playerStates)) {
          if (id === proj.ownerId) continue;
          const t = playerStates[id];
          if (t.role !== 'zombie') continue;
          const tsz = t.size || PHYSICS.BASE_SIZE;
          const tx = t.x + tsz / 2;
          const ty = t.y + tsz / 2;
          if (CollisionMath.circleCircle(proj.x, proj.y, proj.radius, tx, ty, tsz / 2)) {
            exploded = true;
            break;
          }
        }
      }

      if (exploded) {
        hits.push(...this._explode(proj.x, proj.y, playerStates, map, (t, kx, ky, sz) => {
          t.x += kx;
          t.y += ky;
          clampFn(t, sz);
        }));
        this.projectiles.splice(i, 1);
      }
    }

    return hits;
  }

  getProjectilesSnapshot() {
    return this.projectiles.map((p) => ({ x: p.x, y: p.y, ownerId: p.ownerId }));
  }

  getActiveMelee() {
    return this.meleeZones.map((z) => ({
      ownerId: z.ownerId,
      angle: z.angle,
      itemId: z.itemId,
      range: z.range,
      halfAngle: z.halfAngle,
    }));
  }
}

module.exports = { CombatSystem, MELEE_WEAPONS, POTATO_RADIUS, EXPLOSION_RADIUS };
