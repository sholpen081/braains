const SOCKET_OPTS = {
  autoConnect: false,
  reconnection: true,
  reconnectionAttempts: 20,
  reconnectionDelay: 500,
  transports: ['websocket', 'polling'],
};
const socket = io(
  window.location.protocol === 'file:' ? 'http://localhost:7860' : undefined,
  SOCKET_OPTS
);
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const mainMenu = document.getElementById('mainMenu');
const playBtn = document.getElementById('playBtn');

function resize() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
}

// Solid tile IDs for collision detection (must match server)
// Only wall layer tiles - exclude floor tiles (93,56,7,8,96,213,235,320,451,452,478,480,481,486,512, etc.)
const SOLID_TILE_IDS = new Set([19,20,109,110,111,112,113,114,115,118,119,120,121,122,123,124,136,137,138,139,141,142,145,146,147,148,149,150,151,237,238,239,280,281,282,283,284,285,286,307,308,309,310,311,312,313,433,434,435,459,460,461,487,514,515]);

window.addEventListener('resize', resize);
resize();

// Main menu handling
playBtn.addEventListener('click', () => {
  if (!socket.connected) {
    socket.connect();
  }
  // Emit joinGame event to actually join the game
  socket.emit('joinGame');
  mainMenu.classList.add('hidden');
  
  // Request game state after joining
  setTimeout(() => {
    if (socket.connected) {
      socket.emit('requestState');
    }
  }, 100);
});

function showMainMenu() {
  mainMenu.classList.remove('hidden');
}

// ASSET PRELOADER: Block game loop until all assets loaded
let assetsReady = false;
function checkAssetsReady() {
  // Check if map data is loaded (from map-data.js)
  const mapDataLoaded = typeof mapData !== 'undefined' && mapData.layers && mapData.layers.floor;
  
  if (assetManager.isReady() && BitmapFont.isReady() && mapDataLoaded) {
    assetsReady = true;
    console.log('[GAME LOOP] ✓ All assets ready, game loop can start');
    console.log('[GAME LOOP] ✓ Map data loaded:', mapDataLoaded);
  } else {
    if (!assetManager.isReady()) {
      console.log('[GAME LOOP] ⏳ Waiting for sprites to load...');
    }
    if (!BitmapFont.isReady()) {
      console.log('[GAME LOOP] ⏳ Waiting for bitmap font to load...');
    }
    if (!mapDataLoaded) {
      console.log('[GAME LOOP] ⏳ Waiting for map data to load...');
    }
    requestAnimationFrame(checkAssetsReady);
  }
}

initSprites();
BitmapFont.init();
checkAssetsReady();

const interpolator = new StateInterpolator();
const spinCtrl = new SpinController();
const ROUND_MAX_SECONDS = 120;

// Initialize interpolator with map data for predictive collision checking
if (typeof mapData !== 'undefined') {
  interpolator.setMapData(mapData);
}

function drawGameText(text, x, y, color, opts = {}) {
  if (BitmapFont.isReady()) {
    BitmapFont.draw(ctx, opts.font || 'verdanaBold', text, x, y, color, opts);
    return;
  }
  ctx.font = opts.fallbackFont || 'bold 12px Arial';
  ctx.textAlign = opts.align || 'left';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

// ── State ─────────────────────────────────────────────────
let myId = null, players = {}, myRole = 'human', myMoney = 0; // Start with 0 money to match server
let mySpeedMult = 1.00, myItem = null, gamePhase = 'waiting', roundTimer = 0;
let roundWinner = null, mySurviveStreak = 0;
let showShop = false, showSkinMenu = false, camX = 0, camY = 0;
let mouseX = window.innerWidth / 2, mouseY = window.innerHeight / 2;
let lastMoveSent = 0, lastRotateSent = 0;
let statusClearTimer = null, stateRetryTimer = null;
let mySkinIndex = parseInt(localStorage.getItem('braains_skin') || '0');
const keys = {};

// Camera interpolation state
let targetCamX = 0, targetCamY = 0;
const cameraSpeed = 0.12; // Lerp factor for smooth camera tracking

// Potato projectiles (client-side visual)
const potatoes = [];
const meleeSwings = [];
const explosions = [];
// Pill state
let pillActive = false, pillTimer = 0;
// Shotgun boost state
let shotgunBoost = false, shotgunBoostTimer = 0;

// ── Items (new Braains.io style) ──────────────────────────
const ITEMS = [
  {
    id: 'pill', name: 'Pill', cost: 500,
    desc: 'Drink to become immune to infection!',
    speedMult: 1.0, pushMult: 1.0,
    draw(c, x, y) {
      c.fillStyle = '#e91e63'; c.beginPath(); c.ellipse(x+10, y+10, 9, 6, 0.3, 0, Math.PI*2); c.fill();
      c.fillStyle = '#fff'; c.beginPath(); c.ellipse(x+10, y+10, 4, 5, 0.3, 0, Math.PI*2); c.fill();
    },
  },
  {
    id: 'stick', name: 'Stick', cost: 500,
    desc: 'Push small objects easily',
    speedMult: 1.0, pushMult: 2.0,
    draw(c, x, y) {
      c.strokeStyle = '#8d6e63'; c.lineWidth = 3;
      c.beginPath(); c.moveTo(x+2, y+18); c.lineTo(x+18, y+2); c.stroke();
    },
  },
  {
    id: 'crowbar', name: 'Crowbar', cost: 2000,
    desc: '+0.20 speed and drags objects',
    speedMult: 1.20, pushMult: 3.5,
    draw(c, x, y) {
      c.strokeStyle = '#90a4ae'; c.lineWidth = 4;
      c.beginPath(); c.moveTo(x+2, y+18); c.lineTo(x+18, y+2); c.stroke();
      c.beginPath(); c.moveTo(x+18, y+2); c.lineTo(x+22, y+8); c.stroke();
      c.beginPath(); c.moveTo(x+2, y+18); c.lineTo(x-2, y+14); c.stroke();
    },
  },
  {
    id: 'swordfish', name: 'Swordfish', cost: 2500,
    desc: 'Strong advantage dragging objects',
    speedMult: 1.08, pushMult: 6.0,
    draw(c, x, y) {
      c.fillStyle = '#29b6f6';
      c.beginPath(); c.moveTo(x, y+10); c.lineTo(x+22, y+6); c.lineTo(x+22, y+14); c.closePath(); c.fill();
      c.fillStyle = '#0288d1'; c.beginPath(); c.ellipse(x+19, y+10, 5, 7, 0, 0, Math.PI*2); c.fill();
    },
  },
  {
    id: 'potatogun', name: 'Potato Gun', cost: 3000,
    desc: 'Drag objects + shoot potatoes (-20pts each)',
    speedMult: 0.95, pushMult: 4.5,
    draw(c, x, y) {
      c.fillStyle = '#795548'; c.fillRect(x, y+6, 16, 8);
      c.fillStyle = '#a5d6a7'; c.beginPath(); c.ellipse(x+20, y+10, 6, 5, 0, 0, Math.PI*2); c.fill();
      c.fillStyle = '#ffcc80'; c.beginPath(); c.ellipse(x+26, y+10, 4, 4, 0, 0, Math.PI*2); c.fill();
    },
  },
  {
    id: 'shotgun', name: 'Shotgun', cost: 10000,
    desc: 'Click = speed boost, shoots through walls',
    speedMult: 1.0, pushMult: 2.0,
    draw(c, x, y) {
      c.fillStyle = '#546e7a'; c.fillRect(x, y+7, 20, 7);
      c.fillStyle = '#37474f'; c.fillRect(x+16, y+5, 8, 4); c.fillRect(x+16, y+11, 8, 4);
      c.fillStyle = '#78909c'; c.fillRect(x+2, y+9, 12, 3);
    },
  },
];

function getItemById(id) { return ITEMS.find(i => i.id === id) || null; }

function isPlayablePhase() {
  return gamePhase === 'sandbox' || gamePhase === 'waiting' || gamePhase === 'prep' || gamePhase === 'playing' || gamePhase === 'intermission';
}

function isMeleeItem(id) {
  return id === 'stick' || id === 'crowbar' || id === 'swordfish';
}

function bootstrapProvisionalPlayer() {
  // Don't create provisional player if in lobby
  if (!mainMenu.classList.contains('hidden')) {
    return false;
  }
  
  if (!socket.connected || !socket.id) return false;
  myId = socket.id;
  if (players[myId]) return true;
  // Original Braains.io spawn position from game.json
  const spawnX = 1500, spawnY = 2200;
  players[myId] = {
    id: myId,
    x: spawnX,
    y: spawnY,
    renderX: spawnX,
    renderY: spawnY,
    role: 'human',
    name: 'You',
    money: 0, // Match server (start with 0 money)
    size: 14.55, // Match server BASE_SIZE (increased by +0.15 from 14.4)
    angle: 0,
    skinIndex: mySkinIndex,
    speedMult: 1.0,
    itemId: null,
    pillActive: false,
    walkFrame: 0,
  };
  gamePhase = 'sandbox';
  syncLocalPlayer();
  updateHUD();
  console.log('[SPAWN] Provisional player created at original spawn position:', spawnX, spawnY);
  return true;
}

function scheduleStateRetry() {
  if (stateRetryTimer) return;
  stateRetryTimer = setInterval(() => {
    if (!socket.connected) return;
    if (players[myId]) {
      clearInterval(stateRetryTimer);
      stateRetryTimer = null;
      return;
    }
    bootstrapProvisionalPlayer();
    socket.emit('requestState');
  }, 800);
}

// ── World & Map (shared with server via Box2D) ────────────
// Use actual map dimensions from mapData if available, otherwise fallback
const getMapDimensions = () => {
  if (typeof mapData !== 'undefined' && mapData.width && mapData.height && mapData.tileSize) {
    return {
      W: mapData.width * mapData.tileSize,
      H: mapData.height * mapData.tileSize
    };
  }
  return { W: 2000, H: 1600 };
};
const mapDims = getMapDimensions();
const MAP = window.MAP_DATA || { 
  W: mapDims.W, 
  H: mapDims.H, 
  walls: [], interiors: [], furniture: [], trees: [], roads: [], decorations: [], 
  bw: 240, bh: 200, gx: 160, gy: 120 
};
const { W, H, walls, interiors, furniture, trees, roads, decorations, bw, bh, gx, gy } = MAP;

// ── Input → server Box2D sim ──────────────────────────────
function applyGameState(data) {
  if (!data) return;
  if (data.myId) myId = data.myId;
  if (data.players && typeof data.players === 'object') players = data.players;
  if (data.self) {
    const id = myId || data.self.id;
    if (id) players[id] = data.self;
  }
  if (data.map && data.map.furniture && furniture.length) {
    data.map.furniture.forEach((src) => {
      const f = furniture.find((x) => x.id === src.id);
      if (f) { f.x = src.x; f.y = src.y; f.ox = src.ox; f.oy = src.oy; }
    });
  }
  Object.values(players).forEach((pl) => {
    if (typeof pl.x === 'number' && typeof pl.y === 'number' && pl.renderX === undefined) {
      pl.renderX = pl.x;
      pl.renderY = pl.y;
    }
  });
  if (typeof data.gamePhase === 'string') gamePhase = data.gamePhase;
  if (typeof data.timer === 'number') roundTimer = data.timer;
}

function applyPlayerState(data) {
  applyGameState(data);
}

function syncRenderPositions(currentTime = performance.now()) {
  interpolator.update(players, (id) => id === myId, currentTime);
  interpolator.walkFrame(players);
}

function drawRoundTimerBar() {
  const timerEl = document.getElementById('timer');
  if (gamePhase !== 'playing' || roundTimer <= 0) {
    timerEl.style.display = 'none';
    return;
  }
  timerEl.style.display = 'none';

  const barW = Math.min(400, canvas.width * 0.4);
  const barH = 24;
  const barX = (canvas.width - barW) / 2;
  const barY = 12;
  const pad = 3;
  const innerW = barW - pad * 2;
  const innerH = barH - pad * 2;
  const pct = Math.max(0, Math.min(1, roundTimer / ROUND_MAX_SECONDS));
  const fillColor = pct > 0.5 ? '#4caf50' : pct > 0.25 ? '#ff9800' : '#f44336';
  const label = roundTimer + 's left';

  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.72)';
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, barH, 5);
    ctx.fill();
  } else {
    ctx.fillRect(barX, barY, barW, barH);
  }

  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(barX + pad, barY + pad, innerW, innerH);

  if (pct > 0.001) {
    ctx.fillStyle = fillColor;
    ctx.fillRect(barX + pad, barY + pad, Math.max(2, innerW * pct), innerH);
  }

  const textY = barY + barH / 2;
  if (BitmapFont.isReady()) {
    drawGameText(label, canvas.width / 2, textY - 5, '#ffffff', {
      font: 'verdanaBold', scale: 0.3, align: 'center', stroke: true,
    });
  } else {
    ctx.font = 'bold 13px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#000';
    ctx.strokeText(label, canvas.width / 2, textY);
    ctx.fillStyle = '#fff';
    ctx.fillText(label, canvas.width / 2, textY);
  }
  ctx.restore();
}

function setPlayerPos(id, x, y, angle) {
  if (!players[id]) return;
  players[id].x = x;
  players[id].y = y;
  if (typeof angle === 'number') players[id].angle = angle;
  if (players[id].renderX === undefined) {
    players[id].renderX = x;
    players[id].renderY = y;
  }
}
function getMoveInput() {
  let dx = 0, dy = 0;
  if (keys.KeyW || keys.ArrowUp) dy -= 1;
  if (keys.KeyS || keys.ArrowDown) dy += 1;
  if (keys.KeyA || keys.ArrowLeft) dx -= 1;
  if (keys.KeyD || keys.ArrowRight) dx += 1;
  return { dx, dy };
}

// ── Facing ────────────────────────────────────────────────
function updateFacing() {
  if (!myId || !players[myId]) return;
  const p = players[myId];
  const sz = p.size || 22;
  const mouseAngle = Math.atan2(
    mouseY - ((p.y) + sz / 2 - camY),
    mouseX - ((p.x) + sz / 2 - camX)
  );
  // Only mouse controls rotation - spin controller disabled
  const angle = mouseAngle;
  
  // Client-side prediction: update local angle immediately for instant feedback
  p.angle = angle;
  
  const now = performance.now();
  // Send rotation more frequently (20ms instead of 40ms) for smoother response
  if (now - lastRotateSent > 20) {
    lastRotateSent = now;
    socket.emit('rotate', { angle });
  }
}

// ── Movement (Box2D on server — client sends input) ───────
let lastFrameTime = performance.now();
function movePlayer() {
  if (!myId) {
    if (socket.connected) bootstrapProvisionalPlayer();
    if (!myId || !players[myId]) return;
  }
  if (!players[myId]) {
    bootstrapProvisionalPlayer();
    if (!players[myId]) return;
  }

  // Calculate delta-time for smooth movement
  const currentTime = performance.now();
  const deltaTime = (currentTime - lastFrameTime) / 1000; // Convert to seconds
  lastFrameTime = currentTime;

  syncRenderPositions(currentTime);

  if (pillActive && pillTimer > 0) pillTimer -= deltaTime * 60; // Scale by 60fps

  if (shotgunBoost) {
    shotgunBoostTimer -= deltaTime * 60;
    if (shotgunBoostTimer <= 0) shotgunBoost = false;
  }

  updateFacing();
  const { dx, dy } = getMoveInput();
  const me = players[myId];
  const now = performance.now();
  if (now - lastMoveSent > 1000 / 60) {
    lastMoveSent = now;
    
    // Use binary protocol (Opcode 1: Player Control)
    const buffer = new ArrayBuffer(9);
    const view = new DataView(buffer);
    const uint8 = new Uint8Array(buffer);
    
    let offset = 0;
    uint8[offset++] = 1; // Opcode 1: PLAYER_CONTROL
    view.setInt8(offset++, Math.round(dx * 127));
    view.setInt8(offset++, Math.round(dy * 127));
    view.setFloat32(offset, players[myId].angle, true);
    
    socket.emit('message', buffer);
  }
}

// ── Shoot potato ──────────────────────────────────────────
function shootPotato() {
  if (!myId||!players[myId]||myItem?.id!=='potatogun'||gamePhase!=='playing') return;
  if (myMoney<20) { setStatus('Not enough points to shoot!'); setTimeout(()=>setStatus(''),1500); return; }
  const p=players[myId], sz=p.size||22;
  const angle=p.angle||0;
  potatoes.push({ x:p.x+sz/2, y:p.y+sz/2, vx:Math.cos(angle)*9, vy:Math.sin(angle)*9, life:60 });
  socket.emit('shootPotato');
}

// ── Shotgun boost ─────────────────────────────────────────
function activateShotgun() {
  if (!myId||!players[myId]||myItem?.id!=='shotgun') return;
  shotgunBoost=true; shotgunBoostTimer=40;
  const p=players[myId];
  socket.emit('shotgunBlast',{angle:p.angle||0});
  setStatus('💥 SHOTGUN BOOST!'); setTimeout(()=>setStatus(''),1000);
}

// ── Click handler ─────────────────────────────────────────
canvas.addEventListener('click', (e) => {
  if (showShop) {
    handleShopClick(e);
    return;
  }
  if (showSkinMenu) {
    handleSkinClick(e);
    return;
  }
  // Item use on click
  if (myItem?.id === 'pill') {
    if (gamePhase !== 'playing' && gamePhase !== 'sandbox') { setStatus('Use pill during a round!'); setTimeout(() => setStatus(''), 1500); return; }
    socket.emit('usePill');
    return;
  }
  if (myItem?.id==='potatogun') { shootPotato(); return; }
  if (myItem?.id==='shotgun'&&gamePhase==='playing') { activateShotgun(); return; }
  if (isMeleeItem(myItem?.id) && gamePhase === 'playing') {
    socket.emit('meleeAttack');
    // Check if melee attack hits a destructible wall
    const p = players[myId];
    if (p) {
      const sz = p.size || 18;
      const cx = p.x + sz / 2;
      const cy = p.y + sz / 2;
      const angle = p.angle || 0;
      const range = myItem?.id === 'swordfish' ? 80 : myItem?.id === 'crowbar' ? 65 : 50;
      
      // Check for destructible walls in range
      for (const wall of walls) {
        if (!wall.destructible) continue;
        // Simple AABB check for wall in melee range
        const wallCenterX = wall.x + wall.w / 2;
        const wallCenterY = wall.y + wall.h / 2;
        const dist = Math.hypot(wallCenterX - cx, wallCenterY - cy);
        
        if (dist < range + Math.max(wall.w, wall.h) / 2) {
          // Check if wall is in attack direction
          const toWallAngle = Math.atan2(wallCenterY - cy, wallCenterX - cx);
          const angleDiff = Math.abs(toWallAngle - angle);
          const normalizedDiff = Math.abs(((angleDiff + Math.PI) % (2 * Math.PI)) - Math.PI);
          
          if (normalizedDiff < Math.PI / 4) {
            // Wall is in attack cone - damage it
            const damage = myItem?.id === 'swordfish' ? 35 : myItem?.id === 'crowbar' ? 25 : 20;
            socket.emit('damageWall', { wallId: wall.id, damage });
            break;
          }
        }
      }
    }
    return;
  }
});

function handleShopClick(e) {
  const sw=420, sh=ITEMS.length*70+100;
  const sx=canvas.width/2-sw/2, sy=canvas.height/2-sh/2;
  const mx=e.clientX, my=e.clientY;
  ITEMS.forEach((item,i) => {
    const iy=sy+70+i*70;
    if (mx>sx+12&&mx<sx+sw-12&&my>iy&&my<iy+62) {
      if (myRole!=='human') { setStatus('Zombies cannot buy items!'); setTimeout(()=>setStatus(''),2000); return; }
      if (myItem?.id===item.id) return;
      if (myMoney<item.cost) { setStatus('Not enough points! Need $'+item.cost); setTimeout(()=>setStatus(''),2000); return; }
      
      // Use binary protocol (Opcode 2: Shop Purchase)
      const buffer = new ArrayBuffer(33);
      const uint8 = new Uint8Array(buffer);
      uint8[0] = 2; // Opcode 2: SHOP_PURCHASE
      
      const encoder = new TextEncoder();
      const idBytes = encoder.encode(item.id);
      for (let i = 0; i < 32; i++) {
        uint8[i + 1] = idBytes[i] || 0;
      }
      
      socket.emit('message', buffer);
    }
  });
}

function handleSkinClick(e) {
  const skinsPerRow = 5;
  const skinSize = 50;
  const padding = 10;
  const sw = skinsPerRow * (skinSize + padding) + padding * 2;
  const sh = Math.ceil(SKIN_PALETTES.length / skinsPerRow) * (skinSize + padding) + padding * 2 + 60;
  const sx = canvas.width / 2 - sw / 2;
  const sy = canvas.height / 2 - sh / 2;
  const mx = e.clientX, my = e.clientY;

  SKIN_PALETTES.forEach((skin, i) => {
    const col = i % skinsPerRow;
    const row = Math.floor(i / skinsPerRow);
    const skinX = sx + padding + col * (skinSize + padding);
    const skinY = sy + padding + 60 + row * (skinSize + padding);

    if (mx > skinX && mx < skinX + skinSize && my > skinY && my < skinY + skinSize) {
      mySkinIndex = i;
      localStorage.setItem('braains_skin', i);
      if (players[myId]) {
        players[myId].skinIndex = i;
      }
      setStatus('Skin selected!'); setTimeout(() => setStatus(''), 1500);
    }
  });
}

// ── Input ─────────────────────────────────────────────────
window.addEventListener('keydown', (e) => {
  keys[e.code]=true;
  if (e.code==='KeyB') {
    if (myRole==='human') showShop=!showShop;
    else { setStatus('Zombies cannot use the shop!'); setTimeout(()=>setStatus(''),1500); }
  }
  if (e.code==='KeyK') {
    showSkinMenu=!showSkinMenu;
    if(showShop) showShop=false;
  }
  if (e.code==='Escape') { showShop=false; showSkinMenu=false; }
  if (e.code==='KeyG') { if(myRole==='human'&&myItem){myItem=null;socket.emit('dropItem');updateHUD();} }
  if (['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', (e) => { keys[e.code]=false; });
canvas.addEventListener('mousemove', (e) => { mouseX=e.clientX; mouseY=e.clientY; });

// ── Draw sprite with Box2D rotation ───────────────────────────────
// Visual spring state for local player wall soft-sink
let wallSpringState = { offsetX: 0, offsetY: 0, velocityX: 0, velocityY: 0 };

function drawSprite(p, id) {
  // Braains.io original: score-based scaling with strict bounding box
  // Base: 18.4x18.4 pixels at 0 points, max 31x31 pixels at 1000 points (67% increase)
  // Formula: baseSize * (1 + Math.min(score, 1000) * scalingFactor)
  const baseSize = 18.4;
  const score = p.money || 0;
  const clampedScore = Math.min(score, 1000); // Cap scaling at 1000 points
  const scalingFactor = 0.00067; // 0.067% per point for 67% increase at 1000 points
  const sz = baseSize * (1 + clampedScore * scalingFactor);
  
  // RIGID physics coordinates - no visual offset in physics
  let px = p.renderX ?? p.x ?? 0;
  let py = p.renderY ?? p.y ?? 0;
  
  // Visual soft-sink effect with under-damped spring response
  // Check if local player is holding movement key toward colliding wall
  const isMe = id === myId;
  if (isMe && typeof mapData !== 'undefined' && mapData.layers && mapData.layers.walls) {
    const input = getMoveInput();
    const isMoving = input.dx !== 0 || input.dy !== 0;
    
    // Critically damped spring constants for smooth visual response without oscillation
    const SPRING_STIFFNESS = 0.6;
    const SPRING_DAMPING = 2 * Math.sqrt(SPRING_STIFFNESS); // ≈1.55, critically damped
    const MAX_VISUAL_OFFSET = 1.0; // Reduced from 2.5 for less noticeable offset
    const dt = 1 / 60;
    
    let targetOffsetX = 0;
    let targetOffsetY = 0;
    let hasWallCollision = false;
    let collisionNormalX = 0;
    let collisionNormalY = 0;
    
    if (isMoving) {
      const walls = mapData.layers.walls;
      const tileSize = mapData.tileSize || 64;
      const r = sz / 2;
      const radiusTiles = Math.ceil(r / tileSize);
      
      const centerCol = Math.floor(px / tileSize);
      const centerRow = Math.floor(py / tileSize);
      
      // Check for wall collision
      for (let dy = -radiusTiles; dy <= radiusTiles; dy++) {
        for (let dx = -radiusTiles; dx <= radiusTiles; dx++) {
          const checkRow = centerRow + dy;
          const checkCol = centerCol + dx;
          
          if (checkRow < 0 || checkRow >= walls.length || checkCol < 0 || checkCol >= walls[0].length) {
            continue;
          }
          
          const tileId = walls[checkRow][checkCol];
          if (tileId !== 0 && SOLID_TILE_IDS.has(tileId)) {
            const tileX = checkCol * tileSize;
            const tileY = checkRow * tileSize;
            const inset = 8; // Match server's 8px inset for consistency
            
            const closestX = Math.max(tileX + inset, Math.min(px + r/2, tileX + tileSize - inset));
            const closestY = Math.max(tileY + inset, Math.min(py + r/2, tileY + tileSize - inset));
            
            const distX = (px + r/2) - closestX;
            const distY = (py + r/2) - closestY;
            const distance = Math.hypot(distX, distY);
            
            if (distance < r && distance > 0) {
              hasWallCollision = true;
              collisionNormalX = distX / distance;
              collisionNormalY = distY / distance;
              break;
            }
          }
        }
        if (hasWallCollision) break;
      }
      
      // If colliding with wall and moving toward it, calculate target offset
      if (hasWallCollision) {
        const moveDirX = input.dx;
        const moveDirY = input.dy;
        const moveLen = Math.hypot(moveDirX, moveDirY) || 1;
        const normalizedMoveX = moveDirX / moveLen;
        const normalizedMoveY = moveDirY / moveLen;
        
        // Check if moving toward wall (dot product < 0)
        const dotProduct = normalizedMoveX * collisionNormalX + normalizedMoveY * collisionNormalY;
        
        if (dotProduct < -0.1) {
          // Moving into wall - set target offset
          const visualOffset = MAX_VISUAL_OFFSET * Math.abs(dotProduct);
          targetOffsetX = -collisionNormalX * visualOffset;
          targetOffsetY = -collisionNormalY * visualOffset;
        }
      }
    }
    
    // Apply under-damped spring physics to visual offset
    if (!isMoving && !hasWallCollision) {
      // Not moving and not colliding - spring back to zero
      targetOffsetX = 0;
      targetOffsetY = 0;
    }
    
    // Spring force: F = -k * x - c * v
    // The spring naturally moves toward targetOffset - no extra lerp needed
    const springForceX = -SPRING_STIFFNESS * (wallSpringState.offsetX - targetOffsetX) - SPRING_DAMPING * wallSpringState.velocityX;
    const springForceY = -SPRING_STIFFNESS * (wallSpringState.offsetY - targetOffsetY) - SPRING_DAMPING * wallSpringState.velocityY;
    
    // Update spring velocity
    wallSpringState.velocityX += springForceX * dt;
    wallSpringState.velocityY += springForceY * dt;
    
    // Update spring position
    wallSpringState.offsetX += wallSpringState.velocityX * dt;
    wallSpringState.offsetY += wallSpringState.velocityY * dt;
    
    // Apply visual offset to render position
    px += wallSpringState.offsetX;
    py += wallSpringState.offsetY;
  }
  
  const screenX = px + sz / 2 - camX;
  const screenY = py + sz / 2 - camY;
  const isZ = p.role === 'zombie', angle = p.renderAngle ?? p.angle ?? 0;
  const heldItem = isMe ? myItem : getItemById(p.itemId);

  // Shadow
  ctx.save();
  ctx.translate(Math.floor(screenX), Math.floor(screenY));
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath();
  ctx.ellipse(2, sz * 0.28, sz * 0.35, sz * 0.12, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Hitbox visualization - only for zombies (translucent red)
  ctx.save();
  ctx.translate(Math.floor(screenX), Math.floor(screenY));
  if (isZ) {
    // Zombie hitbox - translucent red
    ctx.strokeStyle = 'rgba(255, 0, 0, 0.3)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, sz / 2, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Character sprite with pixel-perfect center anchoring
  ctx.save();
  ctx.translate(Math.floor(screenX), Math.floor(screenY));
  ctx.rotate(angle + Math.PI / 2);
  const sprite = getPlayerSprite(p, Math.floor((p.walkFrame || 0) / 12) % 2);
  const scale = (sz / SPRITE_SIZE) * 1.7;
  const newSpriteWidth = SPRITE_SIZE * scale;
  const newSpriteHeight = SPRITE_SIZE * scale;
  
  if (sprite && sprite.complete && sprite.width > 0) {
    ctx.drawImage(sprite, -newSpriteWidth / 2, -newSpriteHeight / 2, newSpriteWidth, newSpriteHeight);
  } else {
    console.warn('[RENDER] Sprite not loaded for player', id, '- skipping render');
    ctx.strokeStyle = '#ff0000';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, sz / 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#ff0000';
    ctx.font = '10px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('X', 0, 4);
  }

  // Pill glow (self + other immune humans)
  if (!isZ && p.pillActive) {
    ctx.globalAlpha=0.35;
    ctx.fillStyle='#e91e63';
    ctx.beginPath(); ctx.arc(0,0,sz*0.7,0,Math.PI*2); ctx.fill();
    ctx.globalAlpha=1;
  }

  if (heldItem&&!isZ) {
    ctx.save(); ctx.translate(sz*0.35,0); ctx.rotate(-0.4); ctx.scale(0.9,0.9);
    heldItem.draw(ctx,0,-8); ctx.restore();
  }

  // Shotgun boost visual
  if (isMe&&shotgunBoost) {
    ctx.strokeStyle='#ff6f00'; ctx.lineWidth=3;
    ctx.setLineDash([4,2]);
    ctx.beginPath(); ctx.arc(0,0,sz/2+8,0,Math.PI*2); ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.restore();

  // Nickname rendering - OUTSIDE rotation matrix with absolute screen coordinates
  const name=p.name||'?';
  const nameY=Math.floor(screenY - newSpriteHeight/2 - 20);
  ctx.font='bold 14px Arial';
  ctx.textAlign='center';
  ctx.textBaseline='middle';
  ctx.strokeStyle='#000000';
  ctx.lineWidth=3;
  ctx.strokeText(name, Math.floor(screenX), nameY);
  ctx.fillStyle='#ffffff';
  ctx.fillText(name, Math.floor(screenX), nameY);
}

// ── Draw world ────────────────────────────────────────────
function draw() {
  const p = players[myId];
  if (p) {
    const px = p.renderX ?? p.x ?? 0;
    const py = p.renderY ?? p.y ?? 0;
    // Calculate target camera position
    targetCamX = px + (p.size || 18.4) / 2 - canvas.width / 2;
    targetCamY = py + (p.size || 18.4) / 2 - canvas.height / 2;
    // Clamp target to map bounds
    targetCamX = Math.max(0, Math.min(W - canvas.width, targetCamX));
    targetCamY = Math.max(0, Math.min(H - canvas.height, targetCamY));
    // Apply lerp interpolation for smooth camera tracking
    camX += (targetCamX - camX) * cameraSpeed;
    camY += (targetCamY - camY) * cameraSpeed;
    // Round to prevent subpixel rendering artifacts
    camX = Math.floor(camX);
    camY = Math.floor(camY);
  }

  // Draw black void background outside playable grid
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // LAYER 0: Base Ground (Grass, Asphalt roads from layer 'floor')
  if (typeof mapData !== 'undefined' && mapData.layers && mapData.layers.floor) {
    renderMapLayer(ctx, mapData.layers.floor, camX, camY, canvas.width, canvas.height);
  } else {
    // Map data not loaded - draw error indicator
    console.warn('[RENDER] Map data not loaded - cannot render floor layer');
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.font = '20px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('MAP DATA NOT LOADED', canvas.width / 2, canvas.height / 2);
  }

  // LAYER 1: Interior Floors (Wooden planks from layer 'floor2')
  if (typeof mapData !== 'undefined' && mapData.layers && mapData.layers.floor2) {
    renderMapLayer(ctx, mapData.layers.floor2, camX, camY, canvas.width, canvas.height);
  }

  // LAYER 2: Static Shadows and Decals (from original procedural system - REMOVED)
  // Legacy dirt paths removed - now using proper tile-based rendering from mapData

  // LAYER 3: Solid Walls and Obstacles (Collidable tiles from layer 'walls')
  if (typeof mapData !== 'undefined' && mapData.layers && mapData.layers.walls) {
    renderMapLayer(ctx, mapData.layers.walls, camX, camY, canvas.width, canvas.height);
  } else {
    // Fallback: legacy wall rendering
    interiors.forEach(r=>{
      const ix=Math.floor(r.x-camX), iy=Math.floor(r.y-camY);
      if(ix>canvas.width||iy>canvas.height||ix+r.w<0||iy+r.h<0) return;
      ctx.fillRect(ix,iy,r.w,r.h);
      // Translucent brown stripes removed - using proper tile-based rendering from mapData
      // ctx.fillStyle='#795548';
      // for(let y=0;y<r.h;y+=20){
      //   for(let x=0;x<r.w;x+=30){
      //     const offset=(Math.floor(y/20)%2)*15;
      //     ctx.fillRect(ix+x+offset,iy+y,28,18);
      //   }
      // }
      ctx.strokeStyle='#5d4037'; ctx.lineWidth=2; ctx.strokeRect(ix,iy,r.w,r.h);
    });

    walls.forEach(w=>{
      const wx=Math.floor(w.x-camX), wy=Math.floor(w.y-camY);
      if(wx>canvas.width||wy>canvas.height||wx+w.w<0||wy+w.h<0) return;
      ctx.fillStyle='#424242'; ctx.fillRect(wx,wy,w.w,w.h);
      ctx.fillStyle='#757575'; ctx.fillRect(wx,wy,w.w,4);
      ctx.fillStyle='#212121'; ctx.fillRect(wx,wy+w.h-4,w.w,4);
    });
  }

  // LAYER 4: Dynamic Entities (Trees, decorations from layer 'trees')
  if (window.mapData && window.mapData.layers && window.mapData.layers.trees) {
    renderMapLayer(ctx, window.mapData.layers.trees, camX, camY, canvas.width, canvas.height);
  } else {
    // Fallback: legacy tree/decoration rendering
    trees.forEach(t=>{
      const tx=t.x-camX, ty=t.y-camY;
      if(tx<-40||tx>canvas.width+40||ty<-40||ty>canvas.height+40) return;
      ctx.fillStyle='rgba(0,0,0,0.2)'; ctx.beginPath(); ctx.ellipse(tx+4,ty+26,14,6,0,0,Math.PI*2); ctx.fill();
      ctx.fillStyle='#5d4037'; ctx.fillRect(tx-3,ty+8,6,16);
      ctx.fillStyle='#2e7d32'; ctx.beginPath(); ctx.arc(tx,ty,20,0,Math.PI*2); ctx.fill();
      ctx.fillStyle='#388e3c'; ctx.beginPath(); ctx.arc(tx-4,ty-4,12,0,Math.PI*2); ctx.fill();
      ctx.fillStyle='#43a047'; ctx.beginPath(); ctx.arc(tx+3,ty-6,9,0,Math.PI*2); ctx.fill();
    });

    decorations.forEach(d => {
      const dx = d.x - camX;
      const dy = d.y - camY;
      if (dx < -20 || dx > canvas.width + 20 || dy < -20 || dy > canvas.height + 20) return;

      if (d.type === 'bush') {
        ctx.fillStyle='#4caf50';
        ctx.beginPath(); ctx.arc(dx, dy, 12, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle='#66bb6a';
        ctx.beginPath(); ctx.arc(dx - 3, dy - 2, 8, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle='#81c784';
        ctx.beginPath(); ctx.arc(dx + 2, dy - 3, 6, 0, Math.PI * 2); ctx.fill();
      } else if (d.type === 'pinkFlower') {
        ctx.fillStyle='#f48fb1';
        for (let i = 0; i < 5; i++) {
          const angle = (i / 5) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(dx + Math.cos(angle) * 4, dy + Math.sin(angle) * 4, 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle='#f06292';
        ctx.beginPath(); ctx.arc(dx, dy, 2, 0, Math.PI * 2); ctx.fill();
      } else if (d.type === 'blueFlower') {
        ctx.fillStyle='#90caf9';
        for (let i = 0; i < 5; i++) {
          const angle = (i / 5) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(dx + Math.cos(angle) * 4, dy + Math.sin(angle) * 4, 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle='#64b5f6';
        ctx.beginPath(); ctx.arc(dx, dy, 2, 0, Math.PI * 2); ctx.fill();
      }
    });
  }

  // LAYER 4: Dynamic Entities (Furniture - destructible environment)
  furniture.forEach(f=>{
    const fx=Math.floor(f.x-camX), fy=Math.floor(f.y-camY);
    if(fx>canvas.width||fy>canvas.height||fx+f.w<0||fy+f.h<0) return;
    ctx.fillStyle=f.color; ctx.fillRect(fx,fy,f.w,f.h);
    ctx.strokeStyle='rgba(0,0,0,0.4)'; ctx.lineWidth=1.5; ctx.strokeRect(fx,fy,f.w,f.h);
    ctx.fillStyle='rgba(255,255,255,0.12)'; ctx.fillRect(fx+3,fy+3,f.w-6,4);
  });

  // LAYER 5: Dynamic Entities (Human and Zombie sprites with Box2D rotation)
  // Viewport culling: only render players visible on screen
  const entries=Object.entries(players);
  entries.filter(([id,pl])=>{
    const px=pl.renderX??pl.x??0;
    const py=pl.renderY??pl.y??0;
    const screenX=px-camX;
    const screenY=py-camY;
    // Cull players outside viewport with 100px buffer
    return screenX>-100 && screenX<canvas.width+100 && screenY>-100 && screenY<canvas.height+100;
  }).forEach(([id,pl])=>{
    drawSprite(pl,id);
  });

  // LAYER 5: Particle effects and projectile vectors
  // Potatoes (projectiles)
  for (let i=potatoes.length-1;i>=0;i--) {
    const pt=potatoes[i];
    pt.x+=pt.vx; pt.y+=pt.vy; pt.life--;
    if(pt.life<=0){potatoes.splice(i,1);continue;}
    ctx.fillStyle='#8d6e63';
    ctx.beginPath(); ctx.arc(pt.x-camX,pt.y-camY,5,0,Math.PI*2); ctx.fill();
    ctx.fillStyle='#a5d6a7';
    ctx.beginPath(); ctx.arc(pt.x-camX-2,pt.y-camY-2,3,0,Math.PI*2); ctx.fill();
  }

  // LAYER 5: Active UI text elements
  // Timer bar (canvas-only — no duplicate HTML overlay)
  drawRoundTimerBar();

  // Round intermission overlay
  if (gamePhase === 'intermission' && roundTimer > 0) {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const title = roundWinner === 'humans' ? 'Survivors Win' : 'Zombie Wins';
    const titleColor = roundWinner === 'humans' ? '#69f0ae' : '#ef5350';
    drawGameText(title, canvas.width / 2, canvas.height / 2 - 28, titleColor, {
      font: 'verdanaBold', scale: 0.9, align: 'center', stroke: true, fallbackFont: 'bold 42px Arial',
    });
    drawGameText('Next round in ' + roundTimer + 's', canvas.width / 2, canvas.height / 2 + 18, '#ffffff', {
      font: 'verdanaBold', scale: 0.45, align: 'center', stroke: true, fallbackFont: 'bold 22px Arial',
    });
    if (roundWinner === 'zombies') {
      drawGameText('+' + 500 + ' pts — back as human', canvas.width / 2, canvas.height / 2 + 48, '#ffe53a', {
        font: 'verdana', scale: 0.32, align: 'center', stroke: true, fallbackFont: '16px Arial',
      });
    }
  }

  // Explosion visuals
  for (let i = explosions.length - 1; i >= 0; i--) {
    const ex = explosions[i];
    ex.life--;
    if (ex.life <= 0) { explosions.splice(i, 1); continue; }
    const alpha = ex.life / 12;
    ctx.globalAlpha = alpha * 0.5;
    ctx.fillStyle = '#ff9800';
    ctx.beginPath();
    ctx.arc(ex.x - camX, ex.y - camY, 50 * (1 - alpha * 0.5), 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Melee swing flash
  for (let i = meleeSwings.length - 1; i >= 0; i--) {
    const sw = meleeSwings[i];
    sw.life--;
    if (sw.life <= 0) { meleeSwings.splice(i, 1); continue; }
    const pl = players[sw.id];
    if (!pl) continue;
    const sz = pl.size || 22;
    const cx = (pl.renderX ?? pl.x) + sz / 2 - camX;
    const cy = (pl.renderY ?? pl.y) + sz / 2 - camY;
    const range = sw.itemId === 'swordfish' ? 80 : sw.itemId === 'crowbar' ? 65 : 50;
    const halfAngle = sw.itemId === 'crowbar' ? Math.PI / 7 : Math.PI / 8;
    ctx.globalAlpha = 0.22 * (sw.life / 6);
    ctx.fillStyle = '#fff59d';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, range, sw.angle - halfAngle, sw.angle + halfAngle);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  drawMinimap();
  if(showShop) drawShop();
  if(showSkinMenu) drawSkinMenu();
}

function drawMinimap() {
  const mw=150,mh=110,mx=canvas.width-160,my=canvas.height-120,sx=mw/W,sy=mh/H;
  ctx.fillStyle='rgba(0,0,0,0.65)'; ctx.fillRect(mx-2,my-2,mw+4,mh+4);
  ctx.fillStyle='#2e7d32'; ctx.fillRect(mx,my,mw,mh);
  ctx.fillStyle='#555';
  walls.forEach(w=>ctx.fillRect(mx+w.x*sx,my+w.y*sy,Math.max(1,w.w*sx),Math.max(1,w.h*sy)));
  for(const id in players){
    const pl=players[id];
    ctx.fillStyle=pl.role==='zombie'?'#69f0ae':(id===myId?'#ffff00':'#42a5f5');
    ctx.beginPath(); ctx.arc(mx+pl.x*sx,my+pl.y*sy,id===myId?3:2,0,Math.PI*2); ctx.fill();
  }
  ctx.strokeStyle='rgba(255,255,255,0.3)'; ctx.lineWidth=1; ctx.strokeRect(mx,my,mw,mh);
  drawGameText('MAP', mx+3, my+2, 'rgba(255,255,255,0.75)', { font:'verdanaBold', scale:0.22, stroke:true, fallbackFont:'9px Arial' });
}

function drawShop() {
  const sw=420, sh=ITEMS.length*70+110;
  const sx=canvas.width/2-sw/2, sy=canvas.height/2-sh/2;
  ctx.fillStyle='rgba(5,5,20,0.95)'; ctx.fillRect(sx,sy,sw,sh);
  ctx.strokeStyle='#ffd600'; ctx.lineWidth=3; ctx.strokeRect(sx,sy,sw,sh);

  drawGameText('SHOP', sx+sw/2, sy+12, '#ffd600', { font:'verdanaBold', scale:0.55, align:'center', stroke:true, fallbackFont:'bold 22px Arial' });
  drawGameText('Points: '+myMoney+'  |  Speed: x'+mySpeedMult.toFixed(2)+'  |  [B] close  |  [G] drop', sx+sw/2, sy+40, '#a5d6a7', { font:'verdana', scale:0.28, align:'center', stroke:true, fallbackFont:'12px Arial' });
  ctx.fillStyle='rgba(255,255,255,0.08)'; ctx.fillRect(sx+10,sy+54,sw-20,2);

  ITEMS.forEach((item,i) => {
    const iy=sy+68+i*70;
    const owned=myItem&&myItem.id===item.id;
    const canBuy=myMoney>=item.cost&&!owned&&myRole==='human';
    ctx.fillStyle=owned?'rgba(255,214,0,0.12)':canBuy?'rgba(255,255,255,0.04)':'rgba(40,40,40,0.1)';
    ctx.fillRect(sx+10,iy,sw-20,62);
    ctx.strokeStyle=owned?'#ffd600':canBuy?'rgba(255,255,255,0.15)':'rgba(60,60,60,0.3)';
    ctx.lineWidth=1; ctx.strokeRect(sx+10,iy,sw-20,62);

    // Icon
    ctx.save(); ctx.translate(sx+22,iy+12); item.draw(ctx,0,0); ctx.restore();

    // Name + desc
    ctx.textAlign='left';
    const nameColor=canBuy||owned?'#ffffff':'#888888';
    drawGameText(item.name, sx+58, iy+14, nameColor, { font:'verdanaBold', scale:0.34, stroke:true, fallbackFont:'bold 14px Arial' });

    if(item.speedMult!==1.0) {
      const badge=item.speedMult>1?'+'+((item.speedMult-1)*100).toFixed(0)+'% spd':'-'+((1-item.speedMult)*100).toFixed(0)+'% spd';
      const badgeColor=item.speedMult>1?'#69f0ae':'#ef9a9a';
      const nameW=BitmapFont.isReady()?BitmapFont.measure('verdanaBold', item.name, 0.34):ctx.measureText(item.name).width;
      drawGameText(badge, sx+58+nameW+8, iy+14, badgeColor, { font:'verdana', scale:0.24, stroke:true, fallbackFont:'10px Arial' });
    }

    drawGameText(item.desc, sx+58, iy+32, '#aaaaaa', { font:'verdana', scale:0.26, stroke:true, fallbackFont:'11px Arial' });

    if (item.id==='pill'||item.id==='potatogun'||item.id==='shotgun') {
      const hint=item.id==='pill'?'[Click] Drink':(item.id==='potatogun'?'[Click] Shoot (-20pts)':'[Click] Boost');
      drawGameText(hint, sx+58, iy+46, '#80cbc4', { font:'verdana', scale:0.22, stroke:true, fallbackFont:'10px Arial' });
    }

    ctx.textAlign='right';
    if(owned){
      drawGameText('EQUIPPED', sx+sw-16, iy+28, '#ffd600', { font:'verdanaBold', scale:0.3, align:'right', stroke:true, fallbackFont:'bold 13px Arial' });
    } else {
      drawGameText(item.cost+'pts', sx+sw-16, iy+16, canBuy?'#69f0ae':'#ef5350', { font:'verdanaBold', scale:0.34, align:'right', stroke:true, fallbackFont:'bold 15px Arial' });
      ctx.fillStyle=canBuy?'rgba(105,240,174,0.2)':'rgba(60,60,60,0.2)';
      ctx.fillRect(sx+sw-78, iy+30, 66, 22);
      drawGameText('BUY', sx+sw-16, iy+44, canBuy?'#69f0ae':'#555555', { font:'verdanaBold', scale:0.3, align:'right', stroke:true, fallbackFont:'bold 12px Arial' });
    }
  });
}

function drawSkinMenu() {
  const skinsPerRow = 5;
  const skinSize = 50;
  const padding = 10;
  const sw = skinsPerRow * (skinSize + padding) + padding * 2;
  const sh = Math.ceil(SKIN_PALETTES.length / skinsPerRow) * (skinSize + padding) + padding * 2 + 60;
  const sx = canvas.width / 2 - sw / 2;
  const sy = canvas.height / 2 - sh / 2;

  ctx.fillStyle = 'rgba(5, 5, 20, 0.95)';
  ctx.fillRect(sx, sy, sw, sh);
  ctx.strokeStyle = '#ffd600';
  ctx.lineWidth = 3;
  ctx.strokeRect(sx, sy, sw, sh);

  drawGameText('SKINS', sx + sw / 2, sy + 12, '#ffd600', {
    font: 'verdanaBold', scale: 0.55, align: 'center', stroke: true, fallbackFont: 'bold 22px Arial'
  });
  drawGameText('[K] close  |  Click to select', sx + sw / 2, sy + 40, '#a5d6a7', {
    font: 'verdana', scale: 0.28, align: 'center', stroke: true, fallbackFont: '12px Arial'
  });
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fillRect(sx + 10, sy + 54, sw - 20, 2);

  SKIN_PALETTES.forEach((skin, i) => {
    const col = i % skinsPerRow;
    const row = Math.floor(i / skinsPerRow);
    const skinX = sx + padding + col * (skinSize + padding);
    const skinY = sy + padding + 60 + row * (skinSize + padding);

    const isSelected = i === mySkinIndex;
    ctx.fillStyle = isSelected ? 'rgba(255, 214, 0, 0.2)' : 'rgba(255, 255, 255, 0.05)';
    ctx.fillRect(skinX, skinY, skinSize, skinSize);
    ctx.strokeStyle = isSelected ? '#ffd600' : 'rgba(255, 255, 255, 0.2)';
    ctx.lineWidth = isSelected ? 2 : 1;
    ctx.strokeRect(skinX, skinY, skinSize, skinSize);

    // Draw skin preview
    const previewCanvas = document.createElement('canvas');
    previewCanvas.width = SPRITE_SIZE;
    previewCanvas.height = SPRITE_SIZE;
    const previewCtx = previewCanvas.getContext('2d');
    const tempPlayer = { role: 'human', skinIndex: i, walkFrame: 0 };
    const sprite = getPlayerSprite(tempPlayer, 0);
    if (sprite && sprite.width) {
      previewCtx.drawImage(sprite, 0, 0);
    }
    ctx.drawImage(previewCanvas, skinX, skinY, skinSize, skinSize);

    // Skin type label
    ctx.textAlign = 'center';
    drawGameText(skin.type || 'civilian', skinX + skinSize / 2, skinY + skinSize + 8, '#aaaaaa', {
      font: 'verdana', scale: 0.18, stroke: true, fallbackFont: '9px Arial'
    });
  });
}

// ── HUD ───────────────────────────────────────────────────
function setStatus(t, opts = {}) {
  const el = document.getElementById('status');
  if (statusClearTimer) { clearTimeout(statusClearTimer); statusClearTimer = null; }
  el.textContent = t || '';
  el.classList.toggle('visible', !!t);
  const autoMs = opts.autoClearMs ?? (t ? 4500 : 0);
  if (t && autoMs > 0) {
    statusClearTimer = setTimeout(() => {
      el.textContent = '';
      el.classList.remove('visible');
      statusClearTimer = null;
    }, autoMs);
  }
}
function updateHUD() {
  document.getElementById('role').textContent=myRole==='zombie'?'🧟 Zombie':'🧍 Human';
  document.getElementById('score').textContent=String(myMoney);
  document.getElementById('speedmult').textContent='x'+mySpeedMult.toFixed(2);
  document.getElementById('pcount').textContent=Object.keys(players).length;
  document.getElementById('item').textContent=myItem?'🎒 '+myItem.name:'🎒 No item';
  document.getElementById('shopHint').textContent=myRole==='human'?'[B] Shop  [K] Skins  [G] Drop':'[K] Skins';
  document.getElementById('pillStatus').textContent=pillActive?'💊 IMMUNE!':(mySurviveStreak>0?'🔥 Streak: '+mySurviveStreak:'');
}
function syncLocalPlayer() {
  if(!myId||!players[myId]) return;
  myRole=players[myId].role;
  myMoney=players[myId].money??myMoney;
  mySpeedMult=players[myId].speedMult??1.00;
  myItem=getItemById(players[myId].itemId);
  pillActive=!!players[myId].pillActive;
  mySurviveStreak=players[myId].surviveStreak||0;
  updateHUD();
}

function onConnected() {
  myId = socket.id;
  bootstrapProvisionalPlayer();
  socket.emit('requestState');
  scheduleStateRetry();
  setStatus('Connecting...', { autoClearMs: 2000 });
}

function onGameState(data) {
  applyGameState(data);
  if (!myId) myId = socket.id;
  if (!players[myId] && data.self) players[myId] = data.self;
  if (!players[myId]) bootstrapProvisionalPlayer();
  if (players[myId]) {
    if (players[myId].renderX === undefined) {
      players[myId].renderX = players[myId].x;
      players[myId].renderY = players[myId].y;
    }
  }
  syncLocalPlayer();
  const n = Object.keys(players).length;
  if (gamePhase === 'sandbox' || n === 1) {
    setStatus('Solo mode — WASD to move, push furniture, [B] shop', { autoClearMs: 3500 });
  } else if (gamePhase === 'prep') {
    setStatus(roundTimer + 's prep — move freely, [B] shop', { autoClearMs: 3000 });
  } else if (n >= 2 && gamePhase === 'waiting') {
    setStatus('Connected — waiting for another player...', { autoClearMs: 3000 });
  } else {
    setStatus('', { autoClearMs: 0 });
  }
  updateHUD();
}

// ── Socket (register before connect) ──
socket.on('connect', onConnected);
socket.on('gameState', onGameState);
socket.on('currentPlayers', onGameState);

socket.on('connect_error', () => {
  setStatus('Cannot connect — run npm start, then open http://localhost:7860', { autoClearMs: 0 });
});

socket.on('disconnect', () => {
  setStatus('Disconnected — refresh page', { autoClearMs: 0 });
  players = {};
  myId = null;
  if (stateRetryTimer) { clearInterval(stateRetryTimer); stateRetryTimer = null; }
  updateHUD();
});

socket.on('newPlayer', (pl) => {
  players[pl.id] = pl;
  pl.renderX = pl.x;
  pl.renderY = pl.y;
  updateHUD();
});

// Binary world frame listener (Opcode 3)
socket.on('binaryFrame', (buffer) => {
  if (!(buffer instanceof ArrayBuffer)) return;
  
  const view = new DataView(buffer);
  const uint8 = new Uint8Array(buffer);
  
  let offset = 0;
  
  // Opcode
  const opcode = uint8[offset++];
  if (opcode !== 3) return; // Opcode 3: WORLD_FRAME
  
  // Player count
  const playerCount = view.getUint16(offset, true);
  offset += 2;
  
  // Timer
  const timer = view.getUint32(offset, true);
  offset += 4;
  roundTimer = timer;
  
  // Phase
  const phaseByte = uint8[offset++];
  const phaseMap = { 0: 'lobby', 1: 'starting', 2: 'in_progress', 3: 'round_over' };
  gamePhase = phaseMap[phaseByte] || 'lobby';
  
  // Player data
  const decoder = new TextDecoder();
  for (let i = 0; i < playerCount; i++) {
    // ID (8 bytes)
    const idBytes = uint8.slice(offset, offset + 8);
    offset += 8;
    const id = decoder.decode(idBytes).replace(/\0+$/, '');
    
    // X, Y, Angle (float32)
    const x = view.getFloat32(offset, true);
    offset += 4;
    const y = view.getFloat32(offset, true);
    offset += 4;
    const angle = view.getFloat32(offset, true);
    offset += 4;
    
    // Role (0=human, 1=zombie)
    const roleByte = uint8[offset++];
    const role = roleByte === 1 ? 'zombie' : 'human';
    
    if (players[id]) {
      players[id].prevX = players[id].x;
      players[id].prevY = players[id].y;
    }
    setPlayerPos(id, x, y, angle);
  }
  
  // Feed the snapshot buffer so interpolation works
  interpolator.pushSnapshot(players, performance.now());
});

socket.on('playersMoved', (list) => {
  const now = performance.now();
  list.forEach((d) => {
    if (players[d.id]) {
      players[d.id].prevX = players[d.id].x;
      players[d.id].prevY = players[d.id].y;
    }
    setPlayerPos(d.id, d.x, d.y, d.angle);
  });
  // Feed the snapshot buffer so interpolation actually works
  interpolator.pushSnapshot(players, now);
});

socket.on('playerPushed', (d) => setPlayerPos(d.id, d.x, d.y));
socket.on('playerRotated', (d) => { if (players[d.id]) players[d.id].angle = d.angle; });

socket.on('furnitureSync', (list) => {
  list.forEach((d) => {
    const f = furniture.find((x) => x.id === d.id);
    if (f) { f.x = d.x; f.y = d.y; }
  });
});

socket.on('furnitureMoved', (d) => {
  const f = furniture.find((x) => x.id === d.id);
  if (f) { f.x = d.x; f.y = d.y; }
});

socket.on('playerLeft', (id) => { delete players[id]; updateHUD(); });
socket.on('prepPhase', (t) => {
  gamePhase = 'prep';
  roundTimer = t;
  setStatus(t + 's prep — move freely, [B] shop', { autoClearMs: 2500 });
});

socket.on('roundStart', (data) => {
  roundWinner = null;
  if (data.players) applyPlayerState(data);
  else applyPlayerState({ players: data });
  if (data.furniture) {
    data.furniture.forEach((src) => {
      const f = furniture.find((x) => x.id === src.id);
      if (f) { f.x = src.x; f.y = src.y; f.ox = src.ox; f.oy = src.oy; }
    });
  } else {
    furniture.forEach((f) => { f.x = f.ox; f.y = f.oy; });
  }
  gamePhase = 'playing';
  showShop = false;
  pillActive = false;
  pillTimer = 0;
  shotgunBoost = false;
  Object.values(players).forEach((pl) => { pl.pillActive = false; });
  syncLocalPlayer();
  setStatus(myRole === 'zombie' ? '🧟 You are ZOMBIE! Infect everyone!' : '🧍 You are HUMAN! Survive!');
  setTimeout(() => setStatus(''), 3500);
});
socket.on('roundEnd', (d) => {
  gamePhase = 'intermission';
  roundWinner = d.winner;
  roundTimer = d.timer || 20;
  myItem = null;
  pillActive = false;
  if (d.players) {
    players = d.players;
    Object.values(players).forEach((pl) => {
      if (typeof pl.x === 'number') { pl.renderX = pl.x; pl.renderY = pl.y; }
    });
  } else if (d.winner === 'zombies') {
    Object.values(players).forEach((pl) => {
      pl.role = 'human';
      pl.itemId = null;
      pl.pillActive = false;
    });
    myRole = 'human';
    myMoney = (myMoney || 0) + 500;
  }
  syncLocalPlayer();
});
socket.on('timerUpdate', (d) => {
  roundTimer = d.time;
  if (d.phase === 'prep') gamePhase = 'prep';
  else if (d.phase === 'playing') gamePhase = 'playing';
  else if (d.phase === 'intermission') {
    gamePhase = 'intermission';
    roundWinner = d.winner || roundWinner;
  }
  const timerEl = document.getElementById('timer');
  if (d.phase === 'prep') {
    timerEl.style.display = 'block';
    timerEl.textContent = 'Prep: ' + d.time + 's';
  } else if (d.phase === 'intermission') {
    timerEl.style.display = 'none';
  } else if (d.phase === 'playing') {
    timerEl.style.display = 'none';
  } else {
    timerEl.style.display = 'none';
  }
});
socket.on('playerInfected',d=>{
  if(players[d.id]){players[d.id].role='zombie';players[d.id].itemId=null;players[d.id].pillActive=false;if(typeof d.speed==='number')players[d.id].speed=d.speed;}
  if(d.attackerId&&players[d.attackerId])players[d.attackerId].money=d.money;
  if(d.id===myId){myRole='zombie';myItem=null;pillActive=false;showShop=false;setStatus('🧟 INFECTED!');setTimeout(()=>setStatus(''),3000);}
  if(d.attackerId===myId){myMoney=d.money;setStatus('+'+d.bonus+' pts!');setTimeout(()=>setStatus(''),2000);}
  updateHUD();
});
socket.on('moneyUpdate',m=>{myMoney=m;if(players[myId])players[myId].money=m;updateHUD();});
socket.on('speedMultUpdate',sm=>{mySpeedMult=sm;if(players[myId])players[myId].speedMult=sm;updateHUD();});
socket.on('itemUpdate',d=>{
  myItem=getItemById(d.itemId);
  mySpeedMult=d.speedMult??mySpeedMult;
  if(players[myId]){players[myId].itemId=d.itemId;players[myId].speedMult=d.speedMult;}
  updateHUD();
  if(d.itemId){setStatus('Got '+getItemById(d.itemId).name+'!');setTimeout(()=>setStatus(''),2000);}
});
socket.on('playerGrew',d=>{
  if(!players[d.id])return;
  players[d.id].size=d.size;players[d.id].speed=d.speed;
  if(typeof d.money==='number')players[d.id].money=d.money;
  if(d.id===myId){myMoney=d.money;updateHUD();}
});
socket.on('pillUsed',d=>{
  if(!players[d.id]) return;
  players[d.id].pillActive=true;
  if(d.id===myId){
    pillActive=true; pillTimer=300;
    myItem=null;
    setStatus('💊 Pill active! Immune for 5s!');
    setTimeout(()=>setStatus(''),2500);
    updateHUD();
  }
});
socket.on('pillExpired',d=>{
  if(players[d.id]) players[d.id].pillActive=false;
  if(d.id===myId){
    pillActive=false; pillTimer=0;
    setStatus('Pill wore off!');
    setTimeout(()=>setStatus(''),2000);
    updateHUD();
  }
});
socket.on('remotePotato', (d) => { potatoes.push({ x: d.x, y: d.y, vx: Math.cos(d.angle) * 9, vy: Math.sin(d.angle) * 9, life: 60 }); });

socket.on('meleeSwing', (d) => {
  meleeSwings.push({ id: d.id, angle: d.angle, itemId: d.itemId, life: 6 });
});

socket.on('wallDamaged', (d) => {
  // Update wall health for visual feedback
  const wall = walls.find(w => w.id === d.id);
  if (wall) {
    wall.hp = d.hp;
    wall.maxHp = d.maxHp;
  }
});

socket.on('wallCollapse', (d) => {
  // Remove collapsed wall from client-side walls array
  const wallIndex = walls.findIndex(w => w.id === d.id);
  if (wallIndex !== -1) {
    walls.splice(wallIndex, 1);
    // Add collapse effect
    const wall = walls[wallIndex] || { x: 0, y: 0 };
    explosions.push({ x: wall.x + 32, y: wall.y + 32, life: 12 });
  }
});

socket.on('combatHits', (hits) => {
  hits.forEach((h) => {
    if (players[h.targetId]) {
      players[h.targetId].x += h.kx || 0;
      players[h.targetId].y += h.ky || 0;
      if (players[h.targetId].renderX !== undefined) {
        players[h.targetId].renderX = players[h.targetId].x;
        players[h.targetId].renderY = players[h.targetId].y;
      }
    }
    if (h.type === 'explosion' && players[h.targetId]) {
      const t = players[h.targetId];
      explosions.push({ x: t.x + (t.size || 20) / 2, y: t.y + (t.size || 20) / 2, life: 12 });
    }
  });
});

socket.on('projectileSync', (list) => {
  // Server-authoritative positions for other clients' potatoes
  if (!list.length) return;
  list.forEach((p) => {
    const existing = potatoes.find((pt) => Math.hypot(pt.x - p.x, pt.y - p.y) < 20);
    if (existing) { existing.x = p.x; existing.y = p.y; }
  });
});

socket.connect();

function loop() { 
  // BLOCK GAME LOOP until all assets loaded
  if (!assetsReady) {
    requestAnimationFrame(loop);
    return;
  }
  movePlayer(); 
  draw(); 
  requestAnimationFrame(loop); 
}
loop();
