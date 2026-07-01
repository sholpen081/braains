/**
 * Generic Object Pool for zero-allocation memory management
 * Eliminates GC pressure by reusing objects instead of creating new ones
 * Memory Complexity: O(poolSize) constant
 * Allocation Complexity: O(1) with pool, O(n) if pool exhausted
 */
class ObjectPool {
  /**
   * @param {Function} factory - Function to create new objects: () => T
   * @param {Function} reset - Function to reset objects: (obj: T) => void
   * @param {number} initialSize - Initial pool size
   * @param {number} maxSize - Maximum pool size (0 = unlimited)
   */
  constructor(factory, reset, initialSize = 50, maxSize = 0) {
    this.factory = factory;
    this.reset = reset;
    this.pool = [];
    this.active = new Set();
    this.maxSize = maxSize;
    this.hits = 0;
    this.misses = 0;

    // Pre-populate pool
    for (let i = 0; i < initialSize; i++) {
      this.pool.push(factory());
    }
  }

  /**
   * Acquire an object from the pool
   * @returns {object} Pooled object
   */
  acquire() {
    if (this.pool.length > 0) {
      this.hits++;
      const obj = this.pool.pop();
      this.active.add(obj);
      return obj;
    }
    this.misses++;
    if (this.maxSize > 0 && this.active.size >= this.maxSize) {
      throw new Error('Object pool exhausted');
    }
    const obj = this.factory();
    this.active.add(obj);
    return obj;
  }

  /**
   * Release an object back to the pool
   * @param {object} obj - Object to release
   */
  release(obj) {
    if (!this.active.has(obj)) return;
    
    this.active.delete(obj);
    this.reset(obj);
    
    if (this.maxSize === 0 || this.pool.length < this.maxSize) {
      this.pool.push(obj);
    }
  }

  /**
   * Release all active objects back to pool
   */
  releaseAll() {
    for (const obj of this.active) {
      this.reset(obj);
      if (this.maxSize === 0 || this.pool.length < this.maxSize) {
        this.pool.push(obj);
      }
    }
    this.active.clear();
  }

  /**
   * Get pool statistics
   * @returns {object} Statistics
   */
  getStats() {
    return {
      poolSize: this.pool.length,
      activeCount: this.active.size,
      hitRate: this.hits + this.misses > 0 ? this.hits / (this.hits + this.misses) : 0,
      hits: this.hits,
      misses: this.misses
    };
  }
}

/**
 * Specialized pool for projectiles
 */
class ProjectilePool {
  constructor(initialSize = 100, maxSize = 500) {
    this.pool = new ObjectPool(
      () => ({
        id: null,
        ownerId: null,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        angle: 0,
        life: 0,
        type: 'potato',
        active: false
      }),
      (p) => {
        p.id = null;
        p.ownerId = null;
        p.x = 0;
        p.y = 0;
        p.vx = 0;
        p.vy = 0;
        p.angle = 0;
        p.life = 0;
        p.type = 'potato';
        p.active = false;
      },
      initialSize,
      maxSize
    );
  }

  acquire() {
    return this.pool.acquire();
  }

  release(projectile) {
    this.pool.release(projectile);
  }

  getStats() {
    return this.pool.getStats();
  }
}

/**
 * Specialized pool for particle effects
 */
class ParticlePool {
  constructor(initialSize = 200, maxSize = 1000) {
    this.pool = new ObjectPool(
      () => ({
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        life: 0,
        maxLife: 0,
        color: '#ffffff',
        size: 1,
        type: 'spark'
      }),
      (p) => {
        p.x = 0;
        p.y = 0;
        p.vx = 0;
        p.vy = 0;
        p.life = 0;
        p.maxLife = 0;
        p.color = '#ffffff';
        p.size = 1;
        p.type = 'spark';
      },
      initialSize,
      maxSize
    );
  }

  acquire() {
    return this.pool.acquire();
  }

  release(particle) {
    this.pool.release(particle);
  }

  getStats() {
    return this.pool.getStats();
  }
}

/**
 * Specialized pool for collision results
 * Reused in collision detection to avoid array allocations
 */
class CollisionResultPool {
  constructor(initialSize = 50, maxSize = 200) {
    this.pool = new ObjectPool(
      () => ({
        entityA: null,
        entityB: null,
        normalX: 0,
        normalY: 0,
        penetration: 0,
        contactX: 0,
        contactY: 0
      }),
      (r) => {
        r.entityA = null;
        r.entityB = null;
        r.normalX = 0;
        r.normalY = 0;
        r.penetration = 0;
        r.contactX = 0;
        r.contactY = 0;
      },
      initialSize,
      maxSize
    );
  }

  acquire() {
    return this.pool.acquire();
  }

  release(result) {
    this.pool.release(result);
  }

  getStats() {
    return this.pool.getStats();
  }
}

module.exports = { ObjectPool, ProjectilePool, ParticlePool, CollisionResultPool };
