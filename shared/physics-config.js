// Single source of truth for movement/scaling constants.
// server.js and simple-world.js both destructure these by name —
// every constant referenced anywhere in the codebase MUST exist here,
// or the speed formula silently evaluates to NaN.

const PHYSICS = {
    // ═══════════════════════════════════════════════════════════════
    // CRITICAL FIX: Server tick rate is 50Hz (20ms interval in server.js)
    // NOT 60Hz. This was causing a 1.2x speed multiplier bug (60/50).
    // ═══════════════════════════════════════════════════════════════
    TICK_RATE: 50,              // server authoritative tick rate (Hz)
    TICK_INTERVAL_MS: 20,       // 1000 / 50 = 20ms

    // Speed scales with money/score, classic Braains.io feel
    BASE_SPEED: 135,            // px/sec at 0 score (increased by 30% from 104 for snappier gameplay)
    SCORE_CAP: 2000,            // score at which multiplier maxes out
    MAX_SPEED_MULTIPLIER: 1.45, // 135 * 1.45 ≈ 196 px/s at SCORE_CAP

    // ═══════════════════════════════════════════════════════════════
    // CRITICAL FIX: BASE_SIZE micro-reduced for even tighter navigation
    // ═══════════════════════════════════════════════════════════════
    BASE_SIZE: 25,              // micro-reduced from 28 (28 * 0.89 = 25)
    MAX_SIZE: 35,               // Max size (25 * 1.4 = 35)

    // World bounds (official Braains.io dimensions)
    MAP_WIDTH_TILES: 35,
    MAP_HEIGHT_TILES: 57,
    TILE_SIZE: 64,

    // Black void margin (64px outside playable area)
    VOID_MARGIN: 64,

    // ═══════════════════════════════════════════════════════════════
    // Physics engine constants (Planck.js / Box2D)
    // ═══════════════════════════════════════════════════════════════
    SCALE: 20,                  // pixels per meter (physics scale)
    TIMESTEP: 1 / 50,           // physics timestep (20ms)
    VELOCITY_ITERS: 8,          // velocity solver iterations
    POSITION_ITERS: 3,          // position solver iterations

    // Material properties
    WALL_FRICTION: 0.3,
    WALL_RESTITUTION: 0.0,
    PLAYER_FRICTION: 0.3,
    PLAYER_RESTITUTION: 0.0,
    PLAYER_DENSITY: 1.0,
    FURNITURE_DENSITY: 2.0,
    FURNITURE_FRICTION: 0.5,

    // Movement control
    MOVE_ACCEL: 15.0,           // movement acceleration factor
    STOP_DAMPING: 0.85,         // damping when not moving
};

// Solid wall tile IDs from original Braains.io map
// Export to window for browser use, and to module for server use
const SOLID_TILE_IDS = [
  19,20,109,110,111,112,113,114,115,118,119,120,121,122,123,124,
  136,137,138,139,141,142,145,146,147,148,149,150,151,
  237,238,239,280,281,282,283,284,285,286,307,308,309,310,311,312,313,
  433,434,435,459,460,461,487,514,515
];

// Derived constants
PHYSICS.MAP_WIDTH_PX = PHYSICS.MAP_WIDTH_TILES * PHYSICS.TILE_SIZE;   // 2240
PHYSICS.MAP_HEIGHT_PX = PHYSICS.MAP_HEIGHT_TILES * PHYSICS.TILE_SIZE; // 3648

if (typeof window !== 'undefined') {
    window.PHYSICS_CONFIG = PHYSICS;
    window.SOLID_TILE_IDS = SOLID_TILE_IDS;
}
if (typeof module !== 'undefined') module.exports = { PHYSICS, SOLID_TILE_IDS };