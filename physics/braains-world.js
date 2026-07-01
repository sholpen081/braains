const planck = require('planck');
const { PHYSICS } = require('../shared/physics-config');

const { SCALE, TIMESTEP, VELOCITY_ITERS, POSITION_ITERS } = PHYSICS;

function pxToM(v) { return v / SCALE; }
function mToPx(v) { return v * SCALE; }

function centerFromTopLeft(x, y, w, h) {
  return planck.Vec2(pxToM(x + w / 2), pxToM(y + h / 2));
}

class BraainsWorld {
  constructor(mapData, itemDefs) {
    this.map = mapData;
    this.itemDefs = itemDefs;
    this.world = planck.World(planck.Vec2(0, 0));
    this.players = new Map();
    this.furniture = new Map();
    this.inputs = new Map();
    this.shotgunBoost = new Set();
    this._buildWalls();
    this._buildFurniture();
    this._setupPushContacts();
  }

  _buildWalls() {
    for (const w of this.map.walls) {
      if (w.w < 2 || w.h < 2) continue;
      const hw = pxToM(w.w / 2);
      const hh = pxToM(w.h / 2);
      if (hw < 0.01 || hh < 0.01) continue;
      const body = this.world.createBody({
        type: 'static',
        position: centerFromTopLeft(w.x, w.y, w.w, w.h),
      });
      body.createFixture(planck.Box(hw, hh), {
        friction: PHYSICS.WALL_FRICTION,
        restitution: PHYSICS.WALL_RESTITUTION,
      });
    }
  }

  _buildFurniture() {
    for (const f of this.map.furniture) {
      this._createFurnitureBody(f);
    }
  }

  _createFurnitureBody(f) {
    const hw = pxToM(f.w / 2);
    const hh = pxToM(f.h / 2);
    const body = this.world.createBody({
      type: 'dynamic',
      position: centerFromTopLeft(f.x, f.y, f.w, f.h),
      fixedRotation: true,
      linearDamping: 0.3,
      angularDamping: 0,
    });
    body.createFixture(planck.Box(hw, hh), {
      density: PHYSICS.FURNITURE_DENSITY,
      friction: PHYSICS.FURNITURE_FRICTION,
      restitution: 0,
    });
    body.setUserData({ type: 'furniture', id: f.id, w: f.w, h: f.h });
    this.furniture.set(f.id, body);
  }

  _setupPushContacts() {
    this.world.on('post-solve', (contact) => {
      try {
        const a = contact.getFixtureA().getBody();
        const b = contact.getFixtureB().getBody();
        const udA = a.getUserData();
        const udB = b.getUserData();
        if (!udA || !udB) return;

        let playerBody = null;
        let otherBody = null;
        if (udA.type === 'player' && udB.type === 'furniture') {
          playerBody = a; otherBody = b;
        } else if (udB.type === 'player' && udA.type === 'furniture') {
          playerBody = b; otherBody = a;
        } else return;

        const pdata = this.players.get(playerBody.getUserData().id);
        if (!pdata || pdata.role !== 'human') return;

        const pushMult = this._pushMult(pdata);
        if (pushMult <= 1.5) return;

        const vel = playerBody.getLinearVelocity();
        const speed = Math.hypot(vel.x, vel.y);
        if (speed < 0.05) return;

        otherBody.applyLinearImpulse(
          planck.Vec2(vel.x * (pushMult - 1) * otherBody.getMass() * 0.25, vel.y * (pushMult - 1) * otherBody.getMass() * 0.25),
          otherBody.getWorldCenter(),
          true
        );
      } catch (_) { /* ignore contact edge cases */ }
    });
  }

  _pushMult(playerData) {
    if (playerData.role !== 'human') return 0;
    const base = 1.5;
    const item = playerData.itemId && this.itemDefs[playerData.itemId];
    return item ? item.pushMult : base;
  }

  speedMps(playerData) {
    const size = Math.max(16, playerData.size || PHYSICS.BASE_SIZE);
    const sizeFactor = Math.pow(PHYSICS.BASE_SIZE / size, 0.65); // 2022 feel
    const roleBase = playerData.role === 'zombie' ? 6.76 : 5.746; // Increased by 30% from 5.2/4.42
    const itemMult = playerData.itemId && this.itemDefs[playerData.itemId] ? this.itemDefs[playerData.itemId].speedMult : 1;
    let pxPerFrame = roleBase * sizeFactor * itemMult;
    if (this.shotgunBoost.has(playerData.id)) pxPerFrame *= 2.2;
    return (pxPerFrame * PHYSICS.TICK_RATE) / SCALE;
  }

  _playerDensity(size) {
    return PHYSICS.PLAYER_DENSITY * Math.pow(PHYSICS.BASE_SIZE / Math.max(16, size || PHYSICS.BASE_SIZE), 0.5);
  }

  addPlayer(id, playerData) {
    const size = playerData.size || PHYSICS.BASE_SIZE;
    const r = pxToM(size / 2);
    const body = this.world.createBody({
      type: 'dynamic',
      position: centerFromTopLeft(playerData.x, playerData.y, size, size),
      fixedRotation: true,
      linearDamping: 0.4, // Reduced for smoother movement
      angularDamping: 0,
      bullet: false,
    });
    body.createFixture(planck.Circle(r), {
      density: this._playerDensity(size),
      friction: PHYSICS.PLAYER_FRICTION,
      restitution: PHYSICS.PLAYER_RESTITUTION,
    });
    body.setUserData({ type: 'player', id, size });
    this.players.set(id, body);
    this.inputs.set(id, { dx: 0, dy: 0 });
  }

  removePlayer(id) {
    const body = this.players.get(id);
    if (body) {
      this.world.destroyBody(body);
      this.players.delete(id);
      this.inputs.delete(id);
      this.shotgunBoost.delete(id);
    }
  }

  setInput(id, dx, dy) {
    if (!this.players.has(id)) return;
    this.inputs.set(id, { dx: dx || 0, dy: dy || 0 });
  }

  setShotgunBoost(id, active) {
    if (active) this.shotgunBoost.add(id);
    else this.shotgunBoost.delete(id);
  }

  resizePlayer(id, size) {
    const body = this.players.get(id);
    if (!body) return;
    body.setUserData({ ...body.getUserData(), size });
    body.destroyFixture(body.getFixtureList());
    body.createFixture(planck.Circle(pxToM(size / 2)), {
      density: this._playerDensity(size),
      friction: PHYSICS.PLAYER_FRICTION,
      restitution: PHYSICS.PLAYER_RESTITUTION,
    });
  }

  resetFurniture() {
    for (const f of this.map.furniture) {
      const body = this.furniture.get(f.id);
      if (!body) continue;
      f.x = f.ox; f.y = f.oy;
      body.setTransform(centerFromTopLeft(f.x, f.y, f.w, f.h), 0);
      body.setLinearVelocity(0, 0);
    }
  }

  applyShotgunBlast(shooterId, angle, players) {
    const shooter = players[shooterId];
    const body = this.players.get(shooterId);
    if (!shooter || !body) return;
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
      if (dist >= tsz || dot >= 600) continue;
      const targetBody = this.players.get(id);
      if (!targetBody) continue;
      targetBody.applyLinearImpulse(planck.Vec2(dx * 18, dy * 18), targetBody.getWorldCenter(), true);
    }
  }

  step(playerStates) {
    for (const [id, body] of this.players) {
      const pdata = playerStates[id];
      if (!pdata) continue;

      const input = this.inputs.get(id) || { dx: 0, dy: 0 };
      let { dx, dy } = input;
      const maxSpeed = this.speedMps(pdata);
      const vel = body.getLinearVelocity();

      if (dx === 0 && dy === 0) {
        body.setLinearVelocity(vel.x * PHYSICS.STOP_DAMPING, vel.y * PHYSICS.STOP_DAMPING);
        if (Math.hypot(vel.x, vel.y) < 0.08) body.setLinearVelocity(0, 0);
      } else {
        const len = Math.hypot(dx, dy) || 1;
        dx /= len; dy /= len;
        const targetVx = dx * maxSpeed;
        const targetVy = dy * maxSpeed;
        const mass = body.getMass();
        body.applyForce(
          planck.Vec2((targetVx - vel.x) * mass * PHYSICS.MOVE_ACCEL, (targetVy - vel.y) * mass * PHYSICS.MOVE_ACCEL),
          body.getWorldCenter(),
          true
        );
      }
    }

    this.world.step(TIMESTEP, VELOCITY_ITERS, POSITION_ITERS);

    for (const [id, body] of this.players) {
      const pdata = playerStates[id];
      if (!pdata) continue;
      const maxSpeed = this.speedMps(pdata);
      const vel = body.getLinearVelocity();
      const spd = Math.hypot(vel.x, vel.y);
      if (spd > maxSpeed) body.setLinearVelocity(vel.x / spd * maxSpeed, vel.y / spd * maxSpeed);
    }

    const out = { players: {}, furniture: [] };

    for (const [id, body] of this.players) {
      const ud = body.getUserData();
      const size = ud.size || 20;
      const pos = body.getPosition();
      let x = mToPx(pos.x) - size / 2;
      let y = mToPx(pos.y) - size / 2;
      x = Math.max(10, Math.min(this.map.W - size - 10, x));
      y = Math.max(10, Math.min(this.map.H - size - 10, y));
      if (Math.abs(x - (mToPx(pos.x) - size / 2)) > 0.5 || Math.abs(y - (mToPx(pos.y) - size / 2)) > 0.5) {
        body.setTransform(planck.Vec2(pxToM(x + size / 2), pxToM(y + size / 2)), 0);
        body.setLinearVelocity(0, 0);
      }
      out.players[id] = { x, y };
    }

    for (const f of this.map.furniture) {
      const body = this.furniture.get(f.id);
      if (!body) continue;
      const pos = body.getPosition();
      f.x = mToPx(pos.x) - f.w / 2;
      f.y = mToPx(pos.y) - f.h / 2;
      out.furniture.push({ id: f.id, x: f.x, y: f.y });
    }

    return out;
  }
}

module.exports = { BraainsWorld, pxToM, mToPx };
