/**
 * Enhanced Client-side Interpolation and Dead-Reckoning
 * Implements LERP for smooth movement and dead-reckoning for prediction
 * Reduces visual stutter and compensates for network latency
 * Includes predictive collision checking to eliminate snapping
 */
class StateInterpolator {
  constructor() {
    this.dt = 1 / 60;
    this.lerpPos = 0.25; // Reduced for smoother, less jittery movement
    this.lerpAngleFactor = 0.20; // Reduced for smoother rotation transitions
    this.snapshots = new Map(); // Map<entityId, Array<{x, y, angle, timestamp}>>
    this.maxSnapshots = 5; // Increased for better interpolation buffer
    this.interpolationDelay = 40; // Original Braains.io camera tracking delay (40ms)
    this.localPrediction = new Map(); // Map<entityId, {x, y, angle, velocityX, velocityY}>
    this.lastServerUpdate = new Map(); // Track last server update time per entity
    this.mapData = null; // Reference to map data for collision checking
    this.visualLerpStates = new Map(); // Per-player visual lerp states for soft-sink effect
    // Only wall layer tiles - exclude floor tiles (93,56,7,8,96,213,235,320,451,452,478,480,481,486,512, etc.)
    this.SOLID_TILE_IDS = new Set([19,20,109,110,111,112,113,114,115,118,119,120,121,122,123,124,136,137,138,139,141,142,145,146,147,148,149,150,151,237,238,239,280,281,282,283,284,285,286,307,308,309,310,311,312,313,433,434,435,459,460,461,487,514,515]);
  }

  /**
   * Set map data reference for predictive collision checking
   * @param {object} mapData - Map data containing wall layer
   */
  setMapData(mapData) {
    this.mapData = mapData;
  }

  /**
   * Store server snapshot for interpolation
   * @param {object} players - Player states from server
   * @param {number} timestamp - Server timestamp
   */
  pushSnapshot(players, timestamp = performance.now()) {
    for (const id in players) {
      const pl = players[id];
      if (typeof pl.x !== 'number') continue;

      if (!this.snapshots.has(id)) {
        this.snapshots.set(id, []);
      }

      const snapshots = this.snapshots.get(id);
      snapshots.push({
        x: pl.x,
        y: pl.y,
        angle: pl.angle || 0,
        timestamp: timestamp
      });

      // Keep only last N snapshots
      if (snapshots.length > this.maxSnapshots) {
        snapshots.shift();
      }

      // Track last server update time
      this.lastServerUpdate.set(id, timestamp);

      // Initialize render position if first snapshot
      if (pl.renderX === undefined) {
        pl.renderX = pl.x;
        pl.renderY = pl.y;
        pl.renderAngle = pl.angle || 0;
        // Initialize local prediction state
        this.localPrediction.set(id, {
          x: pl.x,
          y: pl.y,
          angle: pl.angle || 0,
          velocityX: 0,
          velocityY: 0
        });
      }
    }
  }

  /**
   * Linear interpolation between two values
   * @param {number} a - Start value
   * @param {number} b - End value
   * @param {number} t - Interpolation factor (0-1)
   * @returns {number} Interpolated value
   */
  lerp(a, b, t) {
    return a + (b - a) * t;
  }

  /**
   * Angular interpolation (handles wraparound)
   * @param {number} a - Start angle
   * @param {number} b - End angle
   * @param {number} t - Interpolation factor (0-1)
   * @returns {number} Interpolated angle
   */
  interpolateAngle(a, b, t) {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  /**
   * Update interpolated positions with frame-independent lerp
   * Uses exponential lerp for smooth, frame-rate independent movement
   * @param {object} players - Player states
   * @param {Function} isLocalFn - Function to check if player is local
   * @param {number} currentTime - Current time
   */
  update(players, isLocalFn, currentTime = performance.now()) {
    const renderTime = currentTime - this.interpolationDelay;
    const dt = 1 / 50; // Match server tick rate (50Hz = 20ms interval)
    const LERP_SPEED = 8; // Further reduced from 12 to 8 for even smoother movement

    for (const id in players) {
      const pl = players[id];
      if (typeof pl.x !== 'number') continue;

      const isLocal = isLocalFn(id);
      const snapshots = this.snapshots.get(id);
      const prediction = this.localPrediction.get(id);
      const lastUpdate = this.lastServerUpdate.get(id) || 0;
      const timeSinceUpdate = currentTime - lastUpdate;

      if (isLocal) {
        // Local player: Frame-independent exponential lerp toward server position
        // Formula: renderX += (targetX - renderX) * (1 - Math.exp(-speed * dt))
        if (pl.renderX === undefined) {
          pl.renderX = pl.x;
          pl.renderY = pl.y;
          pl.renderAngle = pl.angle || 0;
        } else {
          const lerpFactor = 1 - Math.exp(-LERP_SPEED * dt);

          // Adaptive lerp: use faster speed for wall corrections to feel responsive without snapping
          const correctionDist = Math.hypot(pl.x - pl.renderX, pl.y - pl.renderY);
          const adaptiveLerpSpeed = correctionDist > 6 ? LERP_SPEED * 3 : LERP_SPEED;
          const adaptiveLerpFactor = 1 - Math.exp(-adaptiveLerpSpeed * dt);

          // Always lerp - never snap. Wall corrections get faster lerp for responsiveness
          pl.renderX += (pl.x - pl.renderX) * adaptiveLerpFactor;
          pl.renderY += (pl.y - pl.renderY) * adaptiveLerpFactor;
          // Local player angle: instant (no lerp) since there's no network latency to hide
          pl.renderAngle = pl.angle || 0;
        }

        // Update prediction state
        if (prediction) {
          prediction.x = pl.renderX;
          prediction.y = pl.renderY;
          prediction.angle = pl.renderAngle;
        }
      } else if (snapshots && snapshots.length >= 2) {
        // Remote player: interpolate between snapshots with prediction blend
        // Find two snapshots surrounding render time
        let snapshot0 = null;
        let snapshot1 = null;

        for (let i = 0; i < snapshots.length - 1; i++) {
          if (snapshots[i].timestamp <= renderTime && snapshots[i + 1].timestamp >= renderTime) {
            snapshot0 = snapshots[i];
            snapshot1 = snapshots[i + 1];
            break;
          }
        }

        if (snapshot0 && snapshot1) {
          const timeDiff = snapshot1.timestamp - snapshot0.timestamp;
          const t = timeDiff > 0 ? (renderTime - snapshot0.timestamp) / timeDiff : 0;
          pl.renderX = this.lerp(snapshot0.x, snapshot1.x, t);
          pl.renderY = this.lerp(snapshot0.y, snapshot1.y, t);
          pl.renderAngle = this.interpolateAngle(snapshot0.angle, snapshot1.angle, t);
        } else {
          // Fallback to latest snapshot only - no stale prediction blend
          const latest = snapshots[snapshots.length - 1];
          pl.renderX = this.lerp(pl.renderX ?? latest.x, latest.x, this.lerpPos);
          pl.renderY = this.lerp(pl.renderY ?? latest.y, latest.y, this.lerpPos);
          pl.renderAngle = this.interpolateAngle(pl.renderAngle ?? 0, latest.angle, this.lerpAngleFactor);
        }
      } else {
        // No snapshots available, use direct lerp only - no stale prediction blend
        const alpha = this.lerpPos;
        if (pl.renderX === undefined) {
          pl.renderX = pl.x;
          pl.renderY = pl.y;
          pl.renderAngle = pl.angle || 0;
        } else {
          pl.renderX = this.lerp(pl.renderX, pl.x, alpha);
          pl.renderY = this.lerp(pl.renderY, pl.y, alpha);
          pl.renderAngle = this.interpolateAngle(pl.renderAngle || 0, pl.angle || 0, this.lerpAngleFactor);
        }
      }
    }
  }

  /**
   * Update walk animation frames
   * @param {object} players - Player states
   */
  walkFrame(players) {
    for (const id in players) {
      const pl = players[id];
      const moved = Math.hypot(pl.x - (pl.prevX ?? pl.x), pl.y - (pl.prevY ?? pl.y)) > 0.35;
      if (moved) pl.walkFrame = ((pl.walkFrame || 0) + 1) % 24;
      else pl.walkFrame = 0;
    }
  }

  /**
   * Clear snapshots for disconnected player
   * @param {string} playerId - Player ID
   */
  clearPlayer(playerId) {
    this.snapshots.delete(playerId);
  }

  /**
   * Clear all snapshots
   */
  clear() {
    this.snapshots.clear();
  }

  /**
   * Get interpolation statistics
   * @returns {object} Statistics
   */
  getStats() {
    return {
      trackedPlayers: this.snapshots.size,
      totalSnapshots: Array.from(this.snapshots.values()).reduce((sum, arr) => sum + arr.length, 0),
      avgSnapshotsPerPlayer: this.snapshots.size > 0 
        ? Array.from(this.snapshots.values()).reduce((sum, arr) => sum + arr.length, 0) / this.snapshots.size 
        : 0,
      interpolationDelay: this.interpolationDelay
    };
  }
}

/**
 * Spinbot: при isSpinning=true угол крутится +1.2 рад/тик, WASD сохраняет линейный вектор.
 */
class SpinController {
  constructor() {
    this.isSpinning = false;
    this.spinRate = 1.2;
  }

  setActive(active) {
    this.isSpinning = !!active;
  }

  /** Перехват угла — возвращает true если spinbot активен */
  applyAngle(player, mouseAngle) {
    if (!this.isSpinning) {
      player.angle = mouseAngle;
      return mouseAngle;
    }
    player.angle = (player.angle || 0) + this.spinRate;
    while (player.angle > Math.PI) player.angle -= Math.PI * 2;
    while (player.angle < -Math.PI) player.angle += Math.PI * 2;
    return player.angle;
  }
}

if (typeof window !== 'undefined') {
  window.StateInterpolator = StateInterpolator;
  window.SpinController = SpinController;
}

if (typeof module !== 'undefined') {
  module.exports = { StateInterpolator, SpinController };
}