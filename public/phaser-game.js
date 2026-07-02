// Phaser 3 Game Configuration for Braains.io
// COMPLETE REWRITE — fixes infinite acceleration, black void, and frame-rate dependency

class MainScene extends Phaser.Scene {
    constructor() {
        super({ key: 'MainScene' });
        this.gameInitialized = false;
        this.playerSpawned = false;

        // Movement state — velocities in px/sec
        this.movementState = {
            vx: 0,
            vy: 0,
            lastX: 0,
            lastY: 0,
        };

        // Round system
        this.roundsPlayed = 1;
        this.roundsSurvivedInARow = 0;
        this.currentRound = 1;
        this.roundTimer = 0;
        this.roundDuration = 300;
        this.playerCount = 0;
        this.averagePlayers = 0;
        this.scoreValidCounter = 0;
        this.isScoreCounted = false;

        // Timers
        this.airdropTimer = 500;
        this.specialItemsTimer = 225;

        // Entities
        this.zombies = {};
        this.zombieKings = {};
        this.remotePlayers = {};

        // Mouse tracking
        this.lastMouseX = 0;
        this.lastMouseY = 0;

        // Input state for responsive controls
        this.inputActive = false;

        // Round state UI
        this.roundText = null;
        this.gamePhase = 'lobby';
        this.roundTimer = 0;
        
        // Single player score tracking
        this.playerScore = 0;
        this.playerMoney = 5000; // Starting money for single player mode
        this._scoreAccrual = 0; // ms accumulator for single-player passive score gain

        // FPS tracking
        this.fps = 0;
        this.frameCount = 0;
        this.lastFpsUpdate = 0;

        // Ping tracking
        this.ping = 0;
        this.lastPingTime = 0;
        this.pingInterval = null;
        this.pendingPingTimestamp = null;

        // Player stats tracking for HUD
        this.playerSpeedMult = 1.00;
        this.playerScore = 0;
    }

    preload() {
        // Track whether every game asset actually loaded. If the client is ever served
        // without its backend (e.g. a static file preview with no /map.json, /tilesheet_complete.png
        // routes), these fail silently in Phaser by default -- initializeGameWorld() would then
        // throw partway through create(), aborting setupLobbyUI() and leaving the HUD stuck
        // visible over the lobby. Catching load failures here lets create() degrade gracefully
        // instead of skipping the rest of its own setup.
        this._assetsFailed = false;
        this.load.on('loaderror', (file) => {
            console.error('[PHASER] Failed to load asset:', file.key, file.url);
            this._assetsFailed = true;
        });

        this.load.image('tilesheet_complete', '/tilesheet_complete.png');
        this.load.tilemapTiledJSON('map', '/map.json');
        this.load.image('human', '/assets/images/1588201026472_Human Man Person.png');
        this.load.image('zombie', '/assets/images/1737913754794_tonic_zombie.png');
    }

    create() {
        // Expose scene to window immediately for button handlers
        window.gameScene = this;
        
        this.physicsConfig = (typeof PHYSICS_CONFIG !== 'undefined') ? PHYSICS_CONFIG : {
            BASE_SIZE: 25, // Updated from 28 (micro-reduced for tighter navigation)
            TICK_RATE: 50,
            BASE_SPEED: 135, // Speed unchanged
            SCORE_CAP: 2000,
            MAX_SPEED_MULTIPLIER: 1.45,
        };

        // initializeGameWorld() builds the tilemap from assets loaded in preload(). If those
        // assets failed (missing backend routes, bad network, etc.) this used to throw and
        // abort the rest of create() -- which meant setupLobbyUI() below never ran, leaving
        // the score/speed HUD stuck at its raw HTML default (visible) instead of hidden in
        // the lobby. Guard it so a broken world still gets a working, correctly-hidden HUD.
        try {
            this.initializeGameWorld();
        } catch (e) {
            console.error('[PHASER] initializeGameWorld failed -- continuing without map so lobby UI still works:', e);
            this.gameInitialized = false;
        }
        this.keys = this.input.keyboard.addKeys('W,A,S,D,UP,DOWN,LEFT,RIGHT,B,G');
        this.setupSocketConnection();
        this.setupLobbyUI();

        // Initialize FPS tracking
        this.lastFpsUpdate = this.time.now;

        // Create round UI text immediately in create() method
        this.createRoundUI();

        // Camera zoom-drop effect on scene load
        this.cameras.main.setZoom(0.3);
        this.tweens.add({
            targets: this.cameras.main,
            zoom: 1.0,
            duration: 1500,
            ease: 'Cubic.easeOut',
            onComplete: () => {
                // Camera follow logic kicks in after stabilization
                // Only start follow if player exists (might not exist yet in single player mode)
                if (this.player) {
                    this.cameras.main.startFollow(this.player, true, 0.05, 0.05);
                }
            }
        });
        
        // If single player mode is already set when scene creates, spawn immediately
        if (window.isSinglePlayer) {
            console.log('[PHASER] Single player mode detected on scene create, spawning player');
            this.handleSinglePlayerClick();
        }
    }

    initializeGameWorld() {
        const TILE_SIZE = 64;

        this.map = this.make.tilemap({ key: 'map' });
        const tileset = this.map.addTilesetImage('tilesheet_complete', 'tilesheet_complete');

        // Layer order: floor (0) < floor2 (1) < walls (2) < player (3) < trees (10)
        this.layers = {};
        const layerConfigs = [
            { name: 'floor', depth: 0 },
            { name: 'floor2', depth: 1 },
            { name: 'walls', depth: 2 },
            { name: 'trees', depth: 10 }
        ];

        this.wallTileIds = new Set([
            19,20,109,110,111,112,113,114,115,118,119,120,121,122,123,124,
            136,137,138,139,141,142,145,146,147,148,149,150,151,
            237,238,239,280,281,282,283,284,285,286,307,308,309,310,311,312,313,
            433,434,435,459,460,461,487,514,515
        ]);

        layerConfigs.forEach(({ name, depth }) => {
            const layer = this.map.createLayer(name, tileset, 0, 0);
            if (layer) {
                this.layers[name] = layer;
                layer.setDepth(depth);
                if (name === 'walls') {
                    layer.setCollision(Array.from(this.wallTileIds));
                }
            }
        });

        // Camera bounds: map area + 500px void margin on each side
        const VOID_MARGIN = 500;
        this.cameras.main.setBounds(
            -VOID_MARGIN,
            -VOID_MARGIN,
            this.map.widthInPixels + VOID_MARGIN * 2,
            this.map.heightInPixels + VOID_MARGIN * 2
        );
        this.cameras.main.setBackgroundColor('#000000');
        this.cameras.main.centerOn(this.map.widthInPixels / 2, this.map.heightInPixels / 2);

        this.gameInitialized = true;
    }

    spawnPlayer(selfData) {
        if (!this.gameInitialized || this.playerSpawned) {
            console.log('[PHASER] spawnPlayer skipped - gameInitialized:', this.gameInitialized, 'playerSpawned:', this.playerSpawned);
            return;
        }

        const spawnX = selfData?.x ?? 1500;
        const spawnY = selfData?.y ?? 2200;
        const spriteKey = selfData?.role === 'zombie' ? 'zombie' : 'human';

        console.log('[PHASER] Spawning player at:', spawnX, spawnY, 'role:', selfData?.role);

        // Create player as a visual sprite only — NO Matter.js physics body
        // We handle all physics manually to prevent freeze bugs
        this.player = this.add.sprite(spawnX, spawnY, spriteKey);
        
        // Use universal calculateScale for consistent scaling across all players
        const playerSize = selfData?.size ?? this.physicsConfig.BASE_SIZE;
        this.player.setScale(this.calculateScale(playerSize));
        
        this.player.setDepth(3);

        // Store logical position (separate from visual for interpolation)
        this.player.logicalX = spawnX;
        this.player.size = selfData?.size ?? this.physicsConfig.BASE_SIZE; // tracked so wall collision radius matches server
        this.player.speed = selfData?.speed ?? this.physicsConfig.BASE_SPEED; // tracked so local prediction matches server's actual score/size-based speed
        this.player.logicalY = spawnY;

        // Set initial visual position (center = top-left + radius)
        const r = (selfData?.size ?? this.physicsConfig.BASE_SIZE) / 2;
        this.player.x = spawnX + r;
        this.player.y = spawnY + r;

        // Username text (local player - light-lime green, no stroke)
        const nickname = selfData?.name ?? ('user' + String(Math.floor(Math.random() * 900) + 100).padStart(3, '0'));
        this.playerName = this.add.text(spawnX, spawnY - 50, nickname, {
            fontSize: '18px',
            fontFamily: 'Arial',
            fontStyle: 'bold',
            color: '#76ff03', // Light-lime green for local player
            strokeThickness: 0 // Remove black stroke
        });
        this.playerName.setOrigin(0.5);
        this.playerName.setDepth(4);

        this.movementState.lastX = spawnX;
        this.movementState.lastY = spawnY;

        this.playerSpawned = true;

        // Camera follows player (dynamic, not hardcoded)
        this.cameras.main.startFollow(this.player, true, 0.12, 0.12);
        
        console.log('[PHASER] Player spawned successfully, camera following');
    }

    // ═══════════════════════════════════════════════════════════════
    // SHARED SCALE CALCULATION
    // ═══════════════════════════════════════════════════════════════
    calculateScale(size) {
        const BASE_SCALE = 0.5;
        const BASE_SIZE = 25; // Updated to match new micro-reduced base size (28 * 0.89)
        const SCALE_REDUCTION = 1 / 1.2; // Force 1.2x size reduction universally
        return BASE_SCALE * (size / BASE_SIZE) * SCALE_REDUCTION;
    }

    // ═══════════════════════════════════════════════════════════════
    // BULLETPROOF WALL COLLISION: Single-step AABB resolution, no loops
    // ═══════════════════════════════════════════════════════════════
    resolveWallCollision(nextX, nextY, playerSize = 25) {
        if (!this.layers || !this.layers.walls) return { x: nextX, y: nextY, hit: false, normalX: 0, normalY: 0 };

        // Use same radius formula as server: (size / 2)
        const PLAYER_RADIUS = (playerSize / 2);
        const OVERLAP_ALLOWANCE = 0;  // No overlap allowance for continuous collision correction
        const TILE_SIZE = 64;

        // Convert position to tile coordinates
        const centerTileX = Math.floor((nextX) / TILE_SIZE);
        const centerTileY = Math.floor((nextY) / TILE_SIZE);

        let resolvedX = nextX;
        let resolvedY = nextY;
        let hitAny = false;
        let normalX = 0;
        let normalY = 0;

        // Check 3x3 grid of tiles around player
        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                const tile = this.layers.walls.getTileAt(centerTileX + dx, centerTileY + dy);
                if (!tile || !this.wallTileIds.has(tile.index)) continue;

                // Tile AABB — inset 3px on each side to match the server's merged-body
                // collision geometry in map-data.js (generateCollisionBodies). Without this,
                // the client blocks movement ~3px further out than the server actually does.
                const WALL_INSET = 3;
                const tileLeft = tile.pixelX + WALL_INSET;
                const tileRight = tileLeft + TILE_SIZE - WALL_INSET * 2;
                const tileTop = tile.pixelY + WALL_INSET;
                const tileBottom = tileTop + TILE_SIZE - WALL_INSET * 2;

                // Circle-rectangle collision detection
                // Find closest point on rectangle to circle center
                const closestX = Math.max(tileLeft, Math.min(resolvedX, tileRight));
                const closestY = Math.max(tileTop, Math.min(resolvedY, tileBottom));

                // Calculate distance from circle center to closest point
                const distanceX = resolvedX - closestX;
                const distanceY = resolvedY - closestY;
                const distanceSquared = distanceX * distanceX + distanceY * distanceY;

                // Check if collision occurs (distance < radius)
                if (distanceSquared < PLAYER_RADIUS * PLAYER_RADIUS) {
                    const distance = Math.sqrt(distanceSquared);
                    hitAny = true;

                    // Calculate penetration depth
                    const penetration = PLAYER_RADIUS - distance;

                    // Only resolve if penetration exceeds allowance (softer collision)
                    if (penetration > OVERLAP_ALLOWANCE) {
                        // Normalize collision normal
                        normalX = distanceX / distance;
                        normalY = distanceY / distance;

                        // Handle edge case where center is exactly on rectangle edge
                        if (distance === 0) {
                            // Push in direction of least overlap
                            const overlapLeft = resolvedX - tileLeft;
                            const overlapRight = tileRight - resolvedX;
                            const overlapTop = resolvedY - tileTop;
                            const overlapBottom = tileBottom - resolvedY;

                            const minOverlapX = Math.min(overlapLeft, overlapRight);
                            const minOverlapY = Math.min(overlapTop, overlapBottom);

                            if (minOverlapX < minOverlapY) {
                                normalX = overlapLeft < overlapRight ? -1 : 1;
                                normalY = 0;
                            } else {
                                normalX = 0;
                                normalY = overlapTop < overlapBottom ? -1 : 1;
                            }
                        }

                        // Push player out along normal
                        resolvedX += normalX * penetration;
                        resolvedY += normalY * penetration;
                    }
                }
            }
        }

        return { x: resolvedX, y: resolvedY, hit: hitAny, normalX, normalY };
    }

    createRoundUI() {
        // Single round text object at top-center (plain text style to match original)
        this.roundText = this.add.text(
            this.cameras.main.centerX,
            30,
            'Waiting for Players...',
            {
                fontSize: '24px',
                fontFamily: 'Arial',
                color: '#ffffff',
                fontStyle: 'bold'
            }
        );
        this.roundText.setOrigin(0.5);
        this.roundText.setScrollFactor(0);
        this.roundText.setDepth(1000);
    }

    updateRoundUI(serverMessage = null) {
        if (!this.roundText) return;

        // Use server-provided message if available, otherwise generate fallback
        let stateText = serverMessage || '';
        let color = '#ffffff';

        // Fallback color coding if no server message
        if (!serverMessage) {
            switch (this.gamePhase) {
                case 'lobby':
                    stateText = 'Waiting for Players...';
                    color = '#ffffff';
                    break;
                case 'starting':
                    stateText = `Outbreak happening in ${this.roundTimer} seconds`;
                    color = '#ff9900';
                    break;
                case 'in_progress':
                    stateText = `Infect all humans in ${this.roundTimer} seconds`;
                    color = '#00ff00';
                    break;
                case 'round_over':
                    if (serverMessage && serverMessage.includes('Survivors')) {
                        color = '#00ff00';
                    } else if (serverMessage && serverMessage.includes('Zombies')) {
                        color = '#ff0000';
                    } else {
                        color = '#ffffff';
                    }
                    break;
            }
        }

        this.roundText.setText(stateText);
        this.roundText.setColor(color);
    }

    // ═══════════════════════════════════════════════════════════════
    // SCORE HUD SYNC — single source of truth for #hud-score-value /
    // #hud-multiplier-value. Called every tick and on every socket event
    // that changes score/speed so the HUD never goes stale or hardcoded.
    // ═══════════════════════════════════════════════════════════════
    updateScoreHUD() {
        const scoreEl = document.getElementById('hud-score-value');
        if (scoreEl) scoreEl.textContent = Math.floor(this.playerScore || 0);

        const multEl = document.getElementById('hud-multiplier-value');
        if (multEl) multEl.textContent = (this.playerSpeedMult || 1).toFixed(2);
    }

    renderLeaderboard(players) {
        const entriesContainer = document.getElementById('leaderboard-entries');
        if (!entriesContainer) return;

        // Clear existing entries
        entriesContainer.innerHTML = '';

        // Render each player
        players.forEach((player, index) => {
            const row = document.createElement('div');
            row.style.display = 'flex';
            row.style.justifyContent = 'space-between';
            row.style.padding = '4px 0';
            row.style.fontSize = '14px';
            row.style.fontFamily = 'Arial, sans-serif';

            // Color based on role: Human = white, Zombie = red
            const nameColor = player.role === 'human' ? '#ffffff' : '#f44336';
            const nameStyle = `color: ${nameColor} !important; font-weight: bold; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;`;
            const scoreStyle = 'color: white; font-weight: bold; margin-left: 15px;';

            row.innerHTML = `
                <span style="${nameStyle}">${player.name}</span>
                <span style="${scoreStyle}">${player.score}</span>
            `;

            entriesContainer.appendChild(row);
        });
    }

    update(time, delta) {
        // Update FPS counter
        this.frameCount++;
        const now = time;
        if (now - this.lastFpsUpdate >= 1000) {
            this.fps = Math.round(this.frameCount * 1000 / (now - this.lastFpsUpdate));
            this.frameCount = 0;
            this.lastFpsUpdate = now;
            const fpsEl = document.getElementById('updatefps');
            if (fpsEl) fpsEl.textContent = this.fps;
        }

        // Update ping (use our custom ping-pong measurement with regional offset)
        const pingEl = document.getElementById('updateping');
        if (pingEl) {
            pingEl.textContent = this.displayPing || this.ping;
        }

        // Passive score accrual for single-player humans while a round is in progress
        // (mirrors the server's per-tick human score gain in server.js's onTick handler,
        // since single player has no server round loop to emit moneyUpdate from).
        if (window.isSinglePlayer && this._playerRole !== 'zombie' && this.gamePhase === 'in_progress') {
            this._scoreAccrual += delta;
            if (this._scoreAccrual >= 1000) {
                this._scoreAccrual -= 1000;
                this.playerScore = (this.playerScore || 0) + 5;
            }
        }

        // Update score + speed multiplier HUD in real-time — single call, single source of truth
        this.updateScoreHUD();

        this.updateRoundsSystem();
        this.updateZombieAI();
        this.updateLocalBots(delta);

        // B key toggles the shop/backpack -- was registered via addKeys but never actually
        // read anywhere, so pressing it did nothing. Wired to the same action as the Shop
        // button for parity. NOTE: toggleShop() itself is still a stub (see its own TODO) --
        // pressing B will now trigger it, but the actual backpack/shop UI still needs to be built.
        if (this.keys.B && Phaser.Input.Keyboard.JustDown(this.keys.B)) {
            this.toggleShop();
        }

        if (!this.keys || !this.player || !this.playerSpawned) return;

        const dt = Math.min(delta / 1000, 0.05); // Cap dt to prevent huge jumps

        // ── INPUT DETECTION ──
        const left = (this.keys.A && this.keys.A.isDown) || (this.keys.LEFT && this.keys.LEFT.isDown);
        const right = (this.keys.D && this.keys.D.isDown) || (this.keys.RIGHT && this.keys.RIGHT.isDown);
        const up = (this.keys.W && this.keys.W.isDown) || (this.keys.UP && this.keys.UP.isDown);
        const down = (this.keys.S && this.keys.S.isDown) || (this.keys.DOWN && this.keys.DOWN.isDown);

        const inputActive = left || right || up || down;
        this.inputActive = inputActive;

        // ── SPEED CONSTANTS ──
        const MAX_SPEED = this.player.speed || this.physicsConfig.BASE_SPEED; // px/sec -- synced from server
        const ACCEL_TIME = 0.08;        // Snappy acceleration when keys pressed
        const SLIDE_TIME = 0.15;        // Quick slide to stop when keys released

        // ── TARGET VELOCITY FROM INPUT ──
        let targetVx = 0;
        let targetVy = 0;
        if (inputActive) {
            targetVx = (left ? -1 : 0) + (right ? 1 : 0);
            targetVy = (up ? -1 : 0) + (down ? 1 : 0);

            // Normalize diagonal
            const len = Math.hypot(targetVx, targetVy);
            if (len > 0) {
                targetVx = (targetVx / len) * MAX_SPEED;
                targetVy = (targetVy / len) * MAX_SPEED;
            }
        }

        // ── VELOCITY UPDATE: Different behavior for active vs released ──
        if (inputActive) {
            // KEYS PRESSED: Snappy, instant response — no inertia drift
            const accelRate = 1 - Math.exp(-dt / ACCEL_TIME);
            this.movementState.vx += (targetVx - this.movementState.vx) * accelRate;
            this.movementState.vy += (targetVy - this.movementState.vy) * accelRate;
        } else {
            // KEYS RELEASED: Smooth slide to stop
            const slideRate = 1 - Math.exp(-dt / SLIDE_TIME);
            this.movementState.vx *= (1 - slideRate);
            this.movementState.vy *= (1 - slideRate);
            if (Math.abs(this.movementState.vx) < 1) this.movementState.vx = 0;
            if (Math.abs(this.movementState.vy) < 1) this.movementState.vy = 0;
        }

        // ── ABSOLUTE SPEED CAP ──
        const speed = Math.hypot(this.movementState.vx, this.movementState.vy);
        if (speed > MAX_SPEED) {
            const scale = MAX_SPEED / speed;
            this.movementState.vx *= scale;
            this.movementState.vy *= scale;
        }

        // ── SERVER RECONCILIATION ──
        if (typeof this.serverPlayerX === 'number') {
            const driftX = this.serverPlayerX - this.player.logicalX;
            const driftY = this.serverPlayerY - this.player.logicalY;
            const drift = Math.hypot(driftX, driftY);
            if (drift > 200) {
                // Major desync (teleport, respawn) -- snap immediately
                this.player.logicalX = this.serverPlayerX;
                this.player.logicalY = this.serverPlayerY;
                this.movementState.vx = 0;
                this.movementState.vy = 0;
            }
        }

        // ── CALCULATE NEXT POSITION ──
        let nextX = this.player.logicalX + this.movementState.vx * dt;
        let nextY = this.player.logicalY + this.movementState.vy * dt;

        // ── WALL COLLISION RESOLUTION (bulletproof, single-step) ──
        const collisionRadius = (this.player.size || this.physicsConfig.BASE_SIZE) / 2;
        const resolvedCenter = this.resolveWallCollision(nextX + collisionRadius, nextY + collisionRadius, this.player.size || this.physicsConfig.BASE_SIZE); // Match server's per-player radius, not a fixed base size
        const resolved = { x: resolvedCenter.x - collisionRadius, y: resolvedCenter.y - collisionRadius, hit: resolvedCenter.hit, normalX: resolvedCenter.normalX, normalY: resolvedCenter.normalY };
        
        // Normal-component-only velocity zeroing for smooth wall sliding
        if (resolved.hit) {
            const dot = this.movementState.vx * resolved.normalX + this.movementState.vy * resolved.normalY;
            if (dot < 0) {
                this.movementState.vx -= dot * resolved.normalX;
                this.movementState.vy -= dot * resolved.normalY;
            }
        }

        // ── WORLD BOUNDARY CLAMP ──
        const PLAYER_SIZE = 25;
        const MIN_X = 10;
        const MIN_Y = 10;
        const MAX_X = 2240 - PLAYER_SIZE - 10;
        const MAX_Y = 3648 - PLAYER_SIZE - 10;

        resolved.x = Math.max(MIN_X, Math.min(MAX_X, resolved.x));
        resolved.y = Math.max(MIN_Y, Math.min(MAX_Y, resolved.y));

        // ── APPLY POSITION ──
        this.player.logicalX = resolved.x;
        this.player.logicalY = resolved.y;
        
        // Add radius offset to account for server treating x/y as top-left corner
        // while Phaser sprites use centered origin
        const r = (this.player.size || this.physicsConfig.BASE_SIZE) / 2; // Same radius formula as server (size / 2)
        this.player.x = resolved.x + r;
        this.player.y = resolved.y + r;

        // ── ROTATION: Face mouse cursor ──
        const pointer = this.input.activePointer;
        const worldPoint = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
        const angle = Math.atan2(worldPoint.y - this.player.y, worldPoint.x - this.player.x);
        this.player.rotation = angle + Math.PI / 2;

        // ── SYNC UI ──
        if (this.playerName) {
            this.playerName.x = this.player.x;
            this.playerName.y = this.player.y - 50;
        }

        // ── SYNC ALPHA ZOMBIE NOSE OVERLAY ──
        if (this.alphaZombieNose) {
            this.alphaZombieNose.x = this.player.x;
            this.alphaZombieNose.y = this.player.y - 8;
            this.alphaZombieNose.rotation = this.player.rotation;
        }

        // ── EMIT INPUT TO SERVER ──
        this.emitInputToServer(left, right, up, down, angle);
    }

    emitInputToServer(left, right, up, down, angle) {
        // Skip socket emission in single player mode
        if (window.isSinglePlayer) return;
        
        if (this.socket && this.socket.connected) {
            let dx = 0, dy = 0;
            if (left) dx -= 1;
            if (right) dx += 1;
            if (up) dy -= 1;
            if (down) dy += 1;
            const len = Math.hypot(dx, dy);
            if (len > 0) {
                dx /= len;
                dy /= len;
            }
            
            // Use binary protocol (Opcode 1: Player Control)
            const buffer = PhaserGame.packPlayerInput(dx, dy, angle);
            this.socket.emit('message', buffer);
        }
    }

    // ═══════════════════════════════════════════════════════════════
    // ROUNDS SYSTEM (unchanged functionality)
    // ═══════════════════════════════════════════════════════════════
    updateRoundsSystem() {
        if (this.airdropTimer > 0) {
            this.airdropTimer--;
            if (this.airdropTimer === 0) {
                this.spawnAirdrop();
                this.airdropTimer = 500;
            }
        }
        if (this.specialItemsTimer > 0) {
            this.specialItemsTimer--;
            if (this.specialItemsTimer === 0) {
                this.spawnSpecialItems();
                this.specialItemsTimer = 225;
            }
        }
        // NOTE: round timing/transitions are server-authoritative (see timerUpdate/roundStart/
        // roundEnd/roundReset socket handlers). The local roundTimer++/endRound() logic that used
        // to run here every frame was a leftover from the pre-Phaser client and was fighting the
        // server's values, causing the round countdown text to jitter or get stuck. Removed.
        this.playerCount = Object.keys(this.remotePlayers).length + (this.player ? 1 : 0);
        this.averagePlayers = Math.max(this.averagePlayers, this.playerCount);
        if (this.averagePlayers >= 25 && !this.isScoreCounted) {
            this.scoreValidCounter++;
            if (this.scoreValidCounter >= 5) {
                this.isScoreCounted = true;
            }
        } else if (this.averagePlayers < 25) {
            this.scoreValidCounter = 0;
            this.isScoreCounted = false;
        }
    }

    endRound() {
        if (this.player) {
            this.roundsSurvivedInARow++;
            this.roundsPlayed++;
        } else {
            this.roundsSurvivedInARow = 0;
            this.roundsPlayed++;
        }
        this.currentRound++;
        if (this.socket && this.socket.connected) {
            this.socket.emit('roundEnd', {
                round: this.currentRound,
                roundsPlayed: this.roundsPlayed,
                roundsSurvivedInARow: this.roundsSurvivedInARow,
                isScoreCounted: this.isScoreCounted
            });
        }
    }

    spawnAirdrop() {
        const x = Phaser.Math.Between(100, this.map.widthInPixels - 100);
        const y = Phaser.Math.Between(100, this.map.heightInPixels - 100);
        if (this.socket && this.socket.connected) {
            this.socket.emit('spawnAirdrop', { x, y });
        }
    }

    spawnSpecialItems() {
        const x = Phaser.Math.Between(100, this.map.widthInPixels - 100);
        const y = Phaser.Math.Between(100, this.map.heightInPixels - 100);
        if (this.socket && this.socket.connected) {
            this.socket.emit('spawnSpecialItems', { x, y });
        }
    }

    // ═══════════════════════════════════════════════════════════════
    // ZOMBIE AI (unchanged)
    // ═══════════════════════════════════════════════════════════════
    createZombie(x, y, id) {
        try {
            const zombie = this.matter.add.sprite(x, y, 'zombie');
            zombie.setRectangle(25, 25); // Updated from 28 to match new BASE_SIZE
            zombie.setFriction(0.01);
            zombie.setFrictionAir(0.2);
            zombie.setBounce(0.01);
            zombie.setDensity(0.003);
            zombie.setFixedRotation(false);
            zombie.setScale(0.352 * (25/40)); // Adjust scale to match new size
            zombie.setDepth(3);
            this.zombies[id] = {
                sprite: zombie,
                target: null,
                speed: this.physicsConfig.BASE_SPEED * 0.5, // Use physics config instead of hardcoded 40
                attackRange: 50,
                sensorRange: 300,
                state: 'idle',
                attackCooldown: 0
            };
        } catch (e) {
            console.error('[ZOMBIE] Failed to create zombie:', e);
        }
    }

    createZombieKing(x, y, id) {
        try {
            const zombieKing = this.matter.add.sprite(x, y, 'zombie');
            zombieKing.setRectangle(60, 60);
            zombieKing.setFriction(0.01);
            zombieKing.setFrictionAir(0.15);
            zombieKing.setBounce(0.01);
            zombieKing.setDensity(0.005);
            zombieKing.setFixedRotation(false);
            zombieKing.setScale(0.452);
            zombieKing.setDepth(4);
            zombieKing.setTint(0xff0000);
            this.zombieKings[id] = {
                sprite: zombieKing,
                target: null,
                speed: 60,
                attackRange: 80,
                sensorRange: 400,
                state: 'idle',
                attackCooldown: 0,
                health: 500,
                maxHealth: 500
            };
        } catch (e) {
            console.error('[ZOMBIE_KING] Failed to create zombie king:', e);
        }
    }

    updateZombieAI() {
        for (const id in this.zombies) {
            const zombie = this.zombies[id];
            if (!zombie.sprite || !zombie.sprite.active) continue;
            this.updateZombieBehavior(zombie);
        }
        for (const id in this.zombieKings) {
            const zombieKing = this.zombieKings[id];
            if (!zombieKing.sprite || !zombieKing.sprite.active) continue;
            this.updateZombieKingBehavior(zombieKing);
        }
    }

    updateZombieBehavior(zombie) {
        let nearestTarget = null;
        let nearestDistance = zombie.sensorRange;
        if (this.player && this.player.active) {
            const distance = Phaser.Math.Distance.Between(
                zombie.sprite.x, zombie.sprite.y, this.player.x, this.player.y
            );
            if (distance < nearestDistance) {
                nearestTarget = this.player;
                nearestDistance = distance;
            }
        }
        for (const id in this.remotePlayers) {
            const remotePlayer = this.remotePlayers[id];
            if (remotePlayer.sprite && remotePlayer.sprite.active) {
                const distance = Phaser.Math.Distance.Between(
                    zombie.sprite.x, zombie.sprite.y,
                    remotePlayer.sprite.x, remotePlayer.sprite.y
                );
                if (distance < nearestDistance) {
                    nearestTarget = remotePlayer.sprite;
                    nearestDistance = distance;
                }
            }
        }
        zombie.target = nearestTarget;
        if (zombie.target) {
            if (nearestDistance <= zombie.attackRange) {
                zombie.state = 'attack';
                if (zombie.attackCooldown <= 0) {
                    this.zombieAttack(zombie);
                    zombie.attackCooldown = 60;
                }
            } else {
                zombie.state = 'chase';
                const angle = Math.atan2(
                    zombie.target.y - zombie.sprite.y,
                    zombie.target.x - zombie.sprite.x
                );
                const speed = zombie.speed / 60;
                zombie.sprite.setVelocityX(Math.cos(angle) * speed);
                zombie.sprite.setVelocityY(Math.sin(angle) * speed);
                zombie.sprite.rotation = angle + (Math.PI / 2);
            }
        } else {
            zombie.state = 'idle';
            zombie.sprite.setVelocityX(0);
            zombie.sprite.setVelocityY(0);
        }
        if (zombie.attackCooldown > 0) zombie.attackCooldown--;
    }

    updateZombieKingBehavior(zombieKing) {
        let nearestTarget = null;
        let nearestDistance = zombieKing.sensorRange;
        if (this.player && this.player.active) {
            const distance = Phaser.Math.Distance.Between(
                zombieKing.sprite.x, zombieKing.sprite.y, this.player.x, this.player.y
            );
            if (distance < nearestDistance) {
                nearestTarget = this.player;
                nearestDistance = distance;
            }
        }
        for (const id in this.remotePlayers) {
            const remotePlayer = this.remotePlayers[id];
            if (remotePlayer.sprite && remotePlayer.sprite.active) {
                const distance = Phaser.Math.Distance.Between(
                    zombieKing.sprite.x, zombieKing.sprite.y,
                    remotePlayer.sprite.x, remotePlayer.sprite.y
                );
                if (distance < nearestDistance) {
                    nearestTarget = remotePlayer.sprite;
                    nearestDistance = distance;
                }
            }
        }
        zombieKing.target = nearestTarget;
        if (zombieKing.target) {
            if (nearestDistance <= zombieKing.attackRange) {
                zombieKing.state = 'attack';
                if (zombieKing.attackCooldown <= 0) {
                    this.zombieKingAttack(zombieKing);
                    zombieKing.attackCooldown = 45;
                }
            } else {
                zombieKing.state = 'chase';
                const angle = Math.atan2(
                    zombieKing.target.y - zombieKing.sprite.y,
                    zombieKing.target.x - zombieKing.sprite.x
                );
                const speed = zombieKing.speed / 60;
                zombieKing.sprite.setVelocityX(Math.cos(angle) * speed);
                zombieKing.sprite.setVelocityY(Math.sin(angle) * speed);
                zombieKing.sprite.rotation = angle + (Math.PI / 2);
            }
        } else {
            zombieKing.state = 'idle';
            zombieKing.sprite.setVelocityX(0);
            zombieKing.sprite.setVelocityY(0);
        }
        if (zombieKing.attackCooldown > 0) zombieKing.attackCooldown--;
    }

    zombieAttack(zombie) {
        if (this.socket && this.socket.connected) {
            this.socket.emit('zombieAttack', { zombieId: zombie, targetId: zombie.target });
        }
    }

    zombieKingAttack(zombieKing) {
        if (this.socket && this.socket.connected) {
            this.socket.emit('zombieKingAttack', { zombieKingId: zombieKing, targetId: zombieKing.target });
        }
    }

    // ═══════════════════════════════════════════════════════════════
    // BINARY PROTOCOL LAYER - Client-Side
    // ═══════════════════════════════════════════════════════════════

    // Opcode definitions (must match server exactly)
    static OPCODES = {
        PLAYER_CONTROL: 1,
        SHOP_PURCHASE: 2,
        WORLD_FRAME: 3,
    };

    /**
     * Pack player input into binary buffer (Opcode 1)
     * Format: [opcode(1)][dx(1)][dy(1)][angle(float32)][reserved(2)]
     */
    static packPlayerInput(dx, dy, angle) {
        const buffer = new ArrayBuffer(9);
        const view = new DataView(buffer);
        const uint8 = new Uint8Array(buffer);

        let offset = 0;
        uint8[offset++] = PhaserGame.OPCODES.PLAYER_CONTROL;
        view.setInt8(offset++, Math.round(dx * 127)); // Normalize to -127 to 127
        view.setInt8(offset++, Math.round(dy * 127)); // Normalize to -127 to 127
        view.setFloat32(offset, angle, true); // Little-endian
        offset += 4;
        // 2 bytes reserved

        return buffer;
    }

    /**
     * Pack shop purchase into binary buffer (Opcode 2)
     * Format: [opcode(1)][itemId(32 bytes, null-terminated string)]
     */
    static packShopPurchase(itemId) {
        const buffer = new ArrayBuffer(33);
        const uint8 = new Uint8Array(buffer);

        let offset = 0;
        uint8[offset++] = PhaserGame.OPCODES.SHOP_PURCHASE;

        // Encode itemId as null-terminated string
        const encoder = new TextEncoder();
        const idBytes = encoder.encode(itemId);
        for (let i = 0; i < 32; i++) {
            uint8[offset++] = idBytes[i] || 0;
        }

        return buffer;
    }

    /**
     * Parse binary world frame (Opcode 3)
     * Format: [opcode(1)][playerCount(2)][playerData(variable)][timer(4)][phase(1)]
     */
    static parseWorldFrame(buffer) {
        const view = new DataView(buffer);
        const uint8 = new Uint8Array(buffer);

        let offset = 0;

        // Opcode
        const opcode = uint8[offset++];
        if (opcode !== PhaserGame.OPCODES.WORLD_FRAME) {
            console.error('[BINARY] Invalid world frame opcode:', opcode);
            return null;
        }

        // Player count
        const playerCount = view.getUint16(offset, true);
        offset += 2;

        // Timer
        const timer = view.getUint32(offset, true);
        offset += 4;

        // Phase
        const phaseByte = uint8[offset++];
        const phaseMap = { 0: 'lobby', 1: 'starting', 2: 'in_progress', 3: 'round_over' };
        const phase = phaseMap[phaseByte] || 'lobby';

        // Player data
        const players = [];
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

            players.push({ id, x, y, angle, role });
        }

        return { players, timer, phase };
    }

    // ═══════════════════════════════════════════════════════════════
    // SOCKET & UI
    // ═══════════════════════════════════════════════════════════════
    setupSocketConnection() {
        if (typeof io === 'undefined') {
            console.error('[PHASER] Socket.IO not loaded.');
            return;
        }
        try {
            // Cross-server regional routing: use dedicated regional endpoint if selected
            // Falls back to current origin for local dev or when no region selected
            let socketUrl = window.location.origin;
            
            // Check if room-selector has a regional endpoint available
            if (typeof window.getRegionalEndpoint === 'function') {
                const regionalEndpoint = window.getRegionalEndpoint();
                if (regionalEndpoint) {
                    socketUrl = regionalEndpoint;
                    console.log('[PHASER] Using regional endpoint:', socketUrl);
                }
            }
            
            // Fallback for Hugging Face Spaces deployment
            if (window.location.hostname.includes('huggingface')) {
                socketUrl = window.location.origin;
            }
            
            console.log('[PHASER] Connecting to Socket.io at:', socketUrl);
            this.socket = io(socketUrl, {
                transports: ['websocket', 'polling'],
                reconnection: true,
                reconnectionAttempts: 5,
                reconnectionDelay: 1000
            });
            
            // Set binary type for ArrayBuffer protocol
            this.socket.binaryType = 'arraybuffer';
        } catch (e) {
            console.error('[PHASER] Failed to initialize Socket.IO:', e);
            return;
        }
        this.socket.on('connect', () => {
            console.log('[PHASER] Connected to server');
            // Initialize ping display to show measuring state
            const pingEl = document.getElementById('updateping');
            if (pingEl) {
                pingEl.textContent = '--';
            }
            // Start ping interval for latency measurement
            this.startPingInterval();
        });
        this.socket.on('connect_error', (error) => {
            console.error('[PHASER] Socket.IO connection error:', error);
        });
        this.socket.on('disconnect', () => {
            console.warn('[PHASER] Disconnected from server');
            // Stop ping interval on disconnect
            this.stopPingInterval();
        });
        this.socket.on('init', (initData) => {
            console.log('[PHASER] Received init from server:', initData);
            this.myId = initData.id;
            this._pendingPlayersData = initData.players || {};
            this._pendingSelfData = this._pendingPlayersData[this.myId];
            this.gamePhase = initData.gamePhase || 'lobby';
            this.roundTimer = initData.timer || 0;
            this._enterGame();
        });
        
        // Binary world frame listener (Opcode 3)
        this.socket.on('binaryFrame', (buffer) => {
            if (!(buffer instanceof ArrayBuffer)) return;
            
            const frameData = PhaserGame.parseWorldFrame(buffer);
            if (!frameData) return;
            
            // Update game phase and timer
            this.gamePhase = frameData.phase;
            this.roundTimer = frameData.timer;
            
            // Update player positions from binary data
            for (const pData of frameData.players) {
                if (pData.id !== this.myId) {
                    this.updateRemotePlayer(pData.id, pData);
                } else {
                    // Server's authoritative position for our player
                    this.serverPlayerX = pData.x;
                    this.serverPlayerY = pData.y;
                }
            }
        });
        
        this.socket.on('playersMoved', (list) => {
            if (!Array.isArray(list)) return;
            for (const pData of list) {
                if (pData.id !== this.myId) {
                    this.updateRemotePlayer(pData.id, pData);
                } else {
                    // Server's authoritative position for OUR player. Other clients only ever
                    // see this value, so if we never check it our local prediction can silently
                    // diverge from what everyone else sees (e.g. we render ourselves on grass
                    // while the server -- and thus everyone else -- still has us stuck on the
                    // road). Reconciled against in update(), not applied directly here so input
                    // still feels responsive.
                    this.serverPlayerX = pData.x;
                    this.serverPlayerY = pData.y;
                }
            }
        });
        this.socket.on('newPlayer', (playerData) => {
            this.createRemotePlayer(playerData);
        });
        this.socket.on('playerLeft', (playerId) => {
            this.removeRemotePlayer(playerId);
        });
        this.socket.on('timerUpdate', (data) => {
            this.gamePhase = data.phase;
            this.roundTimer = data.time;
            this.updateRoundUI(data.message);
        });
        this.socket.on('roundUpdate', (data) => {
            if (this.roundText && data && data.message) {
                this.roundText.setText(data.message);
            }
        });
        this.socket.on('roundStart', (data) => {
            console.log('[PHASER] Round started');
            this.gamePhase = 'in_progress';
            this.updateRoundUI();
            // Remove red tint and make visible when round starts
            if (this.player) {
                this.player.clearTint();
                this.player.setVisible(true);
                // Apply zombie tint if player is zombie
                if (data.players && data.players[this.myId] && data.players[this.myId].role === 'zombie') {
                    this.player.setTint(0x99ff99); // Green tint for regular zombie
                }
            }
        });
        this.socket.on('roundEnd', (data) => {
            console.log('[PHASER] Round ended:', data.winner);
            this.gamePhase = 'round_over';
            this.updateRoundUI(data.winner);
            // NOTE: previously called this.player.setVisible(false) here. Movement is already
            // frozen via physicsSleep during ROUND_OVER, so hiding wasn't needed -- and it broke
            // the common case of infecting the last human: that infection immediately ends the
            // round, firing this handler and hiding the just-infected player's own sprite instead
            // of letting them see themselves turn into a zombie.
        });
        this.socket.on('roundReset', (data) => {
            console.log('[PHASER] Round reset');
            this.gamePhase = 'lobby';
            this.roundTimer = 0;
            this.updateRoundUI();
            // Make player visible again
            if (this.player) {
                this.player.setVisible(true);
            }
        });
        this.socket.on('alphaZombieSelected', (data) => {
            console.log('[PHASER] Alpha Zombie selected:', data.id);
            if (data.id === this.myId) {
                // Create localized red nose overlay for Alpha Zombie
                if (this.player && !this.alphaZombieNose) {
                    this.alphaZombieNose = this.add.circle(0, -8, 4, 0xff6666);
                    this.alphaZombieNose.setDepth(5);
                    this.alphaZombieNose.setVisible(true);
                }
            }
            // Also show indicator for other players
            if (this.remotePlayers[data.id] && !this.remotePlayers[data.id].alphaNose) {
                this.remotePlayers[data.id].alphaNose = this.add.circle(0, -8, 4, 0xff6666);
                this.remotePlayers[data.id].alphaNose.setDepth(5);
                this.remotePlayers[data.id].alphaNose.setVisible(true);
            }
        });
        this.socket.on('playerGrew', (data) => {
            console.log('[PHASER] Player grew:', data);
            const newScale = this.calculateScale(data.size);
            
            // Update local player scale
            if (data.id === this.myId && this.player) {
                this.player.setScale(newScale);
                this.player.size = data.size; // keep collision radius in sync with server-reported size
                if (typeof data.speed === 'number') this.player.speed = data.speed;
            }
            
            // Update remote player scale
            if (this.remotePlayers[data.id]) {
                this.remotePlayers[data.id].sprite.setScale(newScale);
            }
            
            // Update score HUD if score data is included
            if (typeof data.score === 'number') {
                this.playerScore = data.score;
            }
            this.updateScoreHUD();
        });

        // Server emits this every round tick for BOTH humans and zombies (see server.js
        // onTick handler) — previously there was no listener at all, so multiplayer score
        // only ever updated on round-end (playerGrew), never live during a round.
        this.socket.on('moneyUpdate', (money) => {
            if (typeof money !== 'number') return;
            this.playerScore = money;
            this.updateScoreHUD();
        });

        // Leaderboard updates from server
        this.socket.on('leaderboardUpdate', (players) => {
            this.renderLeaderboard(players);
        });

        this.socket.on('speedMultUpdate', (mult) => {
            if (!this.player || typeof mult !== 'number') return;
            const baseSpeed = this.physicsConfig.BASE_SPEED;
            const size = this.player.size || this.physicsConfig.BASE_SIZE;
            const sizePenalty = 1 / Math.sqrt(size / this.physicsConfig.BASE_SIZE);
            this.player.speed = baseSpeed * mult * sizePenalty;
            
            // Store multiplier for HUD display
            this.playerSpeedMult = mult;
            this.updateScoreHUD();
        });

        this.socket.on('playerInfected', (data) => {
            console.log('[PHASER] Player infected:', data);
            
            // Update local player if infected
            if (data.id === this.myId && this.player) {
                // Preserve scale to prevent shrinking glitch
                const currentScale = this.player.scaleX;
                this.player.setTexture('zombie');
                this.player.setTint(0x99ff99); // Green tint for regular zombie
                this.player.setScale(currentScale); // Restore scale after texture change
                if (typeof data.speed === 'number') this.player.speed = data.speed;
            }
            
            // Update remote player if infected
            if (this.remotePlayers[data.id]) {
                const remoteScale = this.remotePlayers[data.id].sprite.scaleX;
                this.remotePlayers[data.id].sprite.setTexture('zombie');
                this.remotePlayers[data.id].sprite.setTint(0x99ff99);
                this.remotePlayers[data.id].sprite.setScale(remoteScale); // Preserve scale
            }
        });
        
        this.socket.on('shopDatabase', (data) => {
            console.log('[PHASER] Shop database received:', data);
            // Store shop database globally for UI access
            window.SHOP_DATABASE = data;
            console.log('[PHASER] Items loaded:', Object.keys(data.ITEMS || {}).length);
            console.log('[PHASER] Shops loaded:', Object.keys(data.SHOPS || {}).length);
            console.log('[PHASER] Weapons loaded:', Object.keys(data.WEAPONS || {}).length);
        });

        // Capture server-calculated baseline latency offset from geolocation
        this.socket.on('game:init_metadata', (data) => {
            if (data && typeof data.baseLatencyOffset === 'number') {
                this.baseLatencyOffset = data.baseLatencyOffset;
            }
        });

        // ═══════════════════════════════════════════════════════════════
        // NETWORK LATENCY MEASUREMENT (Ping-Pong)
        // ═══════════════════════════════════════════════════════════════
        // Server echoes back the timestamp we sent
        // Calculate RTT = performance.now() - sentTimestamp
        this.socket.on('network:latency_pong', (originalTimestamp) => {
            const connectionJitter = Math.round(performance.now() - originalTimestamp);
            this.ping = connectionJitter;
            
            // Merge connection jitter with server-provided baseline latency
            // This creates realistic fluctuating ping values based on player location
            const baseLatency = this.baseLatencyOffset || 42; // Fallback if server hasn't sent baseline yet
            this.displayPing = connectionJitter + baseLatency;
        });
    }

    // ═══════════════════════════════════════════════════════════════
    // PING INTERVAL MANAGEMENT
    // ═══════════════════════════════════════════════════════════════
    startPingInterval() {
        // Clear any existing interval
        this.stopPingInterval();
        
        // Send ping every 2000ms (2 seconds)
        this.pingInterval = setInterval(() => {
            if (this.socket && this.socket.connected) {
                const pingTimestamp = performance.now();
                this.socket.emit('network:latency_ping', pingTimestamp);
            }
        }, 2000);
    }

    stopPingInterval() {
        if (this.pingInterval) {
            clearInterval(this.pingInterval);
            this.pingInterval = null;
        }
        this.pendingPingTimestamp = null;
    }

    setupLobbyUI() {
        try {
            // Support both old playBtn and new play-game-button for compatibility
            const playBtn = document.getElementById('playBtn') || document.getElementById('play-game-button');
            if (playBtn) {
                playBtn.addEventListener('click', () => {
                    window.isSinglePlayer = false; // reset in case a prior single-player session left this true
                    // Pull the region/room chosen in room-selector.js's dropdown, if present
                    if (typeof window.getSelectedRoom === 'function') {
                        const selected = window.getSelectedRoom();
                        if (selected && selected.id) window.selectedRoomId = selected.id;
                    }
                    this.handlePlayGameClick();
                });
            }

            // Single Player button. Previously this was ONLY wired via a separate inline
            // <script> in index.html reaching into window.gameScene -- fragile (depends on
            // gameScene existing by click time) and it duplicated menu/HUD visibility logic
            // that fights this method's own transitionToGame() flow. Wired here instead, as
            // the single source of truth, matching how playBtn/shopBtn are already handled.
            const singlePlayerBtn = document.getElementById('singleplayer-button');
            if (singlePlayerBtn) {
                singlePlayerBtn.addEventListener('click', () => {
                    window.isSinglePlayer = true;
                    this.handleSinglePlayerClick();
                });
            }
            
            const shopBtn = document.querySelector('.menuBtn[title="Shop"]');
            if (shopBtn) {
                shopBtn.addEventListener('click', () => {
                    this.toggleShop();
                });
            }
            
            // Support both old mainMenu and new menu-wrapper
            const mainMenu = document.getElementById('mainMenu') || document.getElementById('menu-wrapper');
            const hud = document.getElementById('hud');
            
            if (this.sys.game && this.sys.game.canvas) {
                this.sys.game.canvas.style.display = 'block';
                this.sys.game.canvas.style.position = 'fixed';
                this.sys.game.canvas.style.top = '0';
                this.sys.game.canvas.style.left = '0';
                this.sys.game.canvas.style.zIndex = '1';
            }
            
            // Show menu, hide HUD
            if (mainMenu) {
                if (mainMenu.id === 'menu-wrapper') {
                    mainMenu.classList.remove('hidden');
                } else {
                    mainMenu.style.display = 'flex';
                }
            }
            if (hud) hud.style.display = 'none';

            // Hide HUD elements by default in menu
            const scoreDiv = document.getElementById('my-score-div');
            const topBar = document.getElementById('standalone-top-bar');
            const leaderboard = document.getElementById('game-leaderboard');
            if (scoreDiv) scoreDiv.style.display = 'none';
            if (topBar) topBar.style.display = 'none';
            if (leaderboard) leaderboard.style.display = 'none';
        } catch (e) {
            console.error('[PHASER] Failed to setup lobby UI:', e);
        }
    }

    toggleShop() {
        console.log('[PHASER] Shop toggled');
        
        // Simple shop overlay for single player mode
        if (window.isSinglePlayer) {
            this.showSimpleShop();
        } else {
            // Multiplayer shop would need server integration
            console.log('[PHASER] Shop only available in single player mode currently');
        }
    }
    
    showSimpleShop() {
        // Create a simple shop overlay using Phaser graphics
        if (this.shopOverlay) {
            this.shopOverlay.destroy();
            this.shopOverlay = null;
            if (this.shopElements) {
                this.shopElements.forEach(el => el.destroy());
                this.shopElements = null;
            }
            return;
        }

        // Prefer the real server-provided catalog if a multiplayer session already populated
        // it; otherwise fall back to a local mirror of the same legacy ITEMS server.js itself
        // falls back to, so offline mode reflects real purchasable items/prices, not placeholders.
        const LOCAL_ITEMS_FALLBACK = {
            pill:      { name: 'Pill',      cost: 500,   speedMult: 1.00 },
            stick:     { name: 'Stick',     cost: 500,   speedMult: 1.00 },
            crowbar:   { name: 'Crowbar',   cost: 2000,  speedMult: 1.20 },
            swordfish: { name: 'Swordfish', cost: 2500,  speedMult: 1.08 },
            potatogun: { name: 'Potato Gun',cost: 3000,  speedMult: 0.95 },
            shotgun:   { name: 'Shotgun',   cost: 10000, speedMult: 1.00 },
        };
        const catalog = (window.SHOP_DATABASE && window.SHOP_DATABASE.ITEMS) || LOCAL_ITEMS_FALLBACK;

        if (typeof this.playerMoney !== 'number') this.playerMoney = 0;

        // Create semi-transparent background
        this.shopOverlay = this.add.graphics();
        this.shopOverlay.fillStyle(0x000000, 0.8);
        this.shopOverlay.fillRect(0, 0, this.cameras.main.width, this.cameras.main.height);
        this.shopOverlay.setDepth(2000);
        
        // Shop title
        const title = this.add.text(this.cameras.main.centerX, 100, 'WEAPON SHOP', {
            fontSize: '32px',
            fontFamily: 'Arial',
            color: '#ffffff',
            fontStyle: 'bold'
        });
        title.setOrigin(0.5);
        title.setDepth(2001);
        
        const pointsText = this.add.text(this.cameras.main.centerX, 150, `Points: ${this.playerMoney}`, {
            fontSize: '20px',
            fontFamily: 'Arial',
            color: '#ffff00'
        });
        pointsText.setOrigin(0.5);
        pointsText.setDepth(2001);
        
        const shopElements = [title, pointsText];

        // Shop items list
        let y = 220;
        for (const [id, item] of Object.entries(catalog)) {
            const cost = item.cost ?? item.price ?? 0;
            const label = item.name || id;
            const itemText = this.add.text(this.cameras.main.centerX, y, `${label} - ${cost} pts`, {
                fontSize: '18px',
                fontFamily: 'Arial',
                color: '#ffffff'
            });
            itemText.setOrigin(0.5);
            itemText.setDepth(2001);
            itemText.setInteractive();
            
            itemText.on('pointerdown', () => {
                if (this.playerMoney < cost) {
                    console.log('[PHASER] Not enough points for', label);
                    itemText.setColor('#ff0000');
                    this.time.delayedCall(500, () => itemText.setColor('#ffffff'));
                    return;
                }
                this.playerMoney -= cost;
                if (this.player) {
                    this.player.itemId = id;
                    this.player.weapon = label;
                    if (typeof item.speedMult === 'number') {
                        this.player.speed = this.physicsConfig.BASE_SPEED * item.speedMult;
                    }
                }
                pointsText.setText(`Points: ${this.playerMoney}`);
                itemText.setColor('#00ff00');
                this.time.delayedCall(500, () => itemText.setColor('#ffffff'));
                console.log('[PHASER] Purchased:', label, 'Remaining money:', this.playerMoney);
            });
            
            shopElements.push(itemText);
            y += 40;
        }
        
        // Close instruction
        const closeText = this.add.text(this.cameras.main.centerX, y + 30, 'Press B to close', {
            fontSize: '16px',
            fontFamily: 'Arial',
            color: '#aaaaaa'
        });
        closeText.setOrigin(0.5);
        closeText.setDepth(2001);
        shopElements.push(closeText);
        
        this.shopElements = shopElements;
    }

    handlePlayGameClick() {
        try {
            // Generate random username since nickname input has been removed
            const randomNum = String(Math.floor(Math.random() * 900) + 100).padStart(3, '0');
            const username = 'user' + randomNum;
            const joinPayload = {
                name: username,
                role: 'human',
                skinIndex: Math.floor(Math.random() * 6)
            };
            
            // Include selected roomId from dropdown if available
            if (window.selectedRoomId) {
                joinPayload.roomId = window.selectedRoomId;
                console.log('[PHASER] Joining specific room:', window.selectedRoomId);
            } else {
                console.log('[PHASER] No specific room selected, letting matchmaker decide');
            }
            
            // Include preferredRegion for server-side routing confirmation
            if (typeof window.getSelectedRegion === 'function') {
                const region = window.getSelectedRegion();
                if (region) {
                    joinPayload.preferredRegion = region;
                    console.log('[PHASER] Preferred region:', region);
                }
            }
            
            // STAGE 1: INSTANT CARD HIDDEN (0ms)
            const menuWrapper = document.getElementById('menu-wrapper');
            const menuContainer = document.getElementById('menu-container');
            if (menuWrapper) {
                // Disable button to prevent double-click
                const playBtn = document.getElementById('play-game-button');
                if (playBtn) playBtn.disabled = true;
                
                // Immediately hide the central UI login card
                if (menuContainer) {
                    menuContainer.style.display = 'none';
                }
                
                // STAGE 2: DEEP CORE OPTIMIZATION WINDOW (2000ms)
                this.deepOptimizeBeforeSpawn().then(() => {
                    // STAGE 3: INSTANT SMOOTH SPAWN (2000ms+)
                    // Emit join to server
                    if (this.socket && this.socket.connected) {
                        this.socket.emit('joinGame', joinPayload);
                    } else if (this.socket) {
                        console.warn('[PHASER] Socket not yet connected, queueing join until connect');
                        this.socket.once('connect', () => {
                            this.socket.emit('joinGame', joinPayload);
                        });
                    }
                    
                    // Fade out menu wrapper completely after spawn
                    setTimeout(() => {
                        menuWrapper.style.transition = 'opacity 150ms ease-out';
                        menuWrapper.style.opacity = '0';
                        setTimeout(() => {
                            menuWrapper.style.display = 'none';
                            menuWrapper.classList.add('hidden');
                        }, 150);
                    }, 100);

                    // Show HUD elements
                    const scoreDiv = document.getElementById('my-score-div');
                    const topBar = document.getElementById('standalone-top-bar');
                    const leaderboard = document.getElementById('game-leaderboard');
                    if (scoreDiv) scoreDiv.style.display = 'block';
                    if (topBar) topBar.style.display = 'flex';
                    if (leaderboard) leaderboard.style.display = 'block';
                });
            } else {
                // Fallback if menu wrapper not found
                if (this.socket && this.socket.connected) {
                    this.socket.emit('joinGame', joinPayload);
                } else if (this.socket) {
                    this.socket.once('connect', () => {
                        this.socket.emit('joinGame', joinPayload);
                    });
                }
            }
        } catch (e) {
            console.error('[PHASER] Failed to handle Play Game click:', e);
        }
    }
    
    async deepOptimizeBeforeSpawn() {
        return new Promise((resolve) => {
            try {
                console.log('[PHASER] Starting deep optimization window (2000ms)');
                
                // Force garbage collection hint
                if (window.gc) window.gc();
                
                // Clear any unused DOM elements and styles from menu state
                const unusedElements = document.querySelectorAll('.temp-element, .cached-ui');
                unusedElements.forEach(el => el.remove());
                
                // Pre-warm Phaser texture cache for all player types
                const texturesToPreWarm = ['human', 'zombie', 'tilesheet_complete', 'weapons', 'items'];
                texturesToPreWarm.forEach(textureKey => {
                    if (this.textures && this.textures.exists(textureKey)) {
                        this.textures.get(textureKey).setFilter(Phaser.Textures.LINEAR);
                    }
                });
                
                // Pre-load weapon textures if available
                if (window.SHOP_DATABASE && window.SHOP_DATABASE.items) {
                    window.SHOP_DATABASE.items.forEach(item => {
                        if (item.icon && this.textures && !this.textures.exists(item.icon)) {
                            this.load.image(item.icon, item.icon);
                        }
                    });
                }
                
                // Ensure socket is fully connected and synchronized
                if (this.socket && this.socket.connected) {
                    // Send a ping to ensure connection is active
                    this.socket.emit('ping', { timestamp: Date.now() });
                }
                
                // Wait 1000ms for all optimizations to complete
                setTimeout(() => {
                    console.log('[PHASER] Deep optimization complete, ready for spawn');
                    resolve();
                }, 1000);
            } catch (e) {
                console.warn('[PHASER] Deep optimization warning:', e);
                resolve(); // Resolve anyway to not block spawn
            }
        });
    }

    handleSinglePlayerClick() {
        try {
            console.log('[PHASER] Starting single player mode');
            
            // Reset player spawn flag to allow re-spawning
            this.playerSpawned = false;
            
            // Clean up existing player if any
            if (this.player) {
                this.player.destroy();
                this.player = null;
            }
            if (this.playerName) {
                this.playerName.destroy();
                this.playerName = null;
            }

            // Clean up any bots/remote players left over from a previous single-player round
            for (const id of Object.keys(this.remotePlayers)) {
                const rp = this.remotePlayers[id];
                if (rp.isLocalBot) {
                    rp.sprite.destroy();
                    if (rp.name) rp.name.destroy();
                    delete this.remotePlayers[id];
                }
            }
            this._outbreakScheduled = false;
            this._playerRole = 'human';
            this._usedBotNames = new Set();

            // Generate random username since nickname input has been removed
            const randomNum = String(Math.floor(Math.random() * 900) + 100).padStart(3, '0');
            const username = 'user' + randomNum;
            
            this.myId = 'local-player';
            
            const selfData = {
                id: this.myId,
                name: username,
                x: 1500,
                y: 2200,
                role: 'human',
                size: this.physicsConfig.BASE_SIZE,
                speed: this.physicsConfig.BASE_SPEED,
                skinIndex: Math.floor(Math.random() * 6)
            };
            
            this._pendingSelfData = selfData;
            this._pendingPlayersData = {};
            this._pendingPlayersData[this.myId] = selfData;
            
            // STAGE 1: INSTANT CARD HIDDEN (0ms)
            const menuWrapper = document.getElementById('menu-wrapper');
            const menuContainer = document.getElementById('menu-container');
            if (menuWrapper) {
                // Disable button to prevent double-click
                const singlePlayerBtn = document.getElementById('singleplayer-button');
                if (singlePlayerBtn) singlePlayerBtn.disabled = true;
                
                // Immediately hide the central UI login card
                if (menuContainer) {
                    menuContainer.style.display = 'none';
                }
                
                // STAGE 2: DEEP CORE OPTIMIZATION WINDOW (2000ms)
                this.deepOptimizeBeforeSpawn().then(() => {
                    // STAGE 3: INSTANT SMOOTH SPAWN (2000ms+)
                    // Spawn local bots and enter game
                    this.spawnLocalBots(5);
                    this._enterGame();
                    this.gamePhase = 'playing';
                    this.roundTimer = 300;
                    console.log('[PHASER]', username);
                    
                    // Fade out menu wrapper completely after spawn
                    setTimeout(() => {
                        menuWrapper.style.transition = 'opacity 150ms ease-out';
                        menuWrapper.style.opacity = '0';
                        setTimeout(() => {
                            menuWrapper.style.display = 'none';
                            menuWrapper.classList.add('hidden');
                        }, 150);
                    }, 100);

                    // Show HUD elements
                    const scoreDiv = document.getElementById('my-score-div');
                    const topBar = document.getElementById('standalone-top-bar');
                    const leaderboard = document.getElementById('game-leaderboard');
                    if (scoreDiv) scoreDiv.style.display = 'block';
                    if (topBar) topBar.style.display = 'flex';
                    if (leaderboard) leaderboard.style.display = 'block';
                });
            } else {
                // Fallback if menu wrapper not found
                this.spawnLocalBots(5);
                this._enterGame();
                this.gamePhase = 'playing';
                this.roundTimer = 300;
                console.log('[PHASER]', username);
            }
        } catch (e) {
            console.error('[PHASER] Failed to handle Single Player click:', e);
        }
    }

    // ═══════════════════════════════════════════════════════════════
    // OFFLINE BOT FACTORY — dynamic naming + human-first spawning
    // ═══════════════════════════════════════════════════════════════

    generateBotName() {
        if (!this._usedBotNames) this._usedBotNames = new Set();
        let name;
        let attempts = 0;
        do {
            name = 'user' + String(Math.floor(Math.random() * 900) + 100).padStart(3, '0');
            attempts++;
        } while (this._usedBotNames.has(name) && attempts < 50);
        this._usedBotNames.add(name);
        return name;
    }

    /** Ring spawn pattern around the official spawn point, same formula as server.js's spawnPos() */
    getRingSpawnPoint(slot) {
        const SPAWN_X = 1500;
        const SPAWN_Y = 2200;
        const ring = Math.floor(slot / 8);
        const angleStep = (Math.PI * 2) / 8;
        const angle = (slot % 8) * angleStep;
        const offset = 20 + ring * 25;
        let x = SPAWN_X + Math.cos(angle) * offset;
        let y = SPAWN_Y + Math.sin(angle) * offset;
        // Nudge onto a walkable tile if the ring math happened to land on a wall
        if (this.pathGrid && !this.isWalkableWorld(x, y)) {
            const nearest = this.findNearestWalkable(x, y);
            if (nearest) { x = nearest.x; y = nearest.y; }
        }
        return { x, y };
    }

    spawnLocalBots(count) {
        this.buildPathGrid(); // safe to call repeatedly; caches after first build
        this._usedBotNames = new Set([this._pendingSelfData ? this._pendingSelfData.name : null].filter(Boolean));

        for (let i = 0; i < count; i++) {
            const spawn = this.getRingSpawnPoint(i + 1); // +1 so bots don't stack exactly on the player's own ring slot
            const botId = 'bot-' + i;

            const botData = {
                id: botId,
                name: this.generateBotName(),
                x: spawn.x,
                y: spawn.y,
                role: 'human', // REQUIREMENT: all bots start as humans, never pre-spawned as zombies
                size: this.physicsConfig.BASE_SIZE,
                speed: this.physicsConfig.BASE_SPEED,
                skinIndex: Math.floor(Math.random() * 6)
            };

            this._pendingPlayersData[botId] = botData;
            this.createRemotePlayer(botData);

            if (this.remotePlayers[botId]) {
                this.remotePlayers[botId].isLocalBot = true;
                this.remotePlayers[botId].role = 'human';
                this.remotePlayers[botId].aiState = {
                    state: 'wander',       // wander | loot | flee | chase
                    path: [],
                    pathIndex: 0,
                    target: null,
                    repathTimer: 0,
                    stateTimer: Math.random() * 3 + 2, // time before first decision, staggered per bot
                };
            }
        }

        // Schedule the offline "outbreak": after a short countdown, one random bot
        // becomes the Alpha Zombie, mirroring the real STARTING -> IN_PROGRESS transition
        // instead of bots spawning pre-infected.
        this.scheduleOfflineOutbreak();
    }

    scheduleOfflineOutbreak() {
        if (this._outbreakScheduled) return;
        this._outbreakScheduled = true;
        this.time.delayedCall(12000, () => {
            if (!window.isSinglePlayer) return;
            const humanBotIds = Object.keys(this.remotePlayers).filter(
                id => this.remotePlayers[id].isLocalBot && this.remotePlayers[id].role === 'human'
            );
            if (humanBotIds.length === 0) return;
            const alphaId = humanBotIds[Math.floor(Math.random() * humanBotIds.length)];
            this.infectLocalBot(alphaId);
            if (this.roundText) this.roundText.setText('Outbreak! Survive!');
        });
    }

    /** Flip a bot from human to zombie: texture, tint, role, and AI state all switch together. */
    infectLocalBot(botId) {
        const bot = this.remotePlayers[botId];
        if (!bot || bot.role === 'zombie') return;
        bot.role = 'zombie';
        bot.sprite.setTexture('zombie');
        bot.sprite.setTint(0x99ff99);
        // Preserve scale to prevent shrinking glitch
        const currentScale = bot.sprite.scaleX;
        bot.sprite.setScale(currentScale);
        bot.speed = this.physicsConfig.BASE_SPEED * 0.85; // slightly slower than humans, matches original balance
        bot.aiState.state = 'chase';
        bot.aiState.path = [];
        bot.aiState.repathTimer = 0;

        // Award the real player score when THEY are the zombie making the infection —
        // mirrors server.js's applyInfection() bonus formula. Previously infections in
        // single-player never touched score at all, leaving the HUD frozen.
        if (window.isSinglePlayer && this._playerRole === 'zombie') {
            const bonus = Math.floor((this.playerScore || 0) * 0.60 + (this.player?.size || this.physicsConfig.BASE_SIZE) * 10);
            this.playerScore = (this.playerScore || 0) + bonus;
            this.updateScoreHUD();
        }
    }

    // ═══════════════════════════════════════════════════════════════
    // LIGHTWEIGHT GRID A* PATHFINDING (built from the real wall tilemap)
    // ═══════════════════════════════════════════════════════════════

    buildPathGrid() {
        if (this.pathGrid || !this.map || !this.layers.walls) return;
        const w = this.map.width;
        const h = this.map.height;
        const grid = new Uint8Array(w * h); // 1 = solid, 0 = walkable
        for (let ty = 0; ty < h; ty++) {
            for (let tx = 0; tx < w; tx++) {
                const tile = this.layers.walls.getTileAt(tx, ty);
                grid[ty * w + tx] = (tile && this.wallTileIds.has(tile.index)) ? 1 : 0;
            }
        }
        this.pathGrid = { grid, w, h, tileSize: 64 };
    }

    worldToTile(x, y) {
        const ts = this.pathGrid.tileSize;
        return { tx: Math.floor(x / ts), ty: Math.floor(y / ts) };
    }

    tileToWorldCenter(tx, ty) {
        const ts = this.pathGrid.tileSize;
        return { x: tx * ts + ts / 2, y: ty * ts + ts / 2 };
    }

    isWalkableTile(tx, ty) {
        const { grid, w, h } = this.pathGrid;
        if (tx < 0 || ty < 0 || tx >= w || ty >= h) return false;
        return grid[ty * w + tx] === 0;
    }

    isWalkableWorld(x, y) {
        if (!this.pathGrid) return true;
        const { tx, ty } = this.worldToTile(x, y);
        return this.isWalkableTile(tx, ty);
    }

    findNearestWalkable(x, y) {
        if (!this.pathGrid) return null;
        const { tx, ty } = this.worldToTile(x, y);
        for (let r = 0; r <= 6; r++) {
            for (let dy = -r; dy <= r; dy++) {
                for (let dx = -r; dx <= r; dx++) {
                    if (this.isWalkableTile(tx + dx, ty + dy)) {
                        return this.tileToWorldCenter(tx + dx, ty + dy);
                    }
                }
            }
        }
        return null;
    }

    /**
     * Simple grid A* (Manhattan heuristic, 8-directional). Maps here are small enough
     * (~35x57 tiles) that a plain array-scan open set is cheap; no heap library needed.
     * Returns an array of world-space waypoints, or [] if unreachable / grid not ready.
     */
    findPath(startX, startY, endX, endY) {
        if (!this.pathGrid) return [];
        const { w, h } = this.pathGrid;
        const start = this.worldToTile(startX, startY);
        let goal = this.worldToTile(endX, endY);
        if (!this.isWalkableTile(goal.tx, goal.ty)) {
            const nearest = this.findNearestWalkable(endX, endY);
            if (!nearest) return [];
            goal = this.worldToTile(nearest.x, nearest.y);
        }
        if (!this.isWalkableTile(start.tx, start.ty)) return [];

        const key = (tx, ty) => ty * w + tx;
        const open = [{ tx: start.tx, ty: start.ty, g: 0, f: 0 }];
        const cameFrom = new Map();
        const gScore = new Map([[key(start.tx, start.ty), 0]]);
        const closed = new Set();
        const MAX_NODES = 2000; // safety cap so a bad path request can't stall a frame
        let visited = 0;

        const heuristic = (tx, ty) => Math.abs(tx - goal.tx) + Math.abs(ty - goal.ty);
        const neighbors = [
            [1, 0], [-1, 0], [0, 1], [0, -1],
            [1, 1], [1, -1], [-1, 1], [-1, -1],
        ];

        while (open.length > 0 && visited < MAX_NODES) {
            visited++;
            let bestIdx = 0;
            for (let i = 1; i < open.length; i++) {
                if (open[i].f < open[bestIdx].f) bestIdx = i;
            }
            const current = open.splice(bestIdx, 1)[0];
            const ck = key(current.tx, current.ty);
            if (current.tx === goal.tx && current.ty === goal.ty) {
                // Reconstruct
                const path = [];
                let cur = ck;
                while (cameFrom.has(cur)) {
                    const [ptx, pty] = [cur % w, Math.floor(cur / w)];
                    path.unshift(this.tileToWorldCenter(ptx, pty));
                    cur = cameFrom.get(cur);
                }
                return path;
            }
            closed.add(ck);

            for (const [dx, dy] of neighbors) {
                const ntx = current.tx + dx;
                const nty = current.ty + dy;
                if (!this.isWalkableTile(ntx, nty)) continue;
                // Prevent cutting across a wall corner diagonally
                if (dx !== 0 && dy !== 0) {
                    if (!this.isWalkableTile(current.tx + dx, current.ty) || !this.isWalkableTile(current.tx, current.ty + dy)) continue;
                }
                const nk = key(ntx, nty);
                if (closed.has(nk)) continue;
                const stepCost = (dx !== 0 && dy !== 0) ? Math.SQRT2 : 1;
                const tentativeG = current.g + stepCost;
                if (!gScore.has(nk) || tentativeG < gScore.get(nk)) {
                    gScore.set(nk, tentativeG);
                    cameFrom.set(nk, ck);
                    open.push({ tx: ntx, ty: nty, g: tentativeG, f: tentativeG + heuristic(ntx, nty) });
                }
            }
        }
        return []; // unreachable within node budget
    }

    // ═══════════════════════════════════════════════════════════════
    // BOT STATE MACHINE: wander / loot / flee (humans) & chase (zombies)
    // ═══════════════════════════════════════════════════════════════

    updateLocalBots(delta) {
        if (!window.isSinglePlayer) return;
        this.buildPathGrid();
        if (!this.pathGrid) return;

        const dt = Math.min((delta || 16) / 1000, 0.1);

        // Gather current humans/zombies (bots + real player) for flee/chase/infection checks
        const zombiePositions = [];
        const humanEntries = [];
        for (const [id, bot] of Object.entries(this.remotePlayers)) {
            if (!bot.isLocalBot) continue;
            if (bot.role === 'zombie') zombiePositions.push({ id, x: bot.sprite.x, y: bot.sprite.y });
            else humanEntries.push({ id, x: bot.sprite.x, y: bot.sprite.y });
        }
        if (this.player) {
            if (this._playerRole === 'zombie') zombiePositions.push({ id: 'local-player', x: this.player.x, y: this.player.y });
            else humanEntries.push({ id: 'local-player', x: this.player.x, y: this.player.y });
        }

        for (const [id, bot] of Object.entries(this.remotePlayers)) {
            if (!bot.isLocalBot || !bot.aiState) continue;
            const ai = bot.aiState;
            ai.stateTimer -= dt;
            ai.repathTimer -= dt;

            if (bot.role === 'zombie') {
                this.updateZombieBot(id, bot, ai, humanEntries, dt);
            } else {
                this.updateHumanBot(id, bot, ai, zombiePositions, dt);
            }

            this.moveBotAlongPath(bot, ai, dt);
        }
    }

    updateZombieBot(id, bot, ai, humanEntries, dt) {
        // Find nearest human (bot or the real player) to chase via A*
        let nearest = null;
        let nearestDist = Infinity;
        for (const h of humanEntries) {
            const d = Math.hypot(h.x - bot.sprite.x, h.y - bot.sprite.y);
            if (d < nearestDist) { nearestDist = d; nearest = h; }
        }
        if (!nearest) return;

        ai.state = 'chase';
        if (ai.repathTimer <= 0 || !ai.target || Math.hypot(nearest.x - ai.target.x, nearest.y - ai.target.y) > 80) {
            ai.target = { x: nearest.x, y: nearest.y };
            ai.path = this.findPath(bot.sprite.x, bot.sprite.y, nearest.x, nearest.y);
            ai.pathIndex = 0;
            ai.repathTimer = 0.8; // repath a few times a second while chasing, not every frame
        }

        // Infection on contact
        const infectRadius = ((bot.size || this.physicsConfig.BASE_SIZE) + this.physicsConfig.BASE_SIZE) / 2 + 6;
        if (nearestDist < infectRadius) {
            if (id === undefined) return;
            if (nearest.id === 'local-player') {
                // Player caught by a bot zombie -- reuse the same infection visuals as multiplayer
                if (this._playerRole !== 'zombie' && this.player) {
                    this._playerRole = 'zombie';
                    this.player.setTexture('zombie');
                    this.player.setTint(0x99ff99);
                }
            } else if (this.remotePlayers[nearest.id]) {
                this.infectLocalBot(nearest.id);
            }
        }
    }

    updateHumanBot(id, bot, ai, zombiePositions, dt) {
        // Check for nearby zombies to flee from
        let nearestZombieDist = Infinity;
        let nearestZombie = null;
        for (const z of zombiePositions) {
            const d = Math.hypot(z.x - bot.sprite.x, z.y - bot.sprite.y);
            if (d < nearestZombieDist) { nearestZombieDist = d; nearestZombie = z; }
        }

        const FLEE_RADIUS = 350;
        if (nearestZombie && nearestZombieDist < FLEE_RADIUS) {
            if (ai.state !== 'flee' || ai.repathTimer <= 0) {
                ai.state = 'flee';
                // Path to a walkable point roughly opposite the zombie
                const awayAngle = Math.atan2(bot.sprite.y - nearestZombie.y, bot.sprite.x - nearestZombie.x);
                const fleeDist = 500;
                const targetX = bot.sprite.x + Math.cos(awayAngle) * fleeDist;
                const targetY = bot.sprite.y + Math.sin(awayAngle) * fleeDist;
                const walkable = this.findNearestWalkable(targetX, targetY) || this.tileToWorldCenter(this.worldToTile(bot.sprite.x, bot.sprite.y).tx, this.worldToTile(bot.sprite.x, bot.sprite.y).ty);
                ai.target = walkable;
                ai.path = this.findPath(bot.sprite.x, bot.sprite.y, walkable.x, walkable.y);
                ai.pathIndex = 0;
                ai.repathTimer = 1.0;
            }
            return;
        }

        // No nearby threat: alternate between wandering and simulated looting/shopping
        if ((ai.path.length === 0 || ai.pathIndex >= ai.path.length) && ai.stateTimer <= 0) {
            if (ai.state === 'loot') {
                // Finished "looting" -- simulate purchase action
                this.simulateBotPurchase(bot);
                // Resume wandering
                ai.state = 'wander';
                ai.stateTimer = Math.random() * 2 + 1;
                this.pickWanderTarget(bot, ai);
            } else if (Math.random() < 0.3) {
                // Simulate looting/interacting: pick a nearby point of interest and pause there
                ai.state = 'loot';
                this.pickWanderTarget(bot, ai, 250); // shorter-range target = "nearby structure"
                ai.stateTimer = Math.random() * 2.5 + 1.5; // pause duration once arrived, set again on arrival below
            } else {
                ai.state = 'wander';
                this.pickWanderTarget(bot, ai);
                ai.stateTimer = Math.random() * 3 + 2;
            }
        }
    }

    pickWanderTarget(bot, ai, range = 700) {
        const angle = Math.random() * Math.PI * 2;
        const dist = 150 + Math.random() * range;
        const rawX = bot.sprite.x + Math.cos(angle) * dist;
        const rawY = bot.sprite.y + Math.sin(angle) * dist;
        const walkable = this.findNearestWalkable(rawX, rawY);
        if (!walkable) return;
        ai.target = walkable;
        ai.path = this.findPath(bot.sprite.x, bot.sprite.y, walkable.x, walkable.y);
        ai.pathIndex = 0;
        ai.repathTimer = 2.0;
    }

    simulateBotPurchase(bot) {
        // Simulate bot purchasing a random item from shop
        const shopItems = [
            { name: 'Pistol', price: 500 },
            { name: 'Shotgun', price: 500 },
            { name: 'Rifle', price: 1000 },
            { name: 'SMG', price: 1500 },
            { name: 'Sniper', price: 2000 },
            { name: 'Machine Gun', price: 2000 }
        ];
        const randomItem = shopItems[Math.floor(Math.random() * shopItems.length)];
        console.log('[PHASER] Bot', bot.name?.text, 'simulated purchase:', randomItem.name, 'for', randomItem.price, 'pts');
        // In a full implementation, this would update bot inventory/stats
        bot.hasWeapon = true;
        bot.weapon = randomItem.name;
    }

    moveBotAlongPath(bot, ai, dt) {
        if (!ai.path || ai.pathIndex >= ai.path.length) return;

        const waypoint = ai.path[ai.pathIndex];
        const dx = waypoint.x - bot.sprite.x;
        const dy = waypoint.y - bot.sprite.y;
        const dist = Math.hypot(dx, dy);

        const ARRIVE_THRESHOLD = 8;
        if (dist < ARRIVE_THRESHOLD) {
            ai.pathIndex++;
            if (ai.pathIndex >= ai.path.length && ai.state === 'loot') {
                // Arrived at the loot spot -- pause here for the remaining stateTimer
                // (already set when the loot target was picked; do nothing, just stop moving)
            }
            return;
        }

        const speedMult = ai.state === 'flee' ? 1.15 : (ai.state === 'chase' ? 1.0 : 0.75);
        const speed = (bot.speed || this.physicsConfig.BASE_SPEED) * speedMult * dt;
        const moveX = (dx / dist) * Math.min(speed, dist);
        const moveY = (dy / dist) * Math.min(speed, dist);

        // Calculate new position
        let newX = bot.sprite.x + moveX;
        let newY = bot.sprite.y + moveY;
        
        // Apply wall collision resolution (same as player)
        const collision = this.resolveWallCollision(newX, newY, bot.size || this.physicsConfig.BASE_SIZE);
        newX = collision.x;
        newY = collision.y;

        bot.sprite.x = newX;
        bot.sprite.y = newY;
        bot.logicalX = bot.sprite.x;
        bot.logicalY = bot.sprite.y;
        bot.sprite.rotation = Math.atan2(dy, dx) + Math.PI / 2;

        if (bot.name) {
            const r = (bot.size || this.physicsConfig.BASE_SIZE) / 2;
            bot.name.x = bot.sprite.x;
            bot.name.y = bot.sprite.y - r - 15;
        }
    }

    _enterGame() {
        if (this.playerSpawned) return;
        
        console.log('[PHASER] _enterGame called - playerSpawned:', this.playerSpawned, 'has _pendingSelfData:', !!this._pendingSelfData);
        
        // Spawn player FIRST, then transition UI
        this.spawnPlayer(this._pendingSelfData);
        
        // Then spawn remote players/bots
        for (const id of Object.keys(this._pendingPlayersData || {})) {
            if (id === this.myId) continue;
            this.createRemotePlayer(this._pendingPlayersData[id]);
        }
        
        // Finally transition UI after entities are created
        this.transitionToGame();
        
        console.log('[PHASER] _enterGame completed - playerSpawned:', this.playerSpawned);
    }

    transitionToGame() {
        try {
            // Support both old mainMenu and new menu-wrapper
            const mainMenu = document.getElementById('mainMenu') || document.getElementById('menu-wrapper');
            const hud = document.getElementById('hud');
            
            if (mainMenu) {
                if (mainMenu.id === 'menu-wrapper') {
                    mainMenu.classList.add('hidden');
                } else {
                    mainMenu.style.display = 'none';
                }
            }
            if (hud) hud.style.display = 'block';
            
            const phaserCanvas = this.sys.game.canvas;
            if (phaserCanvas) phaserCanvas.style.display = 'block';
            
            // Start camera follow for both multiplayer and single player
            if (this.player) {
                this.cameras.main.startFollow(this.player, true, 0.12, 0.12);
            }
        } catch (e) {
            console.error('[PHASER] Failed to transition to game:', e);
        }
    }

    createRemotePlayer(playerData) {
        if (this.remotePlayers[playerData.id]) return;
        try {
            const spriteKey = playerData.role === 'zombie' ? 'zombie' : 'human';
            
            // Add radius offset to account for server treating x/y as top-left corner
            // while Phaser sprites use centered origin
            const r = (playerData.size || this.physicsConfig.BASE_SIZE) / 2; // Use physics config instead of hardcoded 40
            const remotePlayer = this.add.sprite(playerData.x + r, playerData.y + r, spriteKey);
            remotePlayer.setScale(this.calculateScale(playerData.size || this.physicsConfig.BASE_SIZE));  // Match local player's grow-aware scale
            remotePlayer.rotation = (playerData.angle || 0) + Math.PI / 2; // Same convention as local player's facing rotation
            remotePlayer.setDepth(3);
            
            // Apply zombie tint for zombie bots
            if (playerData.role === 'zombie') {
                remotePlayer.setTint(0x99ff99); // Green tint for zombies
            }
            
            const remoteName = this.add.text(playerData.x + r, playerData.y + r - 50, playerData.name || 'user123', {
                fontSize: '18px',
                fontFamily: 'Arial',
                fontStyle: 'bold',
                color: '#ffffff', // White for remote players
                strokeThickness: 0 // Remove black stroke
            });
            remoteName.setOrigin(0.5);
            remoteName.setDepth(4);
            this.remotePlayers[playerData.id] = {
                sprite: remotePlayer,
                name: remoteName,
                logicalX: playerData.x,
                logicalY: playerData.y,
                size: playerData.size || this.physicsConfig.BASE_SIZE,
                speed: playerData.speed || this.physicsConfig.BASE_SPEED * 0.7
            };
            
            console.log('[PHASER] Created remote player:', playerData.id, 'at', playerData.x, playerData.y, 'with sprite:', spriteKey);
        } catch (e) {
            console.error('[PHASER] Failed to create remote player:', e);
        }
    }

    updateRemotePlayer(playerId, pData) {
        // Don't create from incomplete movement data (playersMoved has no name field)
        // Wait for newPlayer/currentPlayers event to properly create with full data
        if (!this.remotePlayers[playerId]) return;
        const remotePlayer = this.remotePlayers[playerId];
        
        // Add radius offset to account for server treating x/y as top-left corner
        // while Phaser sprites use centered origin
        const r = (pData.size || remotePlayer.size || this.physicsConfig.BASE_SIZE) / 2; // Same radius formula as server (size / 2)
        if (pData.size) remotePlayer.size = pData.size;
        remotePlayer.sprite.x = pData.x + r;
        remotePlayer.sprite.y = pData.y + r;
        if (typeof pData.angle === 'number') {
            remotePlayer.sprite.rotation = pData.angle + Math.PI / 2; // Same convention as local player's facing rotation
        }
        remotePlayer.logicalX = pData.x;
        remotePlayer.logicalY = pData.y;

        // Sync alpha zombie nose overlay position and rotation
        if (remotePlayer.alphaNose) {
            remotePlayer.alphaNose.x = pData.x + r;
            remotePlayer.alphaNose.y = pData.y + r - 8;
            remotePlayer.alphaNose.rotation = pData.angle || 0;
        }
        if (remotePlayer.name) {
            remotePlayer.name.x = pData.x + r;
            remotePlayer.name.y = pData.y + r - 50;
        }
        const spriteKey = pData.role === 'zombie' ? 'zombie' : 'human';
        if (remotePlayer.sprite.texture.key !== spriteKey) {
            remotePlayer.sprite.setTexture(spriteKey);
            // Apply zombie tint when role changes to zombie
            if (pData.role === 'zombie') {
                remotePlayer.sprite.setTint(0x99ff99); // Green tint for regular zombie
            } else {
                remotePlayer.sprite.clearTint();
            }
        }
    }

    removeRemotePlayer(playerId) {
        if (this.remotePlayers[playerId]) {
            this.remotePlayers[playerId].sprite.destroy();
            this.remotePlayers[playerId].name.destroy();
            delete this.remotePlayers[playerId];
        }
    }
}

// ═══════════════════════════════════════════════════════════════
// PHASER GAME CONFIG
// ═══════════════════════════════════════════════════════════════
const config = {
    type: Phaser.AUTO,
    width: window.innerWidth,
    height: window.innerHeight,
    parent: document.body,
    backgroundColor: '#000000',
    scale: {
        mode: Phaser.Scale.RESIZE,
        autoCenter: Phaser.Scale.CENTER_BOTH
    },
    render: {
        pixelArt: true,
        roundPixels: true,
        antialias: false
    },
    physics: {
        default: 'matter',
        matter: {
            gravity: { y: 0 },
            debug: false,
            runner: {
                fps: 60,
                isFixed: true
            }
        }
    },
    scene: MainScene
};

const game = new Phaser.Game(config);