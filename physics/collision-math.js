/**
 * Математика столкновений для 2D физики (круг, AABB, OBB, сектор).
 */
class CollisionMath {
  /** Пересечение двух кругов: dist² <= (r1+r2)² */
  static circleCircle(ax, ay, ar, bx, by, br) {
    const dx = ax - bx;
    const dy = ay - by;
    const rr = ar + br;
    return dx * dx + dy * dy <= rr * rr;
  }

  /** Круг vs AABB — ближайшая точка на прямоугольнике */
  static circleAabb(cx, cy, r, ax, ay, aw, ah) {
    const closestX = Math.max(ax, Math.min(cx, ax + aw));
    const closestY = Math.max(ay, Math.min(cy, ay + ah));
    const dx = cx - closestX;
    const dy = cy - closestY;
    return dx * dx + dy * dy < r * r;
  }

  /** Круг vs AABB с разрешением столкновения — возвращает нормаль и глубину проникновения */
  static circleAabbResolve(cx, cy, r, ax, ay, aw, ah) {
    const closestX = Math.max(ax, Math.min(cx, ax + aw));
    const closestY = Math.max(ay, Math.min(cy, ay + ah));
    const dx = cx - closestX;
    const dy = cy - closestY;
    const distSq = dx * dx + dy * dy;
    
    if (distSq >= r * r) return null; // Нет столкновения
    
    const dist = Math.sqrt(distSq);
    const penetration = r - dist;
    
    // Если центр круга внутри прямоугольника, выталкиваем по ближайшей грани
    if (dist < 1e-6) {
      const leftDist = cx - ax;
      const rightDist = ax + aw - cx;
      const topDist = cy - ay;
      const bottomDist = ay + ah - cy;
      const minDist = Math.min(leftDist, rightDist, topDist, bottomDist);
      
      if (minDist === leftDist) return { nx: -1, ny: 0, penetration: leftDist + r };
      if (minDist === rightDist) return { nx: 1, ny: 0, penetration: rightDist + r };
      if (minDist === topDist) return { nx: 0, ny: -1, penetration: topDist + r };
      return { nx: 0, ny: 1, penetration: bottomDist + r };
    }
    
    // Нормаль от точки контакта к центру круга
    const nx = dx / dist;
    const ny = dy / dist;
    
    return { nx, ny, penetration };
  }

  /** Spring-elastic collision resolution with separation vector */
  static circleAabbSpringResolve(cx, cy, r, ax, ay, aw, ah, maxPenetration = 2) {
    const closestX = Math.max(ax, Math.min(cx, ax + aw));
    const closestY = Math.max(ay, Math.min(cy, ay + ah));
    const dx = cx - closestX;
    const dy = cy - closestY;
    const distSq = dx * dx + dy * dy;
    
    // No collision if circle is outside AABB
    if (distSq >= r * r) return null;
    
    const dist = Math.sqrt(distSq);
    const penetration = r - dist;
    
    // Clamp penetration to max allowed for spring effect
    const clampedPenetration = Math.min(penetration, maxPenetration);
    
    // If center is inside rectangle, push to nearest face
    if (dist < 1e-6) {
      const leftDist = cx - ax;
      const rightDist = ax + aw - cx;
      const topDist = cy - ay;
      const bottomDist = ay + ah - cy;
      const minDist = Math.min(leftDist, rightDist, topDist, bottomDist);
      
      if (minDist === leftDist) return { nx: -1, ny: 0, penetration: Math.min(leftDist + r, maxPenetration) };
      if (minDist === rightDist) return { nx: 1, ny: 0, penetration: Math.min(rightDist + r, maxPenetration) };
      if (minDist === topDist) return { nx: 0, ny: -1, penetration: Math.min(topDist + r, maxPenetration) };
      return { nx: 0, ny: 1, penetration: Math.min(bottomDist + r, maxPenetration) };
    }
    
    // Normal from contact point to circle center
    const nx = dx / dist;
    const ny = dy / dist;
    
    return { nx, ny, penetration: clampedPenetration };
  }

  /**
   * Rigid MTV (Minimum Translation Vector) collision resolution
   * Server-side ONLY - enforces hard mathematical separation
   * No soft penetration, no spring effects - pure rigid physics
   * @param {number} cx - Circle center X
   * @param {number} cy - Circle center Y
   * @param {number} r - Circle radius
   * @param {number} ax - AABB X
   * @param {number} ay - AABB Y
   * @param {number} aw - AABB width
   * @param {number} ah - AABB height
   * @returns {object|null} Collision data with MTV {nx, ny, penetration}
   */
  static circleAabbMtvResolve(cx, cy, r, ax, ay, aw, ah) {
    // Find closest point on AABB to circle center
    const closestX = Math.max(ax, Math.min(cx, ax + aw));
    const closestY = Math.max(ay, Math.min(cy, ay + ah));
    
    // Calculate distance vector from closest point to circle center
    const distX = cx - closestX;
    const distY = cy - closestY;
    const distSq = distX * distX + distY * distY;
    
    // No collision if circle is outside AABB
    if (distSq >= r * r) return null;
    
    const dist = Math.sqrt(distSq);
    const penetration = r - dist;
    
    // If circle center is inside AABB (dist ~ 0), push to nearest face
    let nx, ny;
    if (dist < 1e-6) {
      const leftDist = cx - ax;
      const rightDist = ax + aw - cx;
      const topDist = cy - ay;
      const bottomDist = ay + ah - cy;
      const minDist = Math.min(leftDist, rightDist, topDist, bottomDist);
      
      if (minDist === leftDist) { nx = -1; ny = 0; }
      else if (minDist === rightDist) { nx = 1; ny = 0; }
      else if (minDist === topDist) { nx = 0; ny = -1; }
      else { nx = 0; ny = 1; }
    } else {
      // Normal from closest point to circle center
      nx = distX / dist;
      ny = distY / dist;
    }
    
    return { nx, ny, penetration };
  }

  /** Linear interpolation helper */
  static lerp(a, b, t) {
    return a + (b - a) * t;
  }

  /**
   * Project velocity onto wall tangent for smooth sliding
   * @param {number} velocityX - Input velocity X
   * @param {number} velocityY - Input velocity Y
   * @param {number} normalX - Wall normal X
   * @param {number} normalY - Wall normal Y
   * @returns {object} Tangent velocity {x, y}
   */
  static projectVelocityToTangent(velocityX, velocityY, normalX, normalY) {
    // Calculate dot product of velocity and normal
    const dotProduct = velocityX * normalX + velocityY * normalY;
    
    // Remove normal component (project onto tangent plane)
    const tangentX = velocityX - normalX * dotProduct;
    const tangentY = velocityY - normalY * dotProduct;
    
    return { x: tangentX, y: tangentY };
  }

  /**
   * Нормаль столкновения OBB–Circle.
   * Находим ближайшую точку на OBB к центру круга, нормаль = normalize(circleCenter - closestPoint).
   * Это направление минимального проникновения для импульса отскока.
   */
  static circleObbNormal(cx, cy, obbCx, obbCy, halfW, halfH, obbAngle) {
    const cos = Math.cos(-obbAngle);
    const sin = Math.sin(-obbAngle);
    const lx = (cx - obbCx) * cos - (cy - obbCy) * sin;
    const ly = (cx - obbCx) * sin + (cy - obbCy) * cos;
    const clampX = Math.max(-halfW, Math.min(halfW, lx));
    const clampY = Math.max(-halfH, Math.min(halfH, ly));
    let nx = lx - clampX;
    let ny = ly - clampY;
    const len = Math.hypot(nx, ny);
    if (len < 1e-6) {
      nx = lx > 0 ? 1 : -1;
      ny = ly > 0 ? 1 : -1;
      const nLen = Math.hypot(nx, ny) || 1;
      nx /= nLen;
      ny /= nLen;
    } else {
      nx /= len;
      ny /= len;
    }
    const wx = nx * Math.cos(obbAngle) - ny * Math.sin(obbAngle);
    const wy = nx * Math.sin(obbAngle) + ny * Math.cos(obbAngle);
    return { x: wx, y: wy };
  }

  /**
   * Импульс трения (Friction Impulse): Jt = -μ · Jn · tangent
   * tangent — перпендикуляр к нормали контакта, μ — коэффициент трения.
   */
  static frictionImpulse(normalX, normalY, relVelX, relVelY, mu) {
    const jn = -(relVelX * normalX + relVelY * normalY);
    const tx = -normalY;
    const ty = normalX;
    const vt = relVelX * tx + relVelY * ty;
    const jt = -mu * jn * (vt >= 0 ? 1 : -1);
    return { x: tx * jt, y: ty * jt };
  }

  /**
   * Передача крутящего момента (Torque): τ = r × F
   * r — вектор от центра масс до точки контакта, F — сила удара.
   */
  static torqueFromContact(forceX, forceY, contactRx, contactRy) {
    return contactRx * forceY - contactRy * forceX;
  }

  /** Точка в секторе (Cone Trigger): дистанция ≤ range и угол ≤ halfAngle */
  static pointInSector(px, py, ox, oy, facing, range, halfAngleRad) {
    const dx = px - ox;
    const dy = py - oy;
    const distSq = dx * dx + dy * dy;
    if (distSq > range * range) return false;
    const ang = Math.atan2(dy, dx);
    let diff = ang - facing;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return Math.abs(diff) <= halfAngleRad;
  }

  static aabbOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }

  /**
   * Axis-separated AABB collision resolution for smooth sliding
   * Splits movement into X and Y axes independently to prevent sticking
   * @param {number} x - Current X position
   * @param {number} y - Current Y position
   * @param {number} vx - Velocity X
   * @param {number} vy - Velocity Y
   * @param {number} size - Player size (assumes square hitbox)
   * @param {Array} walls - Array of wall objects with {x, y, w, h}
   * @returns {object} New position {x, y, vx, vy} with resolved collisions
   */
  static resolveAxisSeparatedCollision(x, y, vx, vy, size, walls) {
    const halfSize = size / 2;
    const playerAABB = {
      x: x - halfSize,
      y: y - halfSize,
      w: size,
      h: size
    };

    // Try X movement first
    let newX = x + vx;
    let newVx = vx;
    let newVy = vy;
    let newY = y;

    const testAABB_X = {
      x: newX - halfSize,
      y: y - halfSize,
      w: size,
      h: size
    };

    let collisionX = false;
    for (const wall of walls) {
      if (this.aabbOverlap(testAABB_X.x, testAABB_X.y, testAABB_X.w, testAABB_X.h,
                           wall.x, wall.y, wall.w, wall.h)) {
        collisionX = true;
        break;
      }
    }

    if (collisionX) {
      newVx = 0;
      newX = x;
    }

    // Try Y movement with resolved X position
    newY = y + vy;
    const testAABB_Y = {
      x: newX - halfSize,
      y: newY - halfSize,
      w: size,
      h: size
    };

    let collisionY = false;
    for (const wall of walls) {
      if (this.aabbOverlap(testAABB_Y.x, testAABB_Y.y, testAABB_Y.w, testAABB_Y.h,
                           wall.x, wall.y, wall.w, wall.h)) {
        collisionY = true;
        break;
      }
    }

    if (collisionY) {
      newVy = 0;
      newY = y;
    }

    return { x: newX, y: newY, vx: newVx, vy: newVy };
  }

  /**
   * Continuous collision detection for high-speed movement
   * Prevents tunneling through walls at high velocities
   * @param {number} x - Current X position
   * @param {number} y - Current Y position
   * @param {number} vx - Velocity X
   * @param {number} vy - Velocity Y
   * @param {number} size - Player size
   * @param {Array} walls - Array of wall objects
   * @returns {object} New position with resolved collisions
   */
  static continuousCollisionDetection(x, y, vx, vy, size, walls) {
    const maxSteps = Math.ceil(Math.max(Math.abs(vx), Math.abs(vy)) / size) + 1;
    const stepVx = vx / maxSteps;
    const stepVy = vy / maxSteps;

    let currentX = x;
    let currentY = y;
    let remainingVx = vx;
    let remainingVy = vy;

    for (let i = 0; i < maxSteps; i++) {
      const result = this.resolveAxisSeparatedCollision(
        currentX, currentY, stepVx, stepVy, size, walls
      );
      currentX = result.x;
      currentY = result.y;
      
      if (result.vx === 0) remainingVx = 0;
      if (result.vy === 0) remainingVy = 0;
    }

    return { x: currentX, y: currentY, vx: remainingVx, vy: remainingVy };
  }
}

module.exports = { CollisionMath };