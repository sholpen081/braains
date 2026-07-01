// Sprite loading from actual image files (braains.io original sprites)
const SPRITE_SIZE = 48;
const SPRITE_CACHE = { 
  human: null, 
  greenZombie: null, 
  redZombie: null,
  tilesheet: null,
  loaded: false,
  loadErrors: []
};

// Sprite image paths (relative to public folder - using /assets route)
const SPRITE_PATHS = {
  human: '/assets/images/1588201026472_Human Man Person.png',
  greenZombie: '/assets/images/1737913774842_green_zombie.png',
  redZombie: '/assets/images/1737913796039_red_zombie.png',
  tilesheet: '/assets/images/1763501136378_tilesheet_complete.webp'
};

// Tile sheet configuration from original game.json (exact 2022 values)
const TILE_SHEET_CONFIG = {
  columns: 27,
  rows: 20,
  tileWidth: 64,
  tileHeight: 64,
  firstGid: 1,
  imageWidth: 1728,
  imageHeight: 1280
};

function drawTopDownCharacter(ctx, pal, isZombie, walkFrame) {
  const s = SPRITE_SIZE;
  const cx = s / 2;
  const cy = s / 2;
  const legSpread = walkFrame ? 5 : 1;
  const bob = walkFrame ? -1 : 0;
  const type = pal.type || 'civilian';

  // Shadow
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath();
  ctx.ellipse(cx + 2, cy + 14, 14, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  // Left arm (points forward/right when rotated)
  ctx.fillStyle = pal.shirt;
  ctx.beginPath();
  ctx.ellipse(cx + 14, cy - 2 + bob, 6, 4, 0.4, 0, Math.PI * 2);
  ctx.fill();

  // Legs (alternate stride when walking)
  ctx.fillStyle = pal.pants;
  ctx.fillRect(cx - 9 - legSpread, cy + 4 + bob, 7, 12);
  ctx.fillRect(cx + 2 + legSpread, cy + 4 - bob, 7, 12);
  ctx.fillStyle = pal.shoes;
  ctx.fillRect(cx - 10 - legSpread, cy + 14 + bob, 9, 4);
  ctx.fillRect(cx + 1 + legSpread, cy + 14 - bob, 9, 4);

  // Torso
  ctx.fillStyle = pal.shirt;
  ctx.beginPath();
  ctx.ellipse(cx, cy, 11, 13, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.15)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Accessories on torso
  if (pal.badge && type === 'police') {
    ctx.fillStyle = '#ffd700';
    ctx.beginPath();
    ctx.arc(cx + 4, cy - 3, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#b8860b';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  if (pal.tie && type === 'business') {
    ctx.fillStyle = pal.tie;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 5);
    ctx.lineTo(cx - 3, cy + 5);
    ctx.lineTo(cx + 3, cy + 5);
    ctx.closePath();
    ctx.fill();
  }
  if (pal.stethoscope && type === 'doctor') {
    ctx.strokeStyle = '#757575';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx - 5, cy - 2);
    ctx.lineTo(cx - 8, cy + 8);
    ctx.moveTo(cx + 5, cy - 2);
    ctx.lineTo(cx + 8, cy + 8);
    ctx.stroke();
    ctx.fillStyle = '#757575';
    ctx.beginPath();
    ctx.arc(cx, cy - 2, 2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Head
  ctx.fillStyle = pal.skin;
  ctx.beginPath();
  ctx.arc(cx, cy - 12, 10, 0, Math.PI * 2);
  ctx.fill();

  // Hair
  ctx.fillStyle = pal.hair;
  ctx.beginPath();
  ctx.arc(cx, cy - 14, 9, Math.PI, 0);
  ctx.fill();

  // Hats
  if (pal.hat === 'nurse') {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(cx, cy - 18, 11, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e91e63';
    ctx.fillRect(cx - 2, cy - 20, 4, 4);
  } else if (pal.hat === 'firefighter') {
    ctx.fillStyle = '#d84315';
    ctx.beginPath();
    ctx.arc(cx, cy - 16, 10, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = '#ffeb3b';
    ctx.fillRect(cx - 8, cy - 17, 16, 2);
  } else if (pal.hat === 'hardhat') {
    ctx.fillStyle = '#ff9800';
    ctx.beginPath();
    ctx.arc(cx, cy - 15, 9, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = '#ffb74d';
    ctx.fillRect(cx - 9, cy - 15, 18, 2);
  }

  // Glasses
  if (pal.glasses && type === 'scientist') {
    ctx.strokeStyle = '#212121';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx - 4, cy - 13, 3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + 4, cy - 13, 3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 1, cy - 13);
    ctx.lineTo(cx + 1, cy - 13);
    ctx.stroke();
  }

  // Headband for athlete
  if (pal.headband && type === 'athlete') {
    ctx.strokeStyle = '#ff5722';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 9, cy - 14);
    ctx.lineTo(cx + 9, cy - 14);
    ctx.stroke();
  }

  if (isZombie) {
    ctx.strokeStyle = '#b71c1c';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 5, cy - 14); ctx.lineTo(cx - 1, cy - 10); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 1, cy - 14); ctx.lineTo(cx - 5, cy - 10); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx + 5, cy - 14); ctx.lineTo(cx + 1, cy - 10); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx + 1, cy - 14); ctx.lineTo(cx + 5, cy - 10); ctx.stroke();
    ctx.fillStyle = '#69f0ae';
    ctx.beginPath();
    ctx.arc(cx + 2, cy - 6, 2.5, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(cx - 4, cy - 13, 2.5, 0, Math.PI * 2);
    ctx.arc(cx + 4, cy - 13, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1a237e';
    ctx.beginPath();
    ctx.arc(cx - 3, cy - 13, 1.5, 0, Math.PI * 2);
    ctx.arc(cx + 5, cy - 13, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Right arm
  ctx.fillStyle = pal.shirt;
  ctx.beginPath();
  ctx.ellipse(cx + 10, cy + 4, 5, 4, -0.3, 0, Math.PI * 2);
  ctx.fill();
}

function buildSprite(palette, isZombie, walkFrame) {
  const c = document.createElement('canvas');
  c.width = SPRITE_SIZE;
  c.height = SPRITE_SIZE;
  drawTopDownCharacter(c.getContext('2d'), palette, isZombie, walkFrame);
  return c;
}

// Promise-based Asset Manager with detailed telemetry
class AssetManager {
  constructor() {
    this.assets = {};
    this.loaded = false;
    this.loadErrors = [];
    this.totalAssets = 0;
    this.loadedCount = 0;
  }

  loadAsset(name, path) {
    return new Promise((resolve, reject) => {
      console.log(`[ASSET MANAGER] Loading: ${name} from ${path}`);
      
      const img = new Image();
      img.crossOrigin = 'anonymous'; // Handle CORS if needed
      
      img.onload = () => {
        this.loadedCount++;
        this.assets[name] = img;
        console.log(`[ASSET MANAGER] ✓ Loaded: ${name} (${img.width}x${img.height}) - ${this.loadedCount}/${this.totalAssets}`);
        
        if (this.loadedCount === this.totalAssets) {
          this.loaded = true;
          if (this.loadErrors.length === 0) {
            console.log('[ASSET MANAGER] ✓✓✓ ALL ASSETS LOADED SUCCESSFULLY ✓✓✓');
          } else {
            console.warn('[ASSET MANAGER] ⚠ All assets loaded but with errors:', this.loadErrors);
          }
        }
        resolve(img);
      };
      
      img.onerror = (e) => {
        const errorMsg = `CRITICAL: Failed to load "${name}" from path: "${path}"`;
        console.error(`[ASSET MANAGER] ✗ ${errorMsg}`, e);
        this.loadErrors.push({ name, path, error: e });
        this.loadedCount++;
        
        if (this.loadedCount === this.totalAssets) {
          this.loaded = true;
          console.error('[ASSET MANAGER] ✗ Asset loading completed with errors:', this.loadErrors);
        }
        reject(new Error(errorMsg));
      };
      
      img.src = path;
    });
  }

  async loadAll(assetPaths) {
    this.totalAssets = Object.keys(assetPaths).length;
    this.loadedCount = 0;
    this.loadErrors = [];
    this.loaded = false;
    
    console.log(`[ASSET MANAGER] Starting load of ${this.totalAssets} assets...`);
    
    const loadPromises = Object.entries(assetPaths).map(([name, path]) => 
      this.loadAsset(name, path).catch(err => {
        // Continue loading other assets even if one fails
        console.warn(`[ASSET MANAGER] Continuing despite error loading ${name}`);
      })
    );
    
    await Promise.all(loadPromises);
    return this.loaded;
  }

  get(name) {
    return this.assets[name];
  }

  isReady() {
    return this.loaded;
  }
}

// Global asset manager instance
const assetManager = new AssetManager();

function initSprites() {
  if (assetManager.isReady()) return;
  assetManager.loadAll(SPRITE_PATHS);
}

function getPlayerSprite(p, walkFrame) {
  initSprites();
  if (p.role === 'zombie') {
    // Use green zombie by default, could add red zombie variant
    return assetManager.get('greenZombie') || assetManager.get('human');
  }
  return assetManager.get('human');
}

// Convert tile ID to sprite sheet coordinates - exact size
function getTileCoordinates(tileId) {
  if (tileId === 0) return null;
  
  const adjustedId = tileId - TILE_SHEET_CONFIG.firstGid;
  if (adjustedId < 0 || adjustedId >= TILE_SHEET_CONFIG.columns * TILE_SHEET_CONFIG.rows) return null;
  
  const column = adjustedId % TILE_SHEET_CONFIG.columns;
  const row = Math.floor(adjustedId / TILE_SHEET_CONFIG.columns);
  const tileSize = TILE_SHEET_CONFIG.tileWidth;
  
  return {
    x: column * tileSize,
    y: row * tileSize,
    width: tileSize,
    height: tileSize
  };
}

// Render tile from tile sheet with strict pixel-perfect rendering
function drawTile(ctx, tileId, screenX, screenY, tileSize = 64) {
  const tilesheet = assetManager.get('tilesheet');
  if (!tilesheet || !tilesheet.complete) {
    console.warn('[RENDER] Tilesheet not ready, skipping tile render');
    return;
  }
  
  const tileCoords = getTileCoordinates(tileId);
  if (!tileCoords) return;
  
  // Apply inner padding to source rectangle to prevent texture bleeding from adjacent tiles
  // Source coordinates (from tilesheet) - shrink by 0.1px on all sides to prevent bleeding
  const sx = Math.round(tileCoords.x) + 0.1;
  const sy = Math.round(tileCoords.y) + 0.1;
  const sw = Math.round(tileCoords.width) - 0.2;
  const sh = Math.round(tileCoords.height) - 0.2;
  
  // Destination coordinates (screen) - must be exact integers with 0.5px expansion to seal seams
  const dx = Math.round(screenX);
  const dy = Math.round(screenY);
  const dw = Math.round(tileSize) + 0.5; // Add 0.5px to seal sub-pixel texture seams
  const dh = Math.round(tileSize) + 0.5; // Add 0.5px to seal sub-pixel texture seams
  
  ctx.drawImage(tilesheet, sx, sy, sw, sh, dx, dy, dw, dh);
}

// Render complete map layer with proper layer sorting
function renderMapLayer(ctx, layerData, camX, camY, canvasWidth, canvasHeight) {
  const tilesheet = assetManager.get('tilesheet');
  if (!layerData || !tilesheet) {
    console.warn('[RENDER] Cannot render map layer - tilesheet not ready');
    return;
  }
  
  // Set pixelated rendering once per layer (not per tile)
  ctx.imageSmoothingEnabled = false;
  
  const tileSize = TILE_SHEET_CONFIG.tileWidth;
  const mapWidth = layerData[0].length;
  const mapHeight = layerData.length;
  
  // Round camera position to nearest integer to prevent sub-pixel drift
  const roundedCamX = Math.round(camX);
  const roundedCamY = Math.round(camY);
  
  // Calculate visible tile range (culling for performance) with integer math
  const startCol = Math.max(0, Math.floor(roundedCamX / tileSize));
  const endCol = Math.min(mapWidth, Math.ceil((roundedCamX + canvasWidth) / tileSize));
  const startRow = Math.max(0, Math.floor(roundedCamY / tileSize));
  const endRow = Math.min(mapHeight, Math.ceil((roundedCamY + canvasHeight) / tileSize));
  
  for (let y = startRow; y < endRow; y++) {
    for (let x = startCol; x < endCol; x++) {
      const tileId = layerData[y][x];
      if (tileId === 0) continue;
      
      // Calculate screen position with strict integer rounding
      const screenX = Math.round(x * tileSize - roundedCamX);
      const screenY = Math.round(y * tileSize - roundedCamY);
      drawTile(ctx, tileId, screenX, screenY, tileSize);
    }
  }
}