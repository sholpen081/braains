/**
 * Spatial Hash Grid for O(1) spatial queries
 * Eliminates O(N²) collision detection by partitioning space into grid cells
 * Memory Complexity: O(N) where N is number of entities
 * Query Complexity: O(1) average, O(K) where K is entities in query region
 */
class SpatialHash {
  constructor(cellSize = 64) {
    this.cellSize = cellSize;
    this.grid = new Map(); // Map<cellKey, Set<entityId>>
    this.entities = new Map(); // Map<entityId, {x, y, radius, type, data}>
  }

  /**
   * Convert world coordinates to cell key
   * @param {number} x - World X coordinate
   * @param {number} y - World Y coordinate
   * @returns {string} Cell key in format "x,y"
   */
  _getCellKey(x, y) {
    const cx = Math.floor(x / this.cellSize);
    const cy = Math.floor(y / this.cellSize);
    return `${cx},${cy}`;
  }

  /**
   * Get all cells that an entity occupies
   * @param {number} x - Entity X
   * @param {number} y - Entity Y
   * @param {number} radius - Entity radius
   * @returns {string[]} Array of cell keys
   */
  _getOccupiedCells(x, y, radius) {
    const cells = [];
    const minX = Math.floor((x - radius) / this.cellSize);
    const maxX = Math.floor((x + radius) / this.cellSize);
    const minY = Math.floor((y - radius) / this.cellSize);
    const maxY = Math.floor((y + radius) / this.cellSize);

    for (let cx = minX; cx <= maxX; cx++) {
      for (let cy = minY; cy <= maxY; cy++) {
        cells.push(`${cx},${cy}`);
      }
    }
    return cells;
  }

  /**
   * Insert entity into spatial hash
   * @param {string} id - Entity ID
   * @param {number} x - Entity X
   * @param {number} y - Entity Y
   * @param {number} radius - Entity radius
   * @param {string} type - Entity type ('player', 'wall', 'furniture', 'projectile')
   * @param {object} data - Additional entity data
   */
  insert(id, x, y, radius, type, data = {}) {
    // Remove from old cells if exists
    this.remove(id);

    // Store entity data
    this.entities.set(id, { x, y, radius, type, data });

    // Add to occupied cells
    const cells = this._getOccupiedCells(x, y, radius);
    for (const cellKey of cells) {
      if (!this.grid.has(cellKey)) {
        this.grid.set(cellKey, new Set());
      }
      this.grid.get(cellKey).add(id);
    }
  }

  /**
   * Remove entity from spatial hash
   * @param {string} id - Entity ID
   */
  remove(id) {
    const entity = this.entities.get(id);
    if (!entity) return;

    const cells = this._getOccupiedCells(entity.x, entity.y, entity.radius);
    for (const cellKey of cells) {
      const cell = this.grid.get(cellKey);
      if (cell) {
        cell.delete(id);
        if (cell.size === 0) {
          this.grid.delete(cellKey);
        }
      }
    }

    this.entities.delete(id);
  }

  /**
   * Update entity position
   * @param {string} id - Entity ID
   * @param {number} newX - New X position
   * @param {number} newY - New Y position
   */
  update(id, newX, newY) {
    const entity = this.entities.get(id);
    if (!entity) return;

    // Remove from old cells
    const oldCells = this._getOccupiedCells(entity.x, entity.y, entity.radius);
    for (const cellKey of oldCells) {
      const cell = this.grid.get(cellKey);
      if (cell) {
        cell.delete(id);
        if (cell.size === 0) {
          this.grid.delete(cellKey);
        }
      }
    }

    // Update entity data
    entity.x = newX;
    entity.y = newY;

    // Add to new cells
    const newCells = this._getOccupiedCells(newX, newY, entity.radius);
    for (const cellKey of newCells) {
      if (!this.grid.has(cellKey)) {
        this.grid.set(cellKey, new Set());
      }
      this.grid.get(cellKey).add(id);
    }
  }

  /**
   * Query entities within radius of a point
   * @param {number} x - Query X
   * @param {number} y - Query Y
   * @param {number} radius - Query radius
   * @param {string[]} [types] - Optional filter by entity types
   * @returns {Array<{id, x, y, radius, type, data}>} Matching entities
   */
  queryRadius(x, y, radius, types = null) {
    const results = [];
    const checked = new Set(); // Avoid duplicates
    const cells = this._getOccupiedCells(x, y, radius);

    for (const cellKey of cells) {
      const cell = this.grid.get(cellKey);
      if (!cell) continue;

      for (const id of cell) {
        if (checked.has(id)) continue;
        checked.add(id);

        const entity = this.entities.get(id);
        if (!entity) continue;

        if (types && !types.includes(entity.type)) continue;

        // Precise distance check
        const dx = entity.x - x;
        const dy = entity.y - y;
        const distSq = dx * dx + dy * dy;
        const maxDist = radius + entity.radius;

        if (distSq <= maxDist * maxDist) {
          results.push(entity);
        }
      }
    }

    return results;
  }

  /**
   * Query entities within AABB region
   * @param {number} x - Region X
   * @param {number} y - Region Y
   * @param {number} w - Region width
   * @param {number} h - Region height
   * @param {string[]} [types] - Optional filter by entity types
   * @returns {Array<{id, x, y, radius, type, data}>} Matching entities
   */
  queryAABB(x, y, w, h, types = null) {
    const results = [];
    const checked = new Set();

    const minX = Math.floor(x / this.cellSize);
    const maxX = Math.floor((x + w) / this.cellSize);
    const minY = Math.floor(y / this.cellSize);
    const maxY = Math.floor((y + h) / this.cellSize);

    for (let cx = minX; cx <= maxX; cx++) {
      for (let cy = minY; cy <= maxY; cy++) {
        const cellKey = `${cx},${cy}`;
        const cell = this.grid.get(cellKey);
        if (!cell) continue;

        for (const id of cell) {
          if (checked.has(id)) continue;
          checked.add(id);

          const entity = this.entities.get(id);
          if (!entity) continue;

          if (types && !types.includes(entity.type)) continue;

          // AABB check
          if (entity.x + entity.radius > x && 
              entity.x - entity.radius < x + w &&
              entity.y + entity.radius > y && 
              entity.y - entity.radius < y + h) {
            results.push(entity);
          }
        }
      }
    }

    return results;
  }

  /**
   * Clear all entities from spatial hash
   */
  clear() {
    this.grid.clear();
    this.entities.clear();
  }

  /**
   * Get statistics for debugging
   * @returns {object} Statistics
   */
  getStats() {
    return {
      totalEntities: this.entities.size,
      totalCells: this.grid.size,
      avgEntitiesPerCell: this.entities.size / (this.grid.size || 1),
      cellSize: this.cellSize
    };
  }
}

module.exports = { SpatialHash };
