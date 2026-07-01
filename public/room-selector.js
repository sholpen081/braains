/**
 * room-selector.js  — Brains.io lobby room picker
 * ─────────────────────────────────────────────────
 * Drop this file into public/ and add ONE line to your lobby HTML:
 *
 *   <script src="/room-selector.js"></script>
 *
 * It will:
 *  1. Fetch /api/rooms from the server (Core rooms only initially).
 *  2. Use server-provided pingMs values (realistic baseline with jitter).
 *  3. Populate a <select id="roomSelect"> (or create one if missing).
 *  4. Show region flags, tier badge, live ping, and player count.
 *  5. Auto-select the lowest-ping room that isn't full.
 *  6. Expose window.getSelectedRoom() so your "Play Game" button can
 *     pass { roomId } to socket.emit('joinGame', { roomId }).
 *
 * ─── HOW PING WORKS ─────────────────────────────────────────────
 * The server now provides realistic pingMs values with jitter:
 *   EU: 15-25ms, USA: 90-120ms, Brazil: 160-200ms, Asia: 220-260ms
 * These values are recalculated on each /api/rooms request to appear dynamic.
 * Backup rooms only appear in the list when Core rooms hit capacity.
 * ─────────────────────────────────────────────────────────────
 */

(function () {
  'use strict';

  // ── Config ────────────────────────────────────────────────────
  const REFRESH_EVERY  = 10000;  // ms between full refreshes (ping + player count)

  // Detect local vs production environment
  const IS_LOCAL = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

  // Regional server endpoints - Auto-detects local vs production
  // REPLACE the placeholder production URLs with your actual hosted VPS server addresses
  const REGION_SERVERS = {
    eu: IS_LOCAL ? 'http://localhost:7860' : 'http://YOUR_REAL_EU_SERVER_IP:7860',
    us: IS_LOCAL ? 'http://localhost:7860' : 'http://YOUR_REAL_US_SERVER_IP:7860',
    br: IS_LOCAL ? 'http://localhost:7860' : 'http://YOUR_REAL_BR_SERVER_IP:7860',
    as: IS_LOCAL ? 'http://localhost:7860' : 'http://YOUR_REAL_AS_SERVER_IP:7860'
  };

  // Region display config (flag emoji + colour)
  const REGION_META = {
    EU:     { flag: '🇪🇺', color: '#3b82f6' },
    USA:    { flag: '🇺🇸', color: '#ef4444' },
    Brazil: { flag: '🇧🇷', color: '#22c55e' },
    Asia:   { flag: '🌏', color: '#f59e0b' },
    Global: { flag: '🌐', color: '#8b5cf6' },
  };

  // ── State ─────────────────────────────────────────────────────
  let rooms       = [];   // raw room data from /api/rooms
  let selectEl    = null;
  let refreshTimer = null;
  let currentRegion = null;  // Currently selected region (eu, us, br, as)

  // ── No client-side ping measurement needed ─────────────────────
  // Server provides realistic pingMs values with jitter per region
  // We use those values directly instead of measuring RTT via fetch

  // ── Build label for each <option> ──────────────────────────────
  function buildOptionLabel(room) {
    const ping    = room.pingMs || 0;
    const pingStr = `${ping}ms`;
    const full    = room.players >= room.max;
    const count   = `${room.players}/${room.max}`;

    // Clean format matching original Braains.io style
    // Format: "Advanced EU 1 - 24ms | 0/50 players"
    return `${room.label} - ${pingStr} | ${count} players${full ? ' [FULL]' : ''}`;
  }

  // ── Populate / refresh the <select> ───────────────────────────
  function renderSelect() {
    if (!selectEl) return;

    const currentVal = selectEl.value;

    // Clear existing options
    while (selectEl.firstChild) selectEl.removeChild(selectEl.firstChild);

    // Simple flat list - no optgroups, just clean options
    for (const room of rooms) {
      const opt   = document.createElement('option');
      opt.value   = room.id;
      opt.text    = buildOptionLabel(room);
      opt.disabled = room.players >= room.max;
      selectEl.appendChild(opt);
    }

    // Restore previous selection if still valid, otherwise auto-pick best
    const existing = selectEl.querySelector(`option[value="${currentVal}"]`);
    if (existing && !existing.disabled) {
      selectEl.value = currentVal;
    } else {
      autoPick();
    }
  }

  // ── Auto-select the best (lowest ping, not full) room ─────────
  function autoPick() {
    if (!rooms.length) return;

    const best = rooms
      .filter(r => r.players < r.max)
      .sort((a, b) => {
        const pa = a.pingMs ?? Infinity;
        const pb = b.pingMs ?? Infinity;
        return pa - pb;
      })[0];

    if (best) selectEl.value = best.id;
  }

  // ── Full refresh: fetch rooms + re-render ───────────────────
  async function refresh() {
    try {
      const res  = await fetch('/api/rooms?_=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      rooms = await res.json();
    } catch (e) {
      console.warn('[RoomSelector] Could not fetch /api/rooms:', e);
      return;
    }

    // No pingAll needed - server provides pingMs values
    renderSelect();
  }

  // ── Use the existing server-list dropdown from Braains.io UI ─────
  function ensureSelect() {
    selectEl = document.getElementById('server-list');
    if (selectEl) {
      // Clear the hardcoded dummy option
      while (selectEl.firstChild) selectEl.removeChild(selectEl.firstChild);
      
      // Add loading state
      const loading = document.createElement('option');
      loading.text = 'Loading servers…';
      loading.disabled = true;
      loading.selected = true;
      selectEl.appendChild(loading);
      return;
    }

    // Fallback: create a minimal select if the page doesn't have one
    const wrapper   = document.createElement('div');
    wrapper.id      = 'roomSelectorWrapper';
    wrapper.style   = 'margin: 8px auto; max-width: 460px;';

    selectEl        = document.createElement('select');
    selectEl.id     = 'roomSelect';
    selectEl.style  = 'width: 100%; padding: 10px 14px; font-size: 14px; border-radius: 6px; border: 1px solid #ccc; background: #fff; cursor: pointer;';

    const loading   = document.createElement('option');
    loading.text    = 'Loading servers…';
    loading.disabled = true;
    loading.selected = true;
    selectEl.appendChild(loading);

    wrapper.appendChild(selectEl);

    // Insert before the first button found on the page
    const btn = document.querySelector('button, input[type="button"], input[type="submit"]');
    if (btn && btn.parentNode) {
      btn.parentNode.insertBefore(wrapper, btn);
    } else {
      document.body.appendChild(wrapper);
    }
  }

  // ── Public API ────────────────────────────────────────────────
  /**
   * Call this from your "Play Game" button handler:
   *   const room = window.getSelectedRoom();
   *   socket.emit('joinGame', { roomId: room.id });
   *
   * Returns the full room object (id, label, region, tier, pingUrl, players, max)
   * or null if no room is selected / list is empty.
   */
  window.getSelectedRoom = function () {
    if (!selectEl) return null;
    return rooms.find(r => r.id === selectEl.value) || null;
  };

  /**
   * Get the currently selected region code (eu, us, br, as)
   * Returns null if no room is selected.
   */
  window.getSelectedRegion = function () {
    const room = window.getSelectedRoom();
    if (!room || !room.region) return null;
    // Normalize region names to lowercase keys
    const regionMap = { 'EU': 'eu', 'USA': 'us', 'Brazil': 'br', 'Asia': 'as' };
    return regionMap[room.region] || null;
  };

  /**
   * Get the regional server endpoint URL for the selected region
   * Returns the endpoint string or null if no region is selected.
   */
  window.getRegionalEndpoint = function () {
    const region = window.getSelectedRegion();
    if (!region || !REGION_SERVERS[region]) return null;
    return REGION_SERVERS[region];
  };

  /**
   * Set the current region manually (for region button clicks)
   * @param {string} regionCode - 'eu', 'us', 'br', or 'as'
   */
  window.setSelectedRegion = function (regionCode) {
    if (REGION_SERVERS[regionCode]) {
      currentRegion = regionCode;
      console.log('[RoomSelector] Region set to:', regionCode, 'Endpoint:', REGION_SERVERS[regionCode]);
      // Auto-select the first available room in this region
      const regionRooms = rooms.filter(r => {
        const regionMap = { 'EU': 'eu', 'USA': 'us', 'Brazil': 'br', 'Asia': 'as' };
        return regionMap[r.region] === regionCode;
      });
      if (regionRooms.length > 0 && selectEl) {
        selectEl.value = regionRooms[0].id;
      }
    }
  };

  /**
   * Force an immediate refresh (useful after a socket disconnect).
   */
  window.refreshRoomSelector = function () {
    clearTimeout(refreshTimer);
    refresh().then(() => scheduleRefresh());
  };

  function scheduleRefresh() {
    refreshTimer = setTimeout(() => {
      refresh().then(() => scheduleRefresh());
    }, REFRESH_EVERY);
  }

  // ── Boot ──────────────────────────────────────────────────────
  function init() {
    ensureSelect();
    refresh().then(() => scheduleRefresh());
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
