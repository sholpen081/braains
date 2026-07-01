// Braains.io bitmap fonts (PNG atlas + XML glyph map + stroke layer)
const BitmapFont = (() => {
  const cache = {};
  const tintCache = {};
  let ready = false;
  let readyPromise = null;

  const DEFS = {
    verdana: {
      png: '/assets/fonts/Verdana.png',
      xml: '/assets/fonts/Verdana.xml',
      stroke: '/assets/fonts/VerdanaStroke.png',
    },
    verdanaBold: {
      png: '/assets/fonts/VerdanaBold.png',
      xml: '/assets/fonts/VerdanaBold.xml',
      stroke: '/assets/fonts/VerdanaBoldStroke.png',
    },
    arialBold: {
      png: '/assets/fonts/ArialBold.png',
      xml: '/assets/fonts/ArialBold.xml',
    },
  };

  function parseXml(text) {
    const doc = new DOMParser().parseFromString(text, 'text/xml');
    const chars = {};
    doc.querySelectorAll('char').forEach((node) => {
      const id = Number(node.getAttribute('id'));
      chars[id] = {
        x: Number(node.getAttribute('x')),
        y: Number(node.getAttribute('y')),
        w: Number(node.getAttribute('width')),
        h: Number(node.getAttribute('height')),
        xo: Number(node.getAttribute('xoffset')),
        yo: Number(node.getAttribute('yoffset')),
        xa: Number(node.getAttribute('xadvance')),
      };
    });
    const common = doc.querySelector('common');
    return {
      lineHeight: Number(common.getAttribute('lineHeight')),
      base: Number(common.getAttribute('base')),
      chars,
    };
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load ${src}`));
      img.src = src;
    });
  }

  async function loadFont(key) {
    const def = DEFS[key];
    try {
      const [fill, xmlText, stroke] = await Promise.all([
        loadImage(def.png),
        fetch(def.xml).then((r) => { if (!r.ok) throw new Error(def.xml); return r.text(); }),
        def.stroke ? loadImage(def.stroke) : Promise.resolve(null),
      ]);
      cache[key] = { fill, stroke, data: parseXml(xmlText) };
    } catch (err) {
      console.warn(`Bitmap font unavailable: ${key}`, err);
    }
  }

  function tint(img, color) {
    const ck = `${img.src}|${color}`;
    if (tintCache[ck]) return tintCache[ck];
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, c.width, c.height);
    tintCache[ck] = c;
    return c;
  }

  function measure(fontKey, text, scale) {
    const font = cache[fontKey] || cache.verdanaBold || cache.verdana;
    if (!font) return text.length * 8 * scale;
    let w = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = font.data.chars[text.charCodeAt(i)] || font.data.chars[65533];
      if (ch) w += ch.xa * scale;
    }
    return w;
  }

  function draw(ctx, fontKey, text, x, y, color, opts = {}) {
    const font = cache[fontKey] || cache.verdanaBold || cache.verdana;
    if (!font || !text) return text.length * 8 * (opts.scale || 1);

    const scale = opts.scale || 1;
    const align = opts.align || 'left';
    const stroke = opts.stroke !== false;
    const total = measure(fontKey, text, scale);
    let penX = x;
    if (align === 'center') penX = x - total / 2;
    if (align === 'right') penX = x - total;

    const fillSheet = tint(font.fill, color);
    const strokeSheet = stroke && font.stroke ? tint(font.stroke, '#000000') : null;

    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      const ch = font.data.chars[code] || font.data.chars[65533];
      if (!ch) continue;
      const dx = penX + ch.xo * scale;
      const dy = y + ch.yo * scale;
      const dw = ch.w * scale;
      const dh = ch.h * scale;
      if (strokeSheet) {
        ctx.drawImage(strokeSheet, ch.x, ch.y, ch.w, ch.h, dx, dy, dw, dh);
      }
      ctx.drawImage(fillSheet, ch.x, ch.y, ch.w, ch.h, dx, dy, dw, dh);
      penX += ch.xa * scale;
    }
    return total;
  }

  function init() {
    if (readyPromise) return readyPromise;
    readyPromise = Promise.all(Object.keys(DEFS).map(loadFont))
      .then(() => { ready = Object.keys(cache).length > 0; });
    return readyPromise;
  }

  function isReady() { return ready; }

  return { init, isReady, draw, measure };
})();
