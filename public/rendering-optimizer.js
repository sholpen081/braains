/**
 * Rendering Pipeline Optimizer with Batching and Context State Management
 * Minimizes GPU/CPU context switching and maximizes draw call efficiency
 * Reduces draw calls by batching similar render operations
 */
class RenderingOptimizer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    
    // Context state tracking
    this.currentState = {
      fillStyle: null,
      strokeStyle: null,
      lineWidth: null,
      font: null,
      textAlign: null,
      textBaseline: null,
      imageSmoothingEnabled: null,
      globalAlpha: null,
      shadowColor: null,
      shadowBlur: null
    };
    
    // Batch queues
    this.fillRectBatch = [];
    this.strokeRectBatch = [];
    this.textBatch = [];
    this.imageBatch = [];
    this.circleBatch = [];
    
    // Batch thresholds
    this.maxBatchSize = 100;
    
    // Performance statistics
    this.stats = {
      drawCalls: 0,
      contextSwitches: 0,
      batchedDraws: 0,
      individualDraws: 0
    };
  }

  /**
   * Set context state only if changed (minimizes state changes)
   * @param {string} property - Context property name
   * @param {*} value - New value
   */
  setState(property, value) {
    if (this.currentState[property] !== value) {
      this.ctx[property] = value;
      this.currentState[property] = value;
      this.stats.contextSwitches++;
    }
  }

  /**
   * Batch fillRect operations
   * @param {number} x - X position
   * @param {number} y - Y position
   * @param {number} w - Width
   * @param {number} h - Height
   * @param {string} color - Fill color
   */
  batchFillRect(x, y, w, h, color) {
    this.fillRectBatch.push({ x, y, w, h, color });
    if (this.fillRectBatch.length >= this.maxBatchSize) {
      this.flushFillRectBatch();
    }
  }

  /**
   * Flush fillRect batch
   */
  flushFillRectBatch() {
    if (this.fillRectBatch.length === 0) return;

    // Group by color to minimize state changes
    const colorGroups = new Map();
    for (const rect of this.fillRectBatch) {
      if (!colorGroups.has(rect.color)) {
        colorGroups.set(rect.color, []);
      }
      colorGroups.get(rect.color).push(rect);
    }

    for (const [color, rects] of colorGroups) {
      this.setState('fillStyle', color);
      for (const rect of rects) {
        // Apply Math.floor() to coordinates and add 0.5px to dimensions to seal sub-pixel seams
        this.ctx.fillRect(Math.floor(rect.x), Math.floor(rect.y), Math.floor(rect.w) + 0.5, Math.floor(rect.h) + 0.5);
      }
    }

    this.stats.batchedDraws += this.fillRectBatch.length;
    this.fillRectBatch = [];
  }

  /**
   * Batch strokeRect operations
   * @param {number} x - X position
   * @param {number} y - Y position
   * @param {number} w - Width
   * @param {number} h - Height
   * @param {string} color - Stroke color
   * @param {number} lineWidth - Line width
   */
  batchStrokeRect(x, y, w, h, color, lineWidth = 1) {
    this.strokeRectBatch.push({ x, y, w, h, color, lineWidth });
    if (this.strokeRectBatch.length >= this.maxBatchSize) {
      this.flushStrokeRectBatch();
    }
  }

  /**
   * Flush strokeRect batch
   */
  flushStrokeRectBatch() {
    if (this.strokeRectBatch.length === 0) return;

    // Group by color and line width
    const groups = new Map();
    for (const rect of this.strokeRectBatch) {
      const key = `${rect.color}_${rect.lineWidth}`;
      if (!groups.has(key)) {
        groups.set(key, []);
      }
      groups.get(key).push(rect);
    }

    for (const [key, rects] of groups) {
      const [color, lineWidth] = key.split('_');
      this.setState('strokeStyle', color);
      this.setState('lineWidth', parseFloat(lineWidth));
      for (const rect of rects) {
        // Apply Math.floor() to coordinates and add 0.5px to dimensions to seal sub-pixel seams
        this.ctx.strokeRect(Math.floor(rect.x), Math.floor(rect.y), Math.floor(rect.w) + 0.5, Math.floor(rect.h) + 0.5);
      }
    }

    this.stats.batchedDraws += this.strokeRectBatch.length;
    this.strokeRectBatch = [];
  }

  /**
   * Batch text operations
   * @param {string} text - Text to draw
   * @param {number} x - X position
   * @param {number} y - Y position
   * @param {string} color - Text color
   * @param {string} font - Font string
   * @param {string} align - Text alignment
   * @param {string} baseline - Text baseline
   */
  batchText(text, x, y, color, font, align = 'left', baseline = 'alphabetic') {
    this.textBatch.push({ text, x, y, color, font, align, baseline });
    if (this.textBatch.length >= this.maxBatchSize) {
      this.flushTextBatch();
    }
  }

  /**
   * Flush text batch
   */
  flushTextBatch() {
    if (this.textBatch.length === 0) return;

    // Group by font, color, align, baseline
    const groups = new Map();
    for (const text of this.textBatch) {
      const key = `${text.font}_${text.color}_${text.align}_${text.baseline}`;
      if (!groups.has(key)) {
        groups.set(key, []);
      }
      groups.get(key).push(text);
    }

    for (const [key, texts] of groups) {
      const [font, color, align, baseline] = key.split('_');
      this.setState('font', font);
      this.setState('fillStyle', color);
      this.setState('textAlign', align);
      this.setState('textBaseline', baseline);
      for (const t of texts) {
        this.ctx.fillText(t.text, t.x, t.y);
      }
    }

    this.stats.batchedDraws += this.textBatch.length;
    this.textBatch = [];
  }

  /**
   * Batch circle operations
   * @param {number} x - Center X
   * @param {number} y - Center Y
   * @param {number} radius - Radius
   * @param {string} color - Fill color
   */
  batchCircle(x, y, radius, color) {
    this.circleBatch.push({ x, y, radius, color });
    if (this.circleBatch.length >= this.maxBatchSize) {
      this.flushCircleBatch();
    }
  }

  /**
   * Flush circle batch
   */
  flushCircleBatch() {
    if (this.circleBatch.length === 0) return;

    // Group by color
    const colorGroups = new Map();
    for (const circle of this.circleBatch) {
      if (!colorGroups.has(circle.color)) {
        colorGroups.set(circle.color, []);
      }
      colorGroups.get(circle.color).push(circle);
    }

    for (const [color, circles] of colorGroups) {
      this.setState('fillStyle', color);
      this.ctx.beginPath();
      for (const circle of circles) {
        this.ctx.moveTo(circle.x + circle.radius, circle.y);
        this.ctx.arc(circle.x, circle.y, circle.radius, 0, Math.PI * 2);
      }
      this.ctx.fill();
    }

    this.stats.batchedDraws += this.circleBatch.length;
    this.circleBatch = [];
  }

  /**
   * Batch image operations (texture atlas support)
   * @param {Image} image - Image to draw
   * @param {number} sx - Source X
   * @param {number} sy - Source Y
   * @param {number} sw - Source width
   * @param {number} sh - Source height
   * @param {number} dx - Destination X
   * @param {number} dy - Destination Y
   * @param {number} dw - Destination width
   * @param {number} dh - Destination height
   */
  batchImage(image, sx, sy, sw, sh, dx, dy, dw, dh) {
    this.imageBatch.push({ image, sx, sy, sw, sh, dx, dy, dw, dh });
    if (this.imageBatch.length >= this.maxBatchSize) {
      this.flushImageBatch();
    }
  }

  /**
   * Flush image batch
   */
  flushImageBatch() {
    if (this.imageBatch.length === 0) return;

    // Group by image
    const imageGroups = new Map();
    for (const img of this.imageBatch) {
      if (!imageGroups.has(img.image)) {
        imageGroups.set(img.image, []);
      }
      imageGroups.get(img.image).push(img);
    }

    for (const [image, images] of imageGroups) {
      for (const img of images) {
        // Apply inner padding to source rectangle to prevent texture bleeding from adjacent tiles
        // Source coordinates: shrink by 0.1px on all sides, destination: expand by 0.5px to seal seams
        this.ctx.drawImage(img.image, Math.floor(img.sx) + 0.1, Math.floor(img.sy) + 0.1, Math.floor(img.sw) - 0.2, Math.floor(img.sh) - 0.2, Math.floor(img.dx), Math.floor(img.dy), Math.floor(img.dw) + 0.5, Math.floor(img.dh) + 0.5);
      }
    }

    this.stats.batchedDraws += this.imageBatch.length;
    this.imageBatch = [];
  }

  /**
   * Flush all batches
   */
  flushAll() {
    this.flushFillRectBatch();
    this.flushStrokeRectBatch();
    this.flushTextBatch();
    this.flushCircleBatch();
    this.flushImageBatch();
  }

  /**
   * Reset context state to defaults
   */
  resetState() {
    this.ctx.fillStyle = '#000000';
    this.ctx.strokeStyle = '#000000';
    this.ctx.lineWidth = 1;
    this.ctx.font = '12px Arial';
    this.ctx.textAlign = 'left';
    this.ctx.textBaseline = 'alphabetic';
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.globalAlpha = 1.0;
    this.ctx.shadowColor = 'transparent';
    this.ctx.shadowBlur = 0;

    this.currentState = {
      fillStyle: '#000000',
      strokeStyle: '#000000',
      lineWidth: 1,
      font: '12px Arial',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      imageSmoothingEnabled: true,
      globalAlpha: 1.0,
      shadowColor: 'transparent',
      shadowBlur: 0
    };
  }

  /**
   * Begin optimized render frame
   */
  beginFrame() {
    this.ctx.save();
    this.stats.drawCalls = 0;
    this.stats.contextSwitches = 0;
    this.stats.batchedDraws = 0;
    this.stats.individualDraws = 0;
  }

  /**
   * End optimized render frame
   */
  endFrame() {
    this.flushAll();
    this.ctx.restore();
  }

  /**
   * Get performance statistics
   * @returns {object} Statistics
   */
  getStats() {
    return {
      ...this.stats,
      batchEfficiency: this.stats.batchedDraws > 0 
        ? this.stats.batchedDraws / (this.stats.batchedDraws + this.stats.individualDraws) 
        : 0,
      pendingBatches: {
        fillRect: this.fillRectBatch.length,
        strokeRect: this.strokeRectBatch.length,
        text: this.textBatch.length,
        circle: this.circleBatch.length,
        image: this.imageBatch.length
      }
    };
  }

  /**
   * Clear all batches without rendering
   */
  clearBatches() {
    this.fillRectBatch = [];
    this.strokeRectBatch = [];
    this.textBatch = [];
    this.circleBatch = [];
    this.imageBatch = [];
  }
}

/**
 * Layer-based rendering system for optimal draw order
 */
class Layered渲染器 {
  constructor(canvas) {
    this.optimizer = new RenderingOptimizer(canvas);
    this.layers = new Map(); // Map<layerName, Array<renderFunction>>
    this.layerOrder = ['background', 'ground', 'walls', 'furniture', 'players', 'projectiles', 'particles', 'ui'];
  }

  /**
   * Add render function to a layer
   * @param {string} layerName - Layer name
   * @param {Function} renderFn - Render function
   */
  addToLayer(layerName, renderFn) {
    if (!this.layers.has(layerName)) {
      this.layers.set(layerName, []);
    }
    this.layers.get(layerName).push(renderFn);
  }

  /**
   * Render all layers in order
   */
  render() {
    this.optimizer.beginFrame();

    for (const layerName of this.layerOrder) {
      const layer = this.layers.get(layerName);
      if (layer) {
        for (const renderFn of layer) {
          renderFn(this.optimizer);
        }
      }
    }

    this.optimizer.endFrame();
  }

  /**
   * Clear a layer
   * @param {string} layerName - Layer name
   */
  clearLayer(layerName) {
    this.layers.set(layerName, []);
  }

  /**
   * Clear all layers
   */
  clearAllLayers() {
    for (const layerName of this.layerOrder) {
      this.layers.set(layerName, []);
    }
  }

  /**
   * Get rendering statistics
   * @returns {object} Statistics
   */
  getStats() {
    return this.optimizer.getStats();
  }
}

if (typeof window !== 'undefined') {
  window.RenderingOptimizer = RenderingOptimizer;
  window.LayeredRenderer = LayeredRenderer;
}

if (typeof module !== 'undefined') {
  module.exports = { RenderingOptimizer, LayeredRenderer };
}
