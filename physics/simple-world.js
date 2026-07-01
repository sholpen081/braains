/**
 * Server-side physics world: circular hitboxes, AABB furniture, combat system.
 * Completely rewritten for stability, performance, and bug-free operation.
 */
const { buildMap } = require('../shared/map-data');
const { CollisionMath } = require('./collision-math');
const { CombatSystem } = require('./combat-system');
const { PHYSICS } = require('../shared/physics-config');

class SimpleWorld {
  constructor(mapData, itemDefs) {
    this.map = mapData || buildMap();
    this.itemDefs = itemDefs || {};
    this.players = new Map();
    this.inputs = new Map();
    this.shotgunBoost = new Set();
    this.lastAngles = new Map();
    this.spinning = new Set();
    this.combat = new CombatSystem();
    this.physicsSleep = false;
    this.infectCooldown = {};

    // ── MOVEMENT CONSTANTS ──
    // Base speed in px/sec, converted to units/tick
    this.ABSOLUTE_MAX_SPEED_PER_TICK = PHYSICS.BASE_SPEED / PHYSICS.TICK_RATE;

    // Acceleration: snappier response for better feel
    this.ACCEL_TIME = 0.06;   // WAS: 0.08
    this.SLIDE_TIME = 0.12;   // WAS: 0.15
  }

  _playerRadius(playerData) {
    // Return radius based on player size (40×40 body = radius 20)
    return (playerData.size || PHYSICS.BASE_SIZE) / 2;
  }

  _hitboxOffsetY() {
    // No offset - hitbox centered on character sprite
    return 0;
  }

  _pushMult(playerData) {
    if (playerData.role !== 'human') return 0;
    const item = playerData.itemId && this.itemDefs[playerData.itemId];
    return item ? item.pushMult : 1.5;
  }

  /**
   * Calculate target speed for a player based on stats (px/sec)
   */
  speedPx(playerData) {
    const score = playerData.money || 0;
    const clampedScore = Math.min(score, PHYSICS.SCORE_CAP);
    const scoreFactor = 1 + (clampedScore / PHYSICS.SCORE_CAP) * (PHYSICS.MAX_SPEED_MULTIPLIER - 1);
    const roleBase = PHYSICS.BASE_SPEED;
    const itemMult = playerData.itemId && this.itemDefs[playerData.itemId]
      ? this.itemDefs[playerData.itemId].speedMult : 1;

    const baseSize = PHYSICS.BASE_SIZE;
    const currentSize = playerData.size || baseSize;
    const sizeRatio = currentSize / baseSize;
    const sizePenalty = 1 / Math.sqrt(sizeRatio);

    let spd = (roleBase * scoreFactor * itemMult * sizePenalty);
    if (this.shotgunBoost.has(playerData.id)) spd *= 2.2;
    return spd / PHYSICS.TICK_RATE; // Convert to px/tick
  }

  addPlayer(id, playerData) {
    this.players.set(id, { x: playerData.x, y: playerData.y, vx: 0, vy: 0 });
    this.inputs.set(id, { dx: 0, dy: 0 });
    this.lastAngles.set(id, playerData.angle || 0);
  }

  removePlayer(id) {
    this.players.delete(id);
    this.inputs.delete(id);
    this.shotgunBoost.delete(id);
    this.lastAngles.delete(id);
    this.spinning.delete(id);
    this.combat.projectiles = this.combat.projectiles.filter((p) => p.ownerId !== id);
  }

  setInput(id, dx, dy, opts = {}) {
    if (!this.players.has(id)) return;
    this.inputs.set(id, { dx: dx || 0, dy: dy || 0 });
    if (opts.angle !== undefined) {
      const p = this.players.get(id);
      p.angle = opts.angle;
    }
    if (opts.isSpinning) this.spinning.add(id);
    else this.spinning.delete(id);
  }

  setShotgunBoost(id, active) {
    if (active) this.shotgunBoost.add(id);
    else this.shotgunBoost.delete(id);
  }

  setPhysicsSleep(asleep) {
    this.physicsSleep = !!asleep;
  }

  resizePlayer() {}

  resetFurniture() {
    for (const f of this.map.furniture) {
      f.x = f.ox;
      f.y = f.oy;
      f.vx = 0;
      f.vy = 0;
      f.angularVel = 0;
    }
    this.combat.clear();
  }

  removeWall(wallId) {
    const wallIndex = this.map.walls.findIndex(w => w.id === wallId);
    if (wallIndex !== -1) {
      this.map.walls.splice(wallIndex, 1);
      return true;
    }
    return false;
  }

  spawnMeleeAttack(shooterId, angle, itemId, playerStates) {
    const shooter = playerStates[shooterId];
    if (!shooter) return false;
    const sz = shooter.size || PHYSICS.BASE_SIZE;
    const ox = shooter.x + sz / 2;
    const oy = shooter.y + sz / 2;
    return this.combat.attack(shooterId, ox, oy, angle, itemId);
  }

  spawnProjectile(ownerId, x, y, angle) {
    return this.combat.fire(ownerId, x, y, angle);
  }

  applyShotgunBlast(shooterId, angle, players) {
    const shooter = players[shooterId];
    if (!shooter) return;
    const sz = shooter.size || PHYSICS.BASE_SIZE;
    const ox = shooter.x + sz / 2;
    const oy = shooter.y + sz / 2;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    for (const id of Object.keys(players)) {
      if (id === shooterId) continue;
      const t = players[id];
      const tsz = t.size || PHYSICS.BASE_SIZE;
      const tx = t.x + tsz / 2 - ox;
      const ty = t.y + tsz / 2 - oy;
      const dot = tx * dx + ty * dy;
      if (dot < 0) continue;
      const dist = Math.hypot(tx - dx * dot, ty - dy * dot);
      if (dist < tsz && dot < 600) {
        t.x += dx * 40;
        t.y += dy * 40;
        this._hardBoundaryClamp(t, tsz);
      }
    }
  }

  checkInfections(playerStates) {
    const events = [];
    const now = Date.now();
    for (const zid of Object.keys(playerStates)) {
      const z = playerStates[zid];
      if (z.role !== 'zombie') continue;
      const zr = this._playerRadius(z) + 3; // +3px infection leeway
      const zcx = z.x + zr;
      const zcy = z.y + zr;
      for (const hid of Object.keys(playerStates)) {
        if (hid === zid) continue;
        const h = playerStates[hid];
        if (h.role !== 'human' || h.pillActive) continue;
        const hr = this._playerRadius(h) + 3; // +3px infection leeway
        const hcx = h.x + hr;
        const hcy = h.y + hr;
        if (!CollisionMath.circleCircle(zcx, zcy, zr, hcx, hcy, hr)) continue;
        const key = `${zid}:${hid}`;
        if (this.infectCooldown[key] && now - this.infectCooldown[key] < 300) continue;
        this.infectCooldown[key] = now;
        events.push({ zombieId: zid, humanId: hid });
      }
    }
    return events;
  }

  _blockedCircle(cx, cy, r, ignoreFurId) {
    for (const wall of this.map.walls) {
      if (CollisionMath.circleAabb(cx, cy, r, wall.x, wall.y, wall.w, wall.h)) return true;
    }
    for (const f of this.map.furniture) {
      if (f.id === ignoreFurId) continue;
      if (CollisionMath.circleAabb(cx, cy, r, f.x, f.y, f.w, f.h)) return true;
    }
    return false;
  }

  _blocked(x, y, w, h, ignoreFurId) {
    for (const wall of this.map.walls) {
      if (CollisionMath.aabbOverlap(x, y, w, h, wall.x, wall.y, wall.w, wall.h)) return true;
    }
    for (const f of this.map.furniture) {
      if (f.id === ignoreFurId) continue;
      if (CollisionMath.aabbOverlap(x, y, w, h, f.x, f.y, f.w, f.h)) return true;
    }
    return false;
  }

  /**
   * Hard boundary clamp — authoritative world limits
   */
  _hardBoundaryClamp(p, sz) {
    const s = sz || p.size || PHYSICS.BASE_SIZE;
    const MIN_X = 10;
    const MIN_Y = 10;
    const MAX_X = PHYSICS.MAP_WIDTH_PX - s - 10;
    const MAX_Y = PHYSICS.MAP_HEIGHT_PX - s - 10;

    if (p.x < MIN_X) {
      p.x = MIN_X;
      if (p.vx !== undefined) p.vx = 0;
    } else if (p.x > MAX_X) {
      p.x = MAX_X;
      if (p.vx !== undefined) p.vx = 0;
    }

    if (p.y < MIN_Y) {
      p.y = MIN_Y;
      if (p.vy !== undefined) p.vy = 0;
    } else if (p.y > MAX_Y) {
      p.y = MAX_Y;
      if (p.vy !== undefined) p.vy = 0;
    }
  }

  /**
   * Single-step wall collision resolution using circle-rectangle collision
   * NO while loops, NO recursion — purely arithmetic
   */
  _resolveWallCollision(state, nextX, nextY, radius) {
    const offset = this._hitboxOffsetY();
    const hitboxY = nextY + offset;

    let resolvedX = nextX;
    let resolvedY = nextY;
    let hitX = false;
    let hitY = false;
    let normalX = 0;
    let normalY = 0;

    for (const wall of this.map.walls) {
      // Circle-rectangle collision detection
      // Find closest point on rectangle to circle center
      const closestX = Math.max(wall.x, Math.min(resolvedX, wall.x + wall.w));
      const closestY = Math.max(wall.y, Math.min(hitboxY, wall.y + wall.h));

      // Calculate distance from circle center to closest point
      const distanceX = resolvedX - closestX;
      const distanceY = hitboxY - closestY;
      const distanceSquared = distanceX * distanceX + distanceY * distanceY;

      // Check if collision occurs (distance < radius)
      if (distanceSquared < radius * radius) {
        const distance = Math.sqrt(distanceSquared);

        // Calculate penetration depth
        const penetration = radius - distance;

        // Only resolve if penetration exceeds allowance (softer collision)
        const OVERLAP_ALLOWANCE = 0;
        if (penetration > OVERLAP_ALLOWANCE) {
          // Normalize collision normal
          normalX = distanceX / distance;
          normalY = distanceY / distance;

          // Handle edge case where center is exactly on rectangle edge
          if (distance === 0) {
            // Push in direction of least overlap
            const overlapLeft = resolvedX - wall.x;
            const overlapRight = (wall.x + wall.w) - resolvedX;
            const overlapTop = hitboxY - wall.y;
            const overlapBottom = (wall.y + wall.h) - hitboxY;

            const minOverlapX = Math.min(overlapLeft, overlapRight);
            const minOverlapY = Math.min(overlapTop, overlapBottom);

            if (minOverlapX < minOverlapY) {
              normalX = overlapLeft < overlapRight ? -1 : 1;
              normalY = 0;
              hitX = true;
            } else {
              normalX = 0;
              normalY = overlapTop < overlapBottom ? -1 : 1;
              hitY = true;
            }
          } else {
            // Determine which axis was hit based on normal
            hitX = Math.abs(normalX) > Math.abs(normalY);
            hitY = Math.abs(normalY) > Math.abs(normalX);
          }

          // Push player out along normal (adjust for hitbox offset)
          resolvedX += normalX * penetration;
          resolvedY += normalY * penetration;
        }
      }
    }

    return { x: resolvedX, y: resolvedY, hitX, hitY, normalX, normalY };
  }

  _tryPushFurniture(f, dx, dy, pushMult, extra = 0) {
    if (this.physicsSleep) return false;
    const step = pushMult * 2.8 + extra;
    const moves = [
      { x: f.x + dx * step, y: f.y + dy * step },
      { x: f.x + dx * step, y: f.y },
      { x: f.x, y: f.y + dy * step },
    ];
    for (const m of moves) {
      if (!this._blocked(m.x, m.y, f.w, f.h, f.id)) {
        f.x = m.x;
        f.y = m.y;
        return true;
      }
    }
    return false;
  }

  _applySpinPush(state, angle, pushF) {
    if (this.physicsSleep || pushF <= 0 || state.role !== 'human') return;
    const id = state.id;
    const prev = this.lastAngles.get(id) ?? angle;
    let delta = angle - prev;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    this.lastAngles.set(id, angle);
    if (Math.abs(delta) < 0.03 && !this.spinning.has(id)) return;

    const sz = state.size || PHYSICS.BASE_SIZE;
    const cx = state.x + sz / 2;
    const cy = state.y + sz / 2;
    const r = this._playerRadius(state) + 8;
    const spinForce = (Math.abs(delta) + (this.spinning.has(id) ? 1.2 : 0)) * pushF * 16;

    for (const f of this.map.furniture) {
      if (!CollisionMath.circleAabb(cx, cy, r, f.x, f.y, f.w, f.h)) continue;
      const fcx = f.x + f.w / 2;
      const fcy = f.y + f.h / 2;
      const toF = Math.atan2(fcy - cy, fcx - cx);
      const tangent = toF + (delta >= 0 ? Math.PI / 2 : -Math.PI / 2);
      this._tryPushFurniture(f, Math.cos(tangent), Math.sin(tangent), pushF, spinForce);
      f.angularVel = (f.angularVel || 0) + CollisionMath.torqueFromContact(
        Math.cos(tangent) * spinForce,
        Math.sin(tangent) * spinForce,
        fcx - cx,
        fcy - cy
      ) * 0.02;
    }
  }

  _resolvePlayerPushes(states, moverId, moverX, moverY, msz) {
    for (const id of Object.keys(states)) {
      if (id === moverId) continue;
      const other = states[id];
      const osz = other.size || PHYSICS.BASE_SIZE;
      if (!CollisionMath.aabbOverlap(moverX, moverY, msz, msz, other.x, other.y, osz, osz)) continue;
      const mcx = moverX + msz / 2;
      const mcy = moverY + msz / 2;
      const ocx = other.x + osz / 2;
      const ocy = other.y + osz / 2;
      let dx = ocx - mcx;
      let dy = ocy - mcy;
      const dist = Math.hypot(dx, dy) || 0.001;
      const minDist = (msz + osz) / 2;
      const overlap = minDist - dist + 0.5;
      if (overlap <= 0) continue;
      dx /= dist;
      dy /= dist;
      other.x += dx * (overlap * 0.8 / (osz / PHYSICS.BASE_SIZE));
      other.y += dy * (overlap * 0.8 / (osz / PHYSICS.BASE_SIZE));
      this._hardBoundaryClamp(other, osz);
    }
  }

  /**
   * Cap velocity magnitude to maximum
   */
  _capVelocity(vx, vy, maxSpeed) {
    const speed = Math.hypot(vx, vy);
    if (speed <= maxSpeed) return { vx, vy };
    const scale = maxSpeed / speed;
    return { vx: vx * scale, vy: vy * scale };
  }

  _moveOne(id, state, allStates) {
    const sz = state.size || PHYSICS.BASE_SIZE;
    state.id = id;
    const input = this.inputs.get(id) || { dx: 0, dy: 0 };
    let { dx, dy } = input;
    const pushF = state.role === 'human' ? this._pushMult(state) : 0;
    const angle = state.angle || 0;

    // Initialize velocity
    if (typeof state.vx !== 'number') state.vx = 0;
    if (typeof state.vy !== 'number') state.vy = 0;

    this._applySpinPush(state, angle, pushF);

    // ── STEP 1: Calculate target speed ──
    const targetSpeed = this.speedPx(state);
    const dt = 1 / PHYSICS.TICK_RATE;
    const inputActive = dx !== 0 || dy !== 0;

    if (inputActive) {
      // KEYS PRESSED: Snappy acceleration toward input direction
      const len = Math.hypot(dx, dy) || 1;
      dx /= len;
      dy /= len;
      const targetVx = dx * targetSpeed;
      const targetVy = dy * targetSpeed;
      const accelRate = 1 - Math.exp(-dt / this.ACCEL_TIME);
      state.vx += (targetVx - state.vx) * accelRate;
      state.vy += (targetVy - state.vy) * accelRate;
    } else {
      // KEYS RELEASED: Smooth slide to stop
      const slideRate = 1 - Math.exp(-dt / this.SLIDE_TIME);
      state.vx *= (1 - slideRate);
      state.vy *= (1 - slideRate);
      if (Math.abs(state.vx) < 0.1) state.vx = 0;
      if (Math.abs(state.vy) < 0.1) state.vy = 0;
    }

    // ── STEP 2: Hard velocity cap ──
    const effectiveMax = Math.min(targetSpeed, this.ABSOLUTE_MAX_SPEED_PER_TICK);
    const capped = this._capVelocity(state.vx, state.vy, effectiveMax);
    state.vx = capped.vx;
    state.vy = capped.vy;

    // ── STEP 3: Calculate next position ──
    let nextX = state.x + state.vx;
    let nextY = state.y + state.vy;

    // ── STEP 4: Single-step wall collision resolution ──
    const r = this._playerRadius(state);
    const resolved = this._resolveWallCollision(state, nextX + r, nextY + r, r);

    // Normal-component-only velocity zeroing for smooth wall sliding
    if (resolved.hitX || resolved.hitY) {
      const dot = state.vx * resolved.normalX + state.vy * resolved.normalY;
      if (dot < 0) {
        state.vx -= dot * resolved.normalX;
        state.vy -= dot * resolved.normalY;
      }
    }

    state.x = resolved.x - r;
    state.y = resolved.y - r;

    // ── STEP 5: Furniture collision ──
    if (!this.physicsSleep) {
      const cx = state.x + r;
      const cy = state.y + r;
      for (const f of this.map.furniture) {
        const resolve = CollisionMath.circleAabbMtvResolve(cx, cy, r, f.x, f.y, f.w, f.h);
        if (resolve) {
          if (state.role === 'human' && pushF > 0) {
            this._tryPushFurniture(f, resolve.nx, resolve.ny, pushF);
          }
        }
      }
    }

    // ── STEP 6: Boundary clamp ──
    this._hardBoundaryClamp(state, sz);

    // ── STEP 7: Player-to-player pushes ──
    this._resolvePlayerPushes(allStates, id, state.x, state.y, sz);
    this._hardBoundaryClamp(state, sz);
  }

  step(playerStates) {
    if (!this.physicsSleep) {
      const order = Object.keys(playerStates);
      for (const id of order) {
        if (playerStates[id]) this._moveOne(id, playerStates[id], playerStates);
      }
    }

    const hits = this.combat.tick(playerStates, this.map, (p, sz) => this._hardBoundaryClamp(p, sz));
    const infections = this.checkInfections(playerStates);
    const furniture = this.map.furniture.map((f) => ({ id: f.id, x: f.x, y: f.y }));
    const out = {
      players: {},
      furniture,
      hits,
      infections,
      projectiles: this.combat.getProjectilesSnapshot(),
    };
    for (const id of Object.keys(playerStates)) {
      const p = playerStates[id];
      if (p) out.players[id] = { x: p.x, y: p.y, angle: p.angle };
    }
    return out;
  }
}

module.exports = { SimpleWorld };