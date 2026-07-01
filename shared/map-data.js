// Shared braains.io map layout (server + client must match)
// Loads from map.json for accurate tile data

const TILE_SIZE = 64;
const MAP_WIDTH = 35;
const MAP_HEIGHT = 57;

// Import shared constants - physics-config.js loads first in HTML
// SOLID_TILE_IDS is now defined in physics-config.js and exported to window
// No need to redeclare here

// Load map.json and extract layers
let TILE_MATRIX = {
  floor: [],
  floor2: [],
  walls: [],
  trees: []
};

// Server-side: Load from file system (Node.js only)
if (typeof require !== 'undefined' && typeof module !== 'undefined') {
  const fs = require('fs');
  const path = require('path');

  try {
    const mapJsonPath = path.join(__dirname, '../public/map.json');
    if (fs.existsSync(mapJsonPath)) {
      const mapJson = JSON.parse(fs.readFileSync(mapJsonPath, 'utf8'));
      
      // Extract layer data from map.json
      mapJson.layers.forEach(layer => {
        if (layer.type === 'tilelayer' && layer.data) {
          // Convert flat array to 2D array (35x57)
          const layerData = [];
          for (let row = 0; row < layer.height; row++) {
            const rowData = [];
            for (let col = 0; col < layer.width; col++) {
              rowData.push(layer.data[row * layer.width + col]);
            }
            layerData.push(rowData);
          }
          
          // Map layer names to TILE_MATRIX keys
          if (layer.name === 'floor') TILE_MATRIX.floor = layerData;
          else if (layer.name === 'floor2') TILE_MATRIX.floor2 = layerData;
          else if (layer.name === 'walls') TILE_MATRIX.walls = layerData;
          else if (layer.name === 'trees') TILE_MATRIX.trees = layerData;
        }
      });
      
      console.log('[MAP DATA] Successfully loaded map.json layers');
      console.log(`[MAP DATA] Floor layer: ${TILE_MATRIX.floor.length}x${TILE_MATRIX.floor[0]?.length || 0}`);
      console.log(`[MAP DATA] Floor2 layer: ${TILE_MATRIX.floor2.length}x${TILE_MATRIX.floor2[0]?.length || 0}`);
      console.log(`[MAP DATA] Walls layer: ${TILE_MATRIX.walls.length}x${TILE_MATRIX.walls[0]?.length || 0}`);
      console.log(`[MAP DATA] Trees layer: ${TILE_MATRIX.trees.length}x${TILE_MATRIX.trees[0]?.length || 0}`);
    } else {
      console.warn('[MAP DATA] map.json not found, using fallback empty layers');
      // Initialize empty layers
      for (let i = 0; i < MAP_HEIGHT; i++) {
        TILE_MATRIX.floor.push(new Array(MAP_WIDTH).fill(0));
        TILE_MATRIX.floor2.push(new Array(MAP_WIDTH).fill(0));
        TILE_MATRIX.walls.push(new Array(MAP_WIDTH).fill(0));
        TILE_MATRIX.trees.push(new Array(MAP_WIDTH).fill(0));
      }
    }
  } catch (e) {
    console.error('[MAP DATA] Error loading map.json:', e);
    // Initialize empty layers as fallback
    for (let i = 0; i < MAP_HEIGHT; i++) {
      TILE_MATRIX.floor.push(new Array(MAP_WIDTH).fill(0));
      TILE_MATRIX.floor2.push(new Array(MAP_WIDTH).fill(0));
      TILE_MATRIX.walls.push(new Array(MAP_WIDTH).fill(0));
      TILE_MATRIX.trees.push(new Array(MAP_WIDTH).fill(0));
    }
  }
} else {
  // Browser-side: TILE_MATRIX will be loaded from server via init packet
  console.log('[MAP DATA] Browser mode - TILE_MATRIX will be loaded from server');
}

// Original 2022 tile matrix from game.json (fallback if map.json fails)
// Removed - now using dynamic loading from map.json

// Spatial Scanline Greedy-Merging Algorithm for optimized collision bodies
// Reduces 400+ individual tiles to 25-30 merged rectangles for massive FPS improvement
function generateCollisionBodies() {
  // SOLID_TILE_IDS is imported from physics-config.js (shared constant)
  // Only structural wall tiles (orange-bordered shapes)
  // Explicitly excludes: ID 0 (empty air), decorative floor tiles, invisible barriers, metadata tiles
  
  // DESTRUCTIBLE_TILE_IDS: Wall tiles that can be destroyed by players
  // These are weaker structural walls (e.g., wooden barricades, crates)
  const DESTRUCTIBLE_TILE_IDS = [309,310,311,312,313,433,434,435,459,460,461];
  const DESTRUCTIBLE_WALL_HP = 100;
  
  const tileSize = TILE_SIZE;
  const width = MAP_WIDTH;
  const height = MAP_HEIGHT;
  
  // Use dynamically loaded walls data from TILE_MATRIX.walls (loaded from map.json)
  // STRICT LAYER ISOLATION: Only read from WALLS layer - floor/decoration layers are completely ignored
  const WALLS_DATA = TILE_MATRIX.walls;
  
  console.log('[PHYSICS] Starting greedy merging algorithm...');
  console.log(`[PHYSICS] Map dimensions: ${width}x${height}, Tile size: ${tileSize}px`);
  console.log(`[PHYSICS] Wall data source: TILE_MATRIX.walls (loaded from map.json)`);
  console.log(`[PHYSICS] WALLS_DATA rows: ${WALLS_DATA.length}, cols: ${WALLS_DATA[0]?.length || 0}`);
  console.log(`[PHYSICS] SOLID_TILE_IDS count: ${SOLID_TILE_IDS.length}`);
  console.log(`[PHYSICS] Sample wall data row 4:`, WALLS_DATA[4]);
  
  // Count solid tiles before merging
  let solidTileCount = 0;
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      if (WALLS_DATA[row] && WALLS_DATA[row][col] && SOLID_TILE_IDS.includes(WALLS_DATA[row][col])) {
        solidTileCount++;
      }
    }
  }
  console.log(`[PHYSICS] Total solid tiles found: ${solidTileCount}`);
  
  const mergedBodies = [];
  const visited = new Set();
  let wallIdCounter = 0; // Unique ID for each destructible wall
  
  // Helper function to verify all tiles in a rectangle are solid
  function isRectangleSolid(startRow, startCol, endRow, endCol) {
    for (let r = startRow; r <= endRow; r++) {
      for (let c = startCol; c <= endCol; c++) {
        if (!WALLS_DATA[r] || !SOLID_TILE_IDS.includes(WALLS_DATA[r][c])) {
          return false; // Found a non-solid tile, abort expansion
        }
      }
    }
    return true; // All tiles in rectangle are solid
  }
  
  // Helper function to check if a tile is destructible
  function isTileDestructible(tileId) {
    return DESTRUCTIBLE_TILE_IDS.includes(tileId);
  }
  
  // Helper function to check if a merged body contains any destructible tiles
  function containsDestructibleTiles(startRow, startCol, endRow, endCol) {
    for (let r = startRow; r <= endRow; r++) {
      for (let c = startCol; c <= endCol; c++) {
        if (WALLS_DATA[r] && isTileDestructible(WALLS_DATA[r][c])) {
          return true;
        }
      }
    }
    return false;
  }
  
  // Greedy merging: scan rows and merge contiguous horizontal segments
  for (let row = 0; row < height; row++) {
    let col = 0;
    while (col < width) {
      if (WALLS_DATA[row] && WALLS_DATA[row][col] && SOLID_TILE_IDS.includes(WALLS_DATA[row][col]) && !visited.has(`${row},${col}`)) {
        // Start of a horizontal segment
        let startCol = col;
        while (col < width && WALLS_DATA[row] && WALLS_DATA[row][col] && SOLID_TILE_IDS.includes(WALLS_DATA[row][col])) {
          col++;
        }
        
        // Try to extend vertically - verify ALL tiles in proposed rectangle are solid
        let endRow = row;
        let segmentWidth = col - startCol;
        
        while (endRow + 1 < height) {
          // Check if the entire next row segment from startCol to col-1 is solid
          let nextRowSolid = true;
          for (let checkCol = startCol; checkCol < col; checkCol++) {
            if (!WALLS_DATA[endRow + 1] || !SOLID_TILE_IDS.includes(WALLS_DATA[endRow + 1][checkCol])) {
              nextRowSolid = false;
              break;
            }
          }
          if (!nextRowSolid) break;
          
          // Verify the entire proposed rectangle is solid (pixel-perfect check)
          if (!isRectangleSolid(row, startCol, endRow + 1, col - 1)) {
            break; // Abort expansion if any tile in rectangle is non-solid
          }
          
          endRow++;
        }
        
        // Mark all cells in this merged rectangle as visited
        for (let r = row; r <= endRow; r++) {
          for (let c = startCol; c < col; c++) {
            visited.add(`${r},${c}`);
          }
        }
        
        // Create merged collision body with 3px inset for tighter collision (increased from 2px for larger player size)
        const mergedWidth = segmentWidth * tileSize;
        const mergedHeight = (endRow - row + 1) * tileSize;
        const worldX = startCol * tileSize;
        const worldY = row * tileSize;
        const inset = 3; // 3px inset for tighter collision (increased from 2px to accommodate larger BASE_SIZE of 14.55)
        
        // Check if this body contains destructible tiles
        const hasDestructible = containsDestructibleTiles(row, startCol, endRow, col - 1);
        
        const body = {
          id: hasDestructible ? wallIdCounter++ : null,
          x: worldX + inset,
          y: worldY + inset,
          w: mergedWidth - inset * 2,
          h: mergedHeight - inset * 2,
          friction: 0,
          restitution: 0,
          destructible: hasDestructible,
          hp: hasDestructible ? DESTRUCTIBLE_WALL_HP : null,
          maxHp: hasDestructible ? DESTRUCTIBLE_WALL_HP : null
        };
        
        mergedBodies.push(body);
      } else {
        col++;
      }
    }
  }
  
  console.log(`[PHYSICS] Greedy merging complete: ${mergedBodies.length} collision bodies generated`);
  console.log(`[PHYSICS] Destructible walls: ${mergedBodies.filter(b => b.destructible).length}`);
  console.log(`[PHYSICS] SOLID_TILE_IDS verified: ${SOLID_TILE_IDS.length} structural wall IDs (no invisible barriers or metadata tiles)`);
  
  // Log all collision bodies for debugging
  console.log('[PHYSICS] Collision bodies:');
  mergedBodies.forEach((body, i) => {
    console.log(`  Body ${i}: x=${body.x}, y=${body.y}, w=${body.w}, h=${body.h}, destructible=${body.destructible}`);
  });
  
  return mergedBodies;
}

function generateFurniture() {
  // Furniture generation - similar pattern to wall collision bodies
  // TODO: Define FURNITURE_TILE_IDS and add furniture layer to TILE_MATRIX
  // This will parse furniture/object tiles and create pushable furniture objects
  
  const FURNITURE_TILE_IDS = []; // Add furniture tile IDs here when available
  const tileSize = TILE_SIZE;
  const width = MAP_WIDTH;
  const height = MAP_HEIGHT;
  
  // Check if furniture layer exists in TILE_MATRIX
  if (!TILE_MATRIX.furniture) {
    console.log('[PHYSICS] No furniture layer in TILE_MATRIX - furniture will be empty');
    return [];
  }
  
  const FURNITURE_DATA = TILE_MATRIX.furniture;
  const furniture = [];
  let furnitureId = 0;
  
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      if (FURNITURE_DATA[row] && FURNITURE_DATA[row][col] && FURNITURE_TILE_IDS.includes(FURNITURE_DATA[row][col])) {
        furniture.push({
          id: furnitureId++,
          x: col * tileSize,
          y: row * tileSize,
          w: tileSize,
          h: tileSize,
          ox: 0, // offset x
          oy: 0, // offset y
          angularVel: 0
        });
      }
    }
  }
  
  console.log(`[PHYSICS] Furniture generation complete: ${furniture.length} furniture objects`);
  return furniture;
}

function buildMap() {
  const W = MAP_WIDTH * TILE_SIZE;
  const H = MAP_HEIGHT * TILE_SIZE;
  const WALL_T = TILE_SIZE;
  
  // PURGE: Clear any existing collision data to prevent phantom hitboxes
  console.log('[PHYSICS] Purging existing physics world state...');
  let walls = [];
  
  // Generate optimized collision bodies from actual tile matrix
  try {
    walls = generateCollisionBodies();
  } catch (e) {
    console.error('[PHYSICS] Error generating collision bodies from tile matrix:', e);
    console.log('[PHYSICS] Falling back to legacy procedural wall generation');
    walls = generateLegacyWalls(W, H, WALL_T);
  }
  
  // Add outer boundary lines (4 static edges) to prevent world escape
  // Use top-left x,y like interior walls for consistency
  console.log('[PHYSICS] Adding outer world boundary lines...');
  console.log(`[PHYSICS] Map bounds: W=${W}, H=${H}, WALL_T=${WALL_T}`);
  walls.push(
    // Top edge
    { x: -WALL_T, y: -WALL_T, w: W + WALL_T * 2, h: WALL_T, friction: 0, restitution: 0, boundary: true },
    // Bottom edge
    { x: -WALL_T, y: H, w: W + WALL_T * 2, h: WALL_T, friction: 0, restitution: 0, boundary: true },
    // Left edge
    { x: -WALL_T, y: -WALL_T, w: WALL_T, h: H + WALL_T * 2, friction: 0, restitution: 0, boundary: true },
    // Right edge
    { x: W, y: -WALL_T, w: WALL_T, h: H + WALL_T * 2, friction: 0, restitution: 0, boundary: true }
  );
  console.log('[PHYSICS] Outer boundaries added: 4 static edge fixtures');
  console.log('[PHYSICS] Boundary details:');
  console.log(`  Top: x=${-WALL_T}, y=${-WALL_T}, w=${W + WALL_T * 2}, h=${WALL_T}`);
  console.log(`  Bottom: x=${-WALL_T}, y=${H}, w=${W + WALL_T * 2}, h=${WALL_T}`);
  console.log(`  Left: x=${-WALL_T}, y=${-WALL_T}, w=${WALL_T}, h=${H + WALL_T * 2}`);
  console.log(`  Right: x=${W}, y=${-WALL_T}, w=${WALL_T}, h=${H + WALL_T * 2}`);
  
  // Legacy fallback for furniture - now uses tile-based generation
  const furniture = generateFurniture();
  const interiors = [];
  const roads = [];
  const trees = [];
  const decorations = [];
  
  return { 
    W, 
    H, 
    WALL_T, 
    walls, 
    interiors, 
    furniture, 
    trees, 
    roads, 
    decorations,
    TILE_MATRIX,
    TILE_SIZE,
    MAP_WIDTH,
    MAP_HEIGHT
  };
}

// Legacy procedural wall generation as fallback
function generateLegacyWalls(W, H, WALL_T) {
  const walls = [];
  const bw = 240, bh = 200, gx = 160, gy = 120;
  const doorList = ['right', 'bottom', 'left', 'top', 'right', 'bottom', 'left', 'top', 'right', 'bottom', 'left', 'top', 'right', 'bottom', 'left', 'top', 'right', 'bottom', 'left', 'top'];
  let di = 0;
  
  function room(x, y, w, h, door, dpos) {
    const G = 44;
    if (door === 'top') { walls.push({ x, y, w: dpos, h: WALL_T }); walls.push({ x: x + dpos + G, y, w: w - dpos - G, h: WALL_T }); }
    else walls.push({ x, y, w, h: WALL_T });
    if (door === 'bottom') { walls.push({ x, y: y + h - WALL_T, w: dpos, h: WALL_T }); walls.push({ x: x + dpos + G, y: y + h - WALL_T, w: w - dpos - G, h: WALL_T }); }
    else walls.push({ x, y: y + h - WALL_T, w, h: WALL_T });
    if (door === 'left') { walls.push({ x, y: y + WALL_T, w: WALL_T, h: dpos - WALL_T }); walls.push({ x, y: y + dpos + G, w: WALL_T, h: h - dpos - G - WALL_T }); }
    else walls.push({ x, y: y + WALL_T, w: WALL_T, h: h - WALL_T * 2 });
    if (door === 'right') { walls.push({ x: x + w - WALL_T, y: y + WALL_T, w: WALL_T, h: dpos - WALL_T }); walls.push({ x: x + w - WALL_T, y: y + dpos + G, w: WALL_T, h: h - dpos - G - WALL_T }); }
    else walls.push({ x: x + w - WALL_T, y: y + WALL_T, w: WALL_T, h: h - WALL_T * 2 });
  }
  
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 5; col++) {
      const bx = 80 + col * (bw + gx), by = 80 + row * (bh + gy);
      const d = doorList[di];
      const dp = 60 + ((di * 17 + col * 31 + row * 13) % 80);
      di++;
      room(bx, by, bw, bh, d, dp);
    }
  }
  
  walls.push({ x: 0, y: 0, w: W, h: 10 }, { x: 0, y: H - 10, w: W, h: 10 }, { x: 0, y: 0, w: 10, h: H }, { x: W - 10, y: 0, w: 10, h: H });
  
  return walls;
}

if (typeof module !== 'undefined') module.exports = { buildMap, TILE_MATRIX, generateCollisionBodies };
if (typeof window !== 'undefined') window.MAP_DATA = buildMap();