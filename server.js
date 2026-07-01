const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs').promises;
const { buildMap } = require('./shared/map-data');
const { SimpleWorld } = require('./physics/simple-world');
const { GameLoopManager, STATES } = require('./physics/game-loop-manager');
const { PHYSICS } = require('./shared/physics-config');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));
app.use('/assets', express.static(path.join(__dirname, 'legacy', 'assets')));
app.use('/shared', express.static(path.join(__dirname, 'shared')));

// Round Configuration (Braains.io exact timing)
const MIN_PLAYERS   = 1;   // Minimum players to start round (lowered for testing)
const STARTING_TIME = 80;  // Countdown before infection starts (seconds)
const ROUND_DURATION = 70; // Time for zombies to infect all humans (seconds)
const ROUND_OVER_TIME = 20; // Cooldown before round restart (seconds)

// ═══════════════════════════════════════════════════════════════
// REGIONAL ROOM DEFINITIONS
// Only 4 Core rooms (one per region) are initialized at startup.
// Backup rooms are created dynamically when Core rooms hit capacity.
// pingMs is dynamically calculated with jitter for realistic display.
// ═══════════════════════════════════════════════════════════════
const CORE_REGIONAL_ROOMS = [
  // Europe - Core room only
  { id: 'eu-advanced-1',  label: 'Advanced EU 1',  region: 'EU',     tier: 'advanced' },
  // USA - Core room only
  { id: 'us-advanced-1',  label: 'Advanced USA 1', region: 'USA',    tier: 'advanced' },
  // Brazil - Core room only
  { id: 'br-advanced-1',  label: 'Advanced BR 1',  region: 'Brazil', tier: 'advanced' },
  // Asia - Core room only
  { id: 'as-advanced-1',  label: 'Advanced AS 1',  region: 'Asia',   tier: 'advanced' },
];

// Backup room templates (created dynamically when Core rooms are full)
const BACKUP_ROOM_TEMPLATES = [
  { id: 'eu-normal-1',    label: 'Normal EU 1',    region: 'EU',     tier: 'normal' },
  { id: 'us-normal-1',    label: 'Normal USA 1',   region: 'USA',    tier: 'normal' },
  { id: 'br-normal-1',    label: 'Normal BR 1',    region: 'Brazil', tier: 'normal' },
  { id: 'as-normal-1',    label: 'Normal AS 1',    region: 'Asia',   tier: 'normal' },
];

const MAX_ROOM_PLAYERS  = 50;
const BACKUP_ROOMS_COUNT = 4;  // Extra auto-scaled rooms when all regionals are full
const MAX_TOTAL_PLAYERS  = MAX_ROOM_PLAYERS * (CORE_REGIONAL_ROOMS.length + BACKUP_ROOMS_COUNT);

const ZOMBIE_WIN_BONUS  = 500;
const ZOMBIE_DECAY_RATE = 0.01; // Zombies lose 1% points/second

const MAP = buildMap();
if (!MAP.furniture || MAP.furniture.length === 0) {
  console.warn('[PHYSICS] No furniture in map — adding defaults');
  MAP.furniture = [
    { id: 0, x: 800,  y: 800,  w: 60, h: 60, ox: 800,  oy: 800,  color: '#8d6e63', vx: 0, vy: 0, angularVel: 0 },
    { id: 1, x: 1200, y: 1000, w: 80, h: 40, ox: 1200, oy: 1000, color: '#5d4037', vx: 0, vy: 0, angularVel: 0 },
    { id: 2, x: 1500, y: 600,  w: 50, h: 50, ox: 1500, oy: 600,  color: '#a1887f', vx: 0, vy: 0, angularVel: 0 },
  ];
}

// Original Braains.io spawn position from game.json
const SPAWN_X = 1500;
const SPAWN_Y = 2200;

// Dynamic asset loading
let ITEMS   = {};
let SHOPS   = {};
let WEAPONS = {};

async function loadAssets() {
  try {
    const weaponsDir  = path.join(__dirname, 'items', 'Weapons');
    const weaponFiles = await fs.readdir(weaponsDir);
    for (const file of weaponFiles) {
      if (!file.endsWith('.json')) continue;
      const content    = await fs.readFile(path.join(weaponsDir, file), 'utf8');
      const weaponData = JSON.parse(content);
      const weaponId   = file.replace('.json', '');
      WEAPONS[weaponId] = weaponData;
      ITEMS[weaponId]   = { cost: weaponData.price || 0, speedMult: 1.0, pushMult: 2.0, ...weaponData };
    }
    console.log(`[ASSETS] Loaded ${Object.keys(WEAPONS).length} weapons`);

    const shopsDir  = path.join(__dirname, 'shops');
    const shopFiles = await fs.readdir(shopsDir);
    for (const file of shopFiles) {
      if (!file.endsWith('.json')) continue;
      const content  = await fs.readFile(path.join(shopsDir, file), 'utf8');
      const shopId   = file.replace('.json', '');
      SHOPS[shopId]  = JSON.parse(content);
    }
    console.log(`[ASSETS] Loaded ${Object.keys(SHOPS).length} shops`);

    if (Object.keys(WEAPONS).length === 0) {
      console.warn('[ASSETS] No weapons found — using legacy ITEMS');
      _legacyItems();
    }
    return { ITEMS, SHOPS, WEAPONS };
  } catch (err) {
    console.error('[ASSETS] Error loading assets:', err);
    _legacyItems();
    return { ITEMS, SHOPS: {}, WEAPONS: {} };
  }
}

function _legacyItems() {
  ITEMS = {
    pill:      { cost: 500,   speedMult: 1.00, pushMult: 1.0 },
    stick:     { cost: 500,   speedMult: 1.00, pushMult: 2.0 },
    crowbar:   { cost: 2000,  speedMult: 1.20, pushMult: 3.5 },
    swordfish: { cost: 2500,  speedMult: 1.08, pushMult: 6.0 },
    potatogun: { cost: 3000,  speedMult: 0.95, pushMult: 4.5 },
    shotgun:   { cost: 10000, speedMult: 1.00, pushMult: 2.0 },
  };
}

loadAssets().then(({ ITEMS: li, SHOPS: ls, WEAPONS: lw }) => {
  ITEMS = li; SHOPS = ls; WEAPONS = lw;
  console.log('[SERVER] Assets loaded successfully');
}).catch(err => console.error('[SERVER] Failed to load assets:', err));

// ═══════════════════════════════════════════════════════════════
// GAME ROOM CLASS
// ═══════════════════════════════════════════════════════════════

class GameRoom {
  /**
   * @param {string} roomId
   * @param {boolean} isCore   - true for regional rooms, false for auto-scaled backups
   * @param {object}  meta     - { region, tier, label, pingMs } (optional for backup rooms)
   */
  constructor(roomId, isCore = true, meta = {}) {
    this.id     = roomId;
    this.isCore = isCore;
    this.region = meta.region  || 'Global';
    this.tier   = meta.tier    || 'normal';
    this.label  = meta.label   || roomId;
    this.pingMs = meta.pingMs  || 0;

    this.players           = {};
    this.spawnSlot         = 0;
    this.physics           = new SimpleWorld(MAP, ITEMS);
    this.loop              = null;
    this.gameLoopInterval  = null;
    this.destructibleWalls = MAP.walls.filter(w => w.destructible).map(w => ({ ...w }));
    this.active            = true;

    console.log(`[ROOM] ${this.label} (${roomId}) initialized — region=${this.region} tier=${this.tier}`);
  }

  count()   { return Object.keys(this.players).length; }
  isEmpty() { return this.count() === 0; }

  addPlayer(playerData) {
    this.players[playerData.id] = playerData;
    this.physics.addPlayer(playerData.id, playerData);
  }

  removePlayer(playerId) {
    delete this.players[playerId];
    this.physics.removePlayer(playerId);
  }

  // FIX: reset spawnSlot each round so slots don't drift to huge offsets forever
  resetSpawnSlot() { this.spawnSlot = 0; }

  startGameLoop() {
    if (this.gameLoopInterval) return;
    this.gameLoopInterval = setInterval(() => {
      if (this.count() === 0) return;
      this.syncPhysicsFromPlayers();
    }, 20); // 50 Hz
    console.log(`[ROOM] ${this.id} game loop started`);
  }

  stopGameLoop() {
    if (this.gameLoopInterval) {
      clearInterval(this.gameLoopInterval);
      this.gameLoopInterval = null;
      console.log(`[ROOM] ${this.id} game loop stopped`);
    }
  }

  syncPhysicsFromPlayers() {
    this.physics.setPhysicsSleep(this.loop ? this.loop.physicsSleep : false);
    const result = this.physics.step(this.players);

    for (const id of Object.keys(result.players)) {
      if (!this.players[id]) continue;
      this.players[id].x = result.players[id].x;
      this.players[id].y = result.players[id].y;
      if (typeof result.players[id].angle === 'number') {
        this.players[id].angle = result.players[id].angle;
      }
    }

    // Handle infections during active round
    if (this.loop && this.loop.phase === STATES.IN_PROGRESS && result.infections) {
      result.infections.forEach(({ zombieId, humanId }) => {
        this.applyInfection(zombieId, humanId);
      });
    }

    // Broadcast positional state to this room only
    const payload = [];
    for (const id of Object.keys(result.players)) {
      if (!this.players[id]) continue;
      payload.push({ id, x: this.players[id].x, y: this.players[id].y, angle: this.players[id].angle, role: this.players[id].role });
    }
    if (payload.length)                   io.to(this.id).emit('playersMoved',    payload);
    if (result.furniture.length)          io.to(this.id).emit('furnitureSync',   result.furniture);
    if (result.hits && result.hits.length) io.to(this.id).emit('combatHits',     result.hits);
    if (result.projectiles && result.projectiles.length) io.to(this.id).emit('projectileSync', result.projectiles);

    // Emit leaderboard update (every tick, but clients can throttle)
    this.emitLeaderboard();
  }

  emitLeaderboard() {
    // Sort players by score (money) descending, take top 10
    const sortedPlayers = Object.values(this.players)
      .map(p => ({
        id: p.id,
        name: p.name || 'Player',
        score: p.money || 0,
        role: p.role || 'human'
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 10);

    io.to(this.id).emit('leaderboardUpdate', sortedPlayers);
  }

  applyInfection(zombieId, humanId) {
    const attacker = this.players[zombieId];
    const target   = this.players[humanId];
    if (!attacker || !target) return;
    if (attacker.role !== 'zombie' || target.role !== 'human' || target.pillActive) return;

    const zombieSize   = attacker.size || PHYSICS.BASE_SIZE;
    const sizeRatio    = zombieSize / PHYSICS.BASE_SIZE;
    const penaltyPct   = 0.50 + (sizeRatio - 1) * 0.10;
    const penalty      = Math.floor((target.money || 0) * penaltyPct);
    target.money       = Math.max(0, (target.money || 0) - penalty);
    const bonus        = Math.floor((target.money || 0) * 0.60 + (target.size || PHYSICS.BASE_SIZE) * 10);

    target.role        = 'zombie';
    target.itemId      = null;
    target.pillActive  = false;
    target.speed       = computeSpeed(target);
    target.speedMult   = computeSpeedMult(target);
    attacker.money     = (attacker.money || 0) + bonus;

    io.to(this.id).emit('playerInfected', {
      id: humanId, bonus, penalty,
      money: attacker.money, attackerId: zombieId, speed: target.speed,
    });
  }

  destroy() {
    this.stopGameLoop();
    if (this.loop) { this.loop.destroy(); this.loop = null; }
    this.players = {};
    this.active  = false;
    console.log(`[ROOM] ${this.id} destroyed`);
  }
}

// ═══════════════════════════════════════════════════════════════
// GLOBAL ROOM STORAGE & INITIALIZATION
// ═══════════════════════════════════════════════════════════════

const gameRooms = new Map();

// Dynamic ping calculation with realistic baseline and jitter
function calculateDynamicPing(region) {
  const basePings = {
    'EU':     { min: 15, max: 25 },
    'USA':    { min: 90, max: 120 },
    'Brazil': { min: 160, max: 200 },
    'Asia':   { min: 220, max: 260 },
    'Global': { min: 50, max: 100 },
  };
  const range = basePings[region] || basePings.Global;
  const jitter = Math.random() * (range.max - range.min);
  return Math.round(range.min + jitter);
}

function initializeRegionalRooms() {
  for (const meta of CORE_REGIONAL_ROOMS) {
    const room = new GameRoom(meta.id, true, meta);
    gameRooms.set(meta.id, room);
  }
  console.log(`[MATCHMAKER] Initialized ${CORE_REGIONAL_ROOMS.length} Core regional rooms`);
}
initializeRegionalRooms();

// ═══════════════════════════════════════════════════════════════
// MATCHMAKER
// Priority: Fill populated rooms first before creating new ones
// 1. If client specifies roomId, use it if not full
// 2. If client specifies region, fill that region's rooms (most populated first)
// 3. Fill any available room (most populated first)
// 4. Create backup rooms only when all Core rooms are full
// ═══════════════════════════════════════════════════════════════

/**
 * Find or create an available room.
 * @param {string} preferredRegion - 'EU' | 'USA' | 'Brazil' | 'Asia' | null
 * @param {string} requestedRoomId - specific room ID requested by client
 */
function findAvailableRoom(preferredRegion, requestedRoomId = null) {
  // Get all active rooms (Core + any created backups)
  const allRooms = Array.from(gameRooms.values());

  // 1. If client requested a specific room, use it if not full
  if (requestedRoomId && gameRooms.has(requestedRoomId)) {
    const room = gameRooms.get(requestedRoomId);
    if (room.count() < MAX_ROOM_PLAYERS) {
      console.log(`[MATCHMAKER] Placed in requested room ${requestedRoomId} (${room.count()}/${MAX_ROOM_PLAYERS})`);
      return requestedRoomId;
    }
    console.log(`[MATCHMAKER] Requested room ${requestedRoomId} is full, finding alternative`);
  }

  // 2. Try rooms in preferred region, sorted by MOST players first (fill populated rooms)
  if (preferredRegion) {
    const regional = allRooms
      .filter(r => r.region === preferredRegion && r.count() < MAX_ROOM_PLAYERS)
      .sort((a, b) => b.count() - a.count()); // DESCENDING: most players first
    if (regional.length) {
      console.log(`[MATCHMAKER] Placed in preferred region ${preferredRegion}: ${regional[0].id} (${regional[0].count()}/${MAX_ROOM_PLAYERS})`);
      return regional[0].id;
    }
  }

  // 3. Any room with space, sorted by MOST players first (fill populated rooms)
  const any = allRooms
    .filter(r => r.count() < MAX_ROOM_PLAYERS)
    .sort((a, b) => b.count() - a.count()); // DESCENDING: most players first
  if (any.length) {
    console.log(`[MATCHMAKER] Placed in room: ${any[0].id} (${any[0].count()}/${MAX_ROOM_PLAYERS})`);
    return any[0].id;
  }

  // 4. All Core rooms are full - create backup rooms
  // First, try to create region-specific backup rooms
  if (preferredRegion) {
    const template = BACKUP_ROOM_TEMPLATES.find(t => t.region === preferredRegion);
    if (template && !gameRooms.has(template.id)) {
      const room = new GameRoom(template.id, false, template);
      gameRooms.set(template.id, room);
      room.loop = createRoomLoop(room);
      room.startGameLoop();
      console.log(`[MATCHMAKER] Created backup room for ${preferredRegion}: ${template.id}`);
      return template.id;
    }
  }

  // Create any available backup room
  for (const template of BACKUP_ROOM_TEMPLATES) {
    if (!gameRooms.has(template.id)) {
      const room = new GameRoom(template.id, false, template);
      gameRooms.set(template.id, room);
      room.loop = createRoomLoop(room);
      room.startGameLoop();
      console.log(`[MATCHMAKER] Created backup room: ${template.id}`);
      return template.id;
    }
  }

  // 5. All backup rooms also full - create generic backup rooms
  for (let i = 1; i <= BACKUP_ROOMS_COUNT; i++) {
    const roomId = `backup-${i}`;
    let room = gameRooms.get(roomId);
    if (!room) {
      room = new GameRoom(roomId, false, { label: `Backup ${i}`, region: 'Global', tier: 'normal' });
      gameRooms.set(roomId, room);
      room.loop = createRoomLoop(room);
      room.startGameLoop();
      console.log(`[MATCHMAKER] Created generic backup room ${roomId}`);
    }
    if (room.count() < MAX_ROOM_PLAYERS) {
      console.log(`[MATCHMAKER] Placed in backup room ${roomId}`);
      return roomId;
    }
  }

  console.warn('[MATCHMAKER] All rooms full');
  return null;
}

function garbageCollectEmptyRooms() {
  gameRooms.forEach((room, roomId) => {
    if (!room.isCore && room.isEmpty()) {
      console.log(`[MATCHMAKER] GC: removing empty backup room ${roomId}`);
      room.destroy();
      gameRooms.delete(roomId);
    }
  });
}
setInterval(garbageCollectEmptyRooms, 30_000);

// ═══════════════════════════════════════════════════════════════
// REST ENDPOINTS — Room list + ping measurement
// ═══════════════════════════════════════════════════════════════

// CORS header so fetch() works from any origin (useful during dev)
app.use('/api', (_req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  next();
});

/**
 * GET /api/rooms
 * Returns the full room list. Each entry includes:
 *   - id, label, region, tier, players, max
 *   - pingUrl: the URL the browser should HTTP-GET to measure real RTT to that region.
 *
 * Single-server setup: all rooms share the same pingUrl (/api/ping).
 * Multi-server setup: set REGION_PING_URLS env vars (see below) so each region
 *   points at its own server's /api/ping endpoint — that gives the player their
 *   REAL geographic latency to that datacenter.
 *
 * Example env vars:
 *   PING_URL_EU=https://eu.brains.io/api/ping
 *   PING_URL_USA=https://us.brains.io/api/ping
 *   PING_URL_Brazil=https://br.brains.io/api/ping
 *   PING_URL_Asia=https://as.brains.io/api/ping
 */
const REGION_PING_URLS = {
  EU:     process.env.PING_URL_EU     || null,
  USA:    process.env.PING_URL_USA    || null,
  Brazil: process.env.PING_URL_Brazil || null,
  Asia:   process.env.PING_URL_Asia   || null,
};

app.get('/api/rooms', (req, res) => {
  const host    = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  const proto   = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const baseUrl = `${proto}://${host}`;

  const list = [];
  gameRooms.forEach(r => {
    const regionPingUrl = REGION_PING_URLS[r.region] || null;
    
    // Only show Core rooms and backup rooms that have been created
    // Hide backup rooms that haven't been created yet (not at capacity)
    const isCore = CORE_REGIONAL_ROOMS.some(cr => cr.id === r.id);
    const isBackupCreated = BACKUP_ROOM_TEMPLATES.some(bt => bt.id === r.id);
    
    // Only include if it's a Core room, or a backup room that exists
    if (isCore || isBackupCreated) {
      list.push({
        id:      r.id,
        label:   r.label,
        region:  r.region,
        tier:    r.tier,
        players: r.count(),
        max:     MAX_ROOM_PLAYERS,
        // Dynamic ping with jitter for realistic display
        pingMs:  calculateDynamicPing(r.region),
        // pingUrl — browser measures real RTT by timing a GET to this URL
        pingUrl: regionPingUrl || `${baseUrl}/api/ping`,
      });
    }
  });
  res.json(list);
});

/**
 * GET /api/ping
 * Tiny endpoint the browser fetches to measure round-trip time.
 * Returns { ok, ts } — the client records Date.now() before and after.
 */
app.get('/api/ping', (_req, res) => {
  res.json({ ok: true, ts: Date.now() });
});

// ═══════════════════════════════════════════════════════════════
// HELPER FUNCTIONS
// ═══════════════════════════════════════════════════════════════

function computeSpeed(p) {
  const capped       = Math.min(p.money || 0, PHYSICS.SCORE_CAP);
  const scoreFactor  = 1 + (capped / PHYSICS.SCORE_CAP) * (PHYSICS.MAX_SPEED_MULTIPLIER - 1);
  const itemMult     = p.itemId && ITEMS[p.itemId] ? ITEMS[p.itemId].speedMult : 1;
  const sizeRatio    = (p.size || PHYSICS.BASE_SIZE) / PHYSICS.BASE_SIZE;
  const sizePenalty  = 1 / Math.sqrt(sizeRatio);
  return PHYSICS.BASE_SPEED * scoreFactor * itemMult * sizePenalty;
}

function computeSpeedMult(p) {
  const capped      = Math.min(p.money || 0, PHYSICS.SCORE_CAP);
  const scoreFactor = 1 + (capped / PHYSICS.SCORE_CAP) * (PHYSICS.MAX_SPEED_MULTIPLIER - 1);
  const itemMult    = p.itemId && ITEMS[p.itemId] ? ITEMS[p.itemId].speedMult : 1.0;
  return parseFloat((scoreFactor * itemMult).toFixed(2));
}

function spawnPos(room) {
  const slot   = room.spawnSlot++;
  const ring   = Math.floor(slot / 8);
  const angle  = (slot % 8) * (Math.PI / 4);
  const offset = 20 + ring * 25;
  return { x: SPAWN_X + Math.cos(angle) * offset, y: SPAWN_Y + Math.sin(angle) * offset };
}

// ═══════════════════════════════════════════════════════════════
// PER-ROOM GAME LOOP
// ═══════════════════════════════════════════════════════════════

function createRoomLoop(room) {
  const loop = new GameLoopManager({
    minPlayers:    MIN_PLAYERS,
    startingTime:  STARTING_TIME,
    roundDuration: ROUND_DURATION,
    roundOverTime: ROUND_OVER_TIME,

    onTick: (data) => {
      const t = data.time !== undefined ? data.time : 0;
      let message = '';

      if (data.phase === STATES.LOBBY) {
        message = 'Waiting for Players...';
      } else if (data.phase === STATES.STARTING) {
        message = `Outbreak happening in ${t} seconds`;
        // Select alpha zombie at T-10 (only once per round)
        // FIX: check flag on loop object, reset it in resetRound
        if (t === 10 && !loop.alphaZombieSelected) {
          const ids = Object.keys(room.players);
          if (ids.length >= MIN_PLAYERS) {
            loop.alphaZombieId       = ids[Math.floor(Math.random() * ids.length)];
            loop.alphaZombieSelected = true;
            io.to(room.id).emit('alphaZombieSelected', { id: loop.alphaZombieId });
          }
        }
      } else if (data.phase === STATES.IN_PROGRESS) {
        message = `Infect all humans in ${t} seconds`;
      } else if (data.phase === STATES.ROUND_OVER) {
        const w = data.winner;
        message = w === 'humans'  ? `Survivors Win! Round restarting in ${t} seconds`
                : w === 'zombies' ? `Zombies Win! Round restarting in ${t} seconds`
                :                   `Round restarting in ${t} seconds`;
      }

      io.to(room.id).emit('timerUpdate', { ...data, message });

      if (data.phase === STATES.IN_PROGRESS) {
        const zombies      = Object.values(room.players).filter(p => p.role === 'zombie');
        const humans       = Object.values(room.players).filter(p => p.role === 'human');
        const totalPlayers = zombies.length + humans.length;

        // Zombie score decay
        zombies.forEach(p => {
          const loss = Math.max(1, Math.floor((p.money || 0) * ZOMBIE_DECAY_RATE));
          p.money    = Math.max(0, (p.money || 0) - loss);
          p.speed    = computeSpeed(p);
          // FIX: use socket id (p.id) to emit to that individual socket
          io.to(p.id).emit('moneyUpdate',     p.money);
          io.to(p.id).emit('speedMultUpdate', p.speedMult);
        });

        if (humans.length > 0 && zombies.length > 0) {
          const scoreGainRate = Math.floor(
            (0.3 * Math.max(36, totalPlayers + 6)) / Math.max(zombies.length, 1) / humans.length * 1.5
          );
          humans.forEach(p => {
            p.money = (p.money || 0) + scoreGainRate;
            p.speed = computeSpeed(p);
            io.to(p.id).emit('moneyUpdate',     p.money);
            io.to(p.id).emit('speedMultUpdate', p.speedMult);
          });
        }

        // Last-human time bonus
        if (humans.length === 1 && zombies.length > 0) {
          const lastHuman     = humans[0];
          const scoreGainRate = Math.floor(
            (0.3 * Math.max(36, totalPlayers + 6)) / Math.max(zombies.length, 1) / 1 * 1.5
          );
          // FIX: was incorrectly multiplying speed by TICK_RATE — use timer directly as bonus
          const timeBonus = Math.floor(t * scoreGainRate * 0.1); // proportional, not explosive
          if (timeBonus > 0) {
            lastHuman.money  = (lastHuman.money || 0) + timeBonus;
            lastHuman.speed  = computeSpeed(lastHuman); // FIX: no TICK_RATE multiplication
            io.to(lastHuman.id).emit('moneyUpdate',     lastHuman.money);
            io.to(lastHuman.id).emit('speedMultUpdate', lastHuman.speedMult);
          }
        }

        if (humans.length === 0) loop.finishRound('zombies');
      }
    },

    onStartingEnd: () => { startRound(room); },

    onRoundEnd: (winner) => {
      if (winner === 'humans') {
        Object.values(room.players).forEach(p => {
          if (p.role !== 'human') return;
          p.size         = Math.min(p.size + 2, PHYSICS.MAX_SIZE);
          p.money        += 50;
          p.speed        = computeSpeed(p);
          p.speedMult    = computeSpeedMult(p);
          p.surviveStreak = (p.surviveStreak || 0) + 1;
          room.physics.resizePlayer(p.id, p.size);
          io.to(room.id).emit('playerGrew', { id: p.id, size: p.size, speed: p.speed, money: p.money });
          io.to(p.id).emit('moneyUpdate',     p.money);
          io.to(p.id).emit('speedMultUpdate', p.speedMult);
        });
      } else if (winner === 'zombies') {
        Object.values(room.players).forEach(p => {
          p.money = (p.money || 0) + ZOMBIE_WIN_BONUS;
          io.to(p.id).emit('moneyUpdate', p.money);
        });
      }
      room.physics.setPhysicsSleep(true);
      io.to(room.id).emit('roundEnd', { winner, timer: ROUND_OVER_TIME, players: { ...room.players } });
    },

    onRoundOverEnd: () => {
      resetRound(room);
      room.physics.setPhysicsSleep(false);
      if (room.count() >= MIN_PLAYERS) loop.tryStartStarting(room.count());
    },
  });

  return loop;
}

function startRound(room) {
  const ids = Object.keys(room.players);
  if (ids.length < MIN_PLAYERS) return;

  room.physics.resetFurniture();
  room.resetSpawnSlot(); // FIX: reset spawn slot at round start
  io.to(room.id).emit('furnitureSync', MAP.furniture.map(f => ({ id: f.id, x: f.x, y: f.y })));
  room.destructibleWalls = MAP.walls.filter(w => w.destructible).map(w => ({ ...w }));

  const zombieId = room.loop.alphaZombieId || ids[Math.floor(Math.random() * ids.length)];
  ids.forEach(id => {
    const p        = room.players[id];
    p.role         = id === zombieId ? 'zombie' : 'human';
    p.size         = PHYSICS.BASE_SIZE;
    p.money        = 0;
    p.itemId       = null;
    p.pillActive   = false;
    p.angle        = p.angle || 0;
    p.speed        = computeSpeed(p);
    p.speedMult    = computeSpeedMult(p);
    room.physics.resizePlayer(id, p.size);
  });
  io.to(room.id).emit('roundStart', { players: room.players, furniture: MAP.furniture });
}

function resetRound(room) {
  // FIX: reset alphaZombie flags so next round selects a fresh alpha
  if (room.loop) {
    room.loop.alphaZombieId       = null;
    room.loop.alphaZombieSelected = false;
  }
  room.resetSpawnSlot(); // FIX: prevent slot drift across rounds

  Object.keys(room.players).forEach(id => {
    const p      = room.players[id];
    p.role       = 'human';
    p.size       = PHYSICS.BASE_SIZE;
    p.money      = 500;
    p.itemId     = null;
    p.pillActive = false;
    p.x          = SPAWN_X;
    p.y          = SPAWN_Y;
    p.speed      = computeSpeed(p);
    p.speedMult  = computeSpeedMult(p);
    room.physics.resizePlayer(id, p.size);
  });
  room.physics.resetFurniture();
  io.to(room.id).emit('furnitureSync', MAP.furniture.map(f => ({ id: f.id, x: f.x, y: f.y })));
  io.to(room.id).emit('roundReset', { players: room.players });
}

// Initialize game loops for all regional rooms
gameRooms.forEach(room => {
  room.loop = createRoomLoop(room);
  room.startGameLoop();
});

// ═══════════════════════════════════════════════════════════════
// SOCKET.IO — CONNECTION HANDLER
// ═══════════════════════════════════════════════════════════════

io.on('connection', (socket) => {
  const totalPlayers = Array.from(gameRooms.values()).reduce((sum, r) => sum + r.count(), 0);
  if (totalPlayers >= MAX_TOTAL_PLAYERS) {
    socket.emit('full');
    socket.disconnect(true);
    return;
  }

  socket.emit('connected', { id: socket.id });
  socket.roomId = null;

  // IP Geolocation & Baseline Latency Calculation
  const clientIP = socket.handshake.address || '127.0.0.1';
  
  // Async geolocation lookup (non-blocking)
  (async () => {
    let baseLatencyOffset = 22; // Default EU baseline
    
    if (clientIP === '127.0.0.1' || clientIP === '::1' || clientIP === 'localhost') {
      // Localhost: simulate realistic European player baseline (38-46ms)
      baseLatencyOffset = Math.floor(Math.random() * 9) + 38;
    } else {
      try {
        // Use free Geo-IP API for location detection
        const response = await fetch(`https://ipapi.co/${clientIP}/json/`);
        if (response.ok) {
          const geoData = await response.json();
          const countryCode = geoData.country_code || 'US';
          const continent = geoData.continent_code || 'NA';
          
          // Baseline latency mapping based on location to EU server
          if (continent === 'EU' || countryCode === 'GB' || countryCode === 'DE' || countryCode === 'FR') {
            // EU Player to EU Server: 38-46ms
            baseLatencyOffset = Math.floor(Math.random() * 9) + 38;
          } else if (continent === 'NA' || countryCode === 'US' || countryCode === 'CA') {
            // US Player to EU Server: 95-110ms
            baseLatencyOffset = Math.floor(Math.random() * 16) + 95;
          } else if (continent === 'SA' || countryCode === 'BR') {
            // Brazil Player to EU Server: 140-160ms
            baseLatencyOffset = Math.floor(Math.random() * 21) + 140;
          } else if (continent === 'AS' || countryCode === 'JP' || countryCode === 'SG' || countryCode === 'AU') {
            // Asia/Oceania Player to EU Server: 190-230ms
            baseLatencyOffset = Math.floor(Math.random() * 41) + 190;
          }
        }
      } catch (e) {
        // Fallback on API failure
        baseLatencyOffset = 42;
      }
    }
    
    // Store baseline on socket for later use
    socket._baseLatencyOffset = baseLatencyOffset;
    
    // Emit to client during init/joinGame
    socket.emit('game:init_metadata', { baseLatencyOffset });
  })();

  function sendGameState(target, room) {
    const phase   = room.loop ? room.loop.effectivePhase(room.count()) : STATES.LOBBY;
    const payload = {
      myId:      target.id,
      self:      room.players[target.id] || null,
      players:   { ...room.players },
      map:       MAP,
      gamePhase: phase,
      timer:     room.loop ? room.loop.timer : 0,
      room: {
        id:     room.id,
        label:  room.label,
        region: room.region,
        tier:   room.tier,
        pingMs: room.pingMs,
      },
    };
    target.emit('gameState',      payload);
    target.emit('currentPlayers', payload);
  }

  // joinGame accepts an optional { preferredRegion } and { roomId } from the client
  socket.on('joinGame', (opts) => {
    const preferredRegion = (opts && opts.preferredRegion) ? opts.preferredRegion : null;
    const requestedRoomId = (opts && opts.roomId) ? opts.roomId : null;

    console.log(`[SOCKET] joinGame received - requestedRoomId: ${requestedRoomId}, preferredRegion: ${preferredRegion}`);

    // Allow client to request a specific room by id (e.g. from the room browser)
    // Pass both requestedRoomId and preferredRegion to matchmaker
    const roomId = findAvailableRoom(preferredRegion, requestedRoomId);

    if (!roomId) { socket.emit('full'); socket.disconnect(true); return; }

    const room = gameRooms.get(roomId);
    if (!room) { socket.emit('error', { message: 'Room not found' }); return; }
    if (room.players[socket.id]) return; // already joined

    socket.roomId = roomId;
    socket.join(roomId);

    // Log dedicated regional connection
    const regionLabel = preferredRegion ? preferredRegion.toUpperCase() : 'DEFAULT';
    console.log(`[MATCHMAKER] Connected to Dedicated ${regionLabel} Node.js Instance. Room: ${roomId}`);

    const spawn      = spawnPos(room);
    const phase      = room.loop ? room.loop.effectivePhase(room.count()) : STATES.LOBBY;
    const zombies    = Object.values(room.players).filter(p => p.role === 'zombie');
    const joinAsZomb = phase === STATES.IN_PROGRESS && zombies.length > 0;

    const playerData = {
      id:           socket.id,
      x:            spawn.x,
      y:            spawn.y,
      role:         joinAsZomb ? 'zombie' : 'human',
      name:         'user' + String(Math.floor(Math.random() * 900) + 100).padStart(3, '0'),
      money:        0,
      size:         PHYSICS.BASE_SIZE,
      angle:        0,
      itemId:       null,
      pillActive:   false,
      skinIndex:    Math.floor(Math.random() * 6),
      surviveStreak: 0,
      speed:        computeSpeed({ role: joinAsZomb ? 'zombie' : 'human', size: PHYSICS.BASE_SIZE, itemId: null, money: 0 }),
      speedMult:    1.00,
    };

    room.addPlayer(playerData);

    // Emit init packet to trigger Phaser client transition
    socket.emit('init', {
      id: socket.id,
      map: MAP,
      players: { ...room.players },
      gamePhase: phase,
      timer: room.loop ? room.loop.timer : 0
    });

    // Send shop database to client
    socket.emit('shopDatabase', { ITEMS, SHOPS, WEAPONS });

    // Send initial round state message
    const timerValue = room.loop ? room.loop.timer : 0;
    const initialMessage = phase === STATES.LOBBY ? 'Waiting for Players...' :
                          phase === STATES.STARTING ? `Outbreak happening in ${timerValue} seconds` :
                          phase === STATES.IN_PROGRESS ? `Infect all humans in ${timerValue} seconds` :
                          'Round restarting';
    socket.emit('roundUpdate', { message: initialMessage });

    sendGameState(socket, room);
    socket.to(roomId).emit('newPlayer', playerData);

    if (!room.gameLoopInterval) room.startGameLoop();
    if (room.loop && room.count() >= MIN_PLAYERS) room.loop.tryStartStarting(room.count());

    console.log(`[SOCKET] ${socket.id} joined ${roomId} (${room.count()}/${MAX_ROOM_PLAYERS})`);
  });

  socket.on('init', () => {
    if (!socket.roomId) return;
    const room   = gameRooms.get(socket.roomId);
    if (!room)   return;
    const player = room.players[socket.id];
    if (!player) return;

    const phase = room.loop ? room.loop.effectivePhase(room.count()) : STATES.LOBBY;
    socket.emit('init', {
      id:        socket.id,
      map:       MAP,
      players:   { ...room.players },
      gamePhase: phase,
      timer:     room.loop ? room.loop.timer : 0,
    });
    socket.emit('shopDatabase', { ITEMS, SHOPS, WEAPONS });

    const t     = room.loop ? room.loop.timer : 0;
    const initialMessage = phase === STATES.LOBBY ? 'Waiting for Players...' :
                          phase === STATES.STARTING ? `Outbreak happening in ${t} seconds` :
                          phase === STATES.IN_PROGRESS ? `Infect all humans in ${t} seconds` :
                          'Round restarting';
    socket.emit('roundUpdate', { message: initialMessage });

    sendGameState(socket, room);
  });

  socket.on('requestState', () => {
    if (!socket.roomId) return;
    const room = gameRooms.get(socket.roomId);
    if (room) sendGameState(socket, room);
  });

  socket.on('input', (data) => {
    if (!socket.roomId) return;
    const room = gameRooms.get(socket.roomId);
    if (!room)   return;
    const p = room.players[socket.id];
    if (!p || !data) return;
    if (typeof data.angle === 'number') p.angle = data.angle;
    room.physics.setInput(socket.id, data.dx || 0, data.dy || 0, { isSpinning: false });
  });

  socket.on('damageWall', (data) => {
    if (!socket.roomId) return;
    const room = gameRooms.get(socket.roomId);
    if (!room)   return;
    const p = room.players[socket.id];
    if (!p || !data || typeof data.wallId !== 'number' || typeof data.damage !== 'number') return;

    const wall = room.destructibleWalls.find(w => w.id === data.wallId);
    if (!wall || !wall.destructible) return;

    wall.hp = Math.max(0, (wall.hp || 100) - data.damage);
    io.to(room.id).emit('wallDamaged', { id: data.wallId, hp: wall.hp, maxHp: wall.maxHp });

    if (wall.hp <= 0) {
      const idx = room.destructibleWalls.findIndex(w => w.id === data.wallId);
      if (idx !== -1) {
        room.destructibleWalls.splice(idx, 1);
        room.physics.removeWall(data.wallId);
        io.to(room.id).emit('wallCollapse', { id: data.wallId });
      }
    }
  });

  socket.on('rotate', (data) => {
    if (!socket.roomId) return;
    const room = gameRooms.get(socket.roomId);
    if (!room)   return;
    const p = room.players[socket.id];
    if (!p || typeof data.angle !== 'number') return;
    p.angle = data.angle;
    socket.to(room.id).emit('playerRotated', { id: socket.id, angle: p.angle });
  });

  socket.on('buyItem', (data) => {
    if (!socket.roomId) return;
    const room = gameRooms.get(socket.roomId);
    if (!room)   return;
    const p    = room.players[socket.id];
    if (!p || p.role !== 'human') return;
    const item = ITEMS[data.itemId];
    // FIX: use item.cost not data.cost to avoid client spoofing price
    if (!item || (p.money || 0) < item.cost) return;
    p.money    -= item.cost;
    p.itemId   = data.itemId;
    p.speed    = computeSpeed(p);
    p.speedMult = computeSpeedMult(p);
    socket.emit('moneyUpdate',     p.money);
    socket.emit('speedMultUpdate', p.speedMult);
    socket.emit('itemUpdate',      { itemId: p.itemId, speedMult: p.speedMult });
  });

  socket.on('dropItem', () => {
    if (!socket.roomId) return;
    const room = gameRooms.get(socket.roomId);
    if (!room)   return;
    const p = room.players[socket.id];
    if (!p || p.role !== 'human') return;
    p.itemId    = null;
    p.speed     = computeSpeed(p);
    p.speedMult = computeSpeedMult(p);
    socket.emit('speedMultUpdate', p.speedMult);
    socket.emit('itemUpdate',      { itemId: null, speedMult: p.speedMult });
  });

  socket.on('usePill', () => {
    if (!socket.roomId) return;
    const room = gameRooms.get(socket.roomId);
    if (!room)   return;
    const p = room.players[socket.id];
    if (!p || p.role !== 'human' || p.itemId !== 'pill') return;
    p.itemId    = null;
    p.pillActive = true;
    p.speed     = computeSpeed(p);
    p.speedMult = computeSpeedMult(p);
    socket.emit('itemUpdate', { itemId: null, speedMult: p.speedMult });
    io.to(room.id).emit('pillUsed', { id: socket.id });
    setTimeout(() => {
      if (!room.players[socket.id]) return;
      room.players[socket.id].pillActive = false;
      io.to(room.id).emit('pillExpired', { id: socket.id });
    }, 5000);
  });

  // ═══════════════════════════════════════════════════════════════
  // NETWORK LATENCY MEASUREMENT (Ping-Pong) WITH RATE LIMITING
  // ═══════════════════════════════════════════════════════════════
  // Client sends 'network:latency_ping' with high-resolution timestamp
  // Server immediately echoes back with 'network:latency_pong' containing the same timestamp
  // Client calculates RTT = performance.now() - sentTimestamp
  // Rate limiting: Discard packets sent faster than 1800ms (client interval is 2000ms)
  socket.on('network:latency_ping', (clientTime) => {
    const now = Date.now();
    const lastPingTime = socket._lastPingTime || 0;
    const timeSinceLastPing = now - lastPingTime;
    
    // Rate limit check: minimum 1800ms between pings
    if (timeSinceLastPing < 1800) {
      // Discard flooded packet - potential DDoS/exploit attempt
      console.log('[SECURITY ALERT] Discarded flooded ping packet from socket ID:', socket.id);
      return;
    }
    
    // Update last ping timestamp
    socket._lastPingTime = now;
    
    // Immediately echo back the timestamp with minimal processing overhead
    socket.emit('network:latency_pong', clientTime);
  });

  socket.on('shootPotato', () => {
    if (!socket.roomId) return;
    const room = gameRooms.get(socket.roomId);
    if (!room)   return;
    const p = room.players[socket.id];
    if (!p || p.itemId !== 'potatogun' || !room.loop || room.loop.phase !== STATES.IN_PROGRESS) return;
    if ((p.money || 0) < 20) return;
    p.money -= 20;
    const sz    = p.size || PHYSICS.BASE_SIZE;
    const ox    = p.x + sz / 2;
    const oy    = p.y + sz / 2;
    const angle = p.angle || 0;
    room.physics.spawnProjectile(socket.id, ox, oy, angle);
    socket.emit('moneyUpdate', p.money);
    io.to(room.id).emit('remotePotato', { x: ox, y: oy, angle, ownerId: socket.id });
  });

  socket.on('meleeAttack', () => {
    if (!socket.roomId) return;
    const room = gameRooms.get(socket.roomId);
    if (!room)   return;
    const p = room.players[socket.id];
    if (!p || p.role !== 'human' || !room.loop || room.loop.phase !== STATES.IN_PROGRESS) return;
    const meleeItems = ['stick', 'crowbar', 'swordfish'];
    if (!meleeItems.includes(p.itemId)) return;
    if (room.physics.spawnMeleeAttack(socket.id, p.angle || 0, p.itemId, room.players)) {
      io.to(room.id).emit('meleeSwing', { id: socket.id, angle: p.angle || 0, itemId: p.itemId });
    }
  });

  socket.on('shotgunBlast', (data) => {
    if (!socket.roomId) return;
    const room = gameRooms.get(socket.roomId);
    if (!room)   return;
    const p = room.players[socket.id];
    if (!p || p.itemId !== 'shotgun') return;
    room.physics.setShotgunBoost(socket.id, true);
    setTimeout(() => room.physics.setShotgunBoost(socket.id, false), 700);
    room.physics.applyShotgunBlast(socket.id, data.angle || 0, room.players);
  });

  socket.on('disconnect', () => {
    if (!socket.roomId) return;
    const room = gameRooms.get(socket.roomId);
    if (!room)   return;

    if (room.players[socket.id]) {
      room.removePlayer(socket.id);
      socket.leave(room.id);
      io.to(room.id).emit('playerLeft', socket.id);

      // Gracefully handle mid-round player dropout
      if (room.loop && room.count() < MIN_PLAYERS && room.loop.phase !== STATES.LOBBY) {
        room.loop.clearTimer();
        if (room.loop.phase === STATES.IN_PROGRESS) {
          room.loop.finishRound('zombies');
        } else {
          // FIX: never mutate .state directly — call the proper API
          room.loop.tryResetToLobby ? room.loop.tryResetToLobby() : (room.loop.phase = STATES.LOBBY);
        }
      }

      console.log(`[SOCKET] ${socket.id} left ${room.id} (${room.count()}/${MAX_ROOM_PLAYERS})`);
    }
  });
});

// ═══════════════════════════════════════════════════════════════
// START SERVER
// ═══════════════════════════════════════════════════════════════
const PORT = process.env.PORT || 7860;
server.listen(PORT, () => console.log(`[SERVER] Brains.io running on port ${PORT}`));