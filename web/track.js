// Shared by the simulation and renderer. Screen coordinates: x right, y down.
(function (root) {
  'use strict';

  const TRACK = {
    id: 'lab-loop-v1', width: 800, height: 600,
    // Simple clockwise polygons. The road is inside outer and outside inner.
    outer: [[120, 40], [680, 40], [760, 120], [760, 480], [680, 560], [120, 560], [40, 480], [40, 120]],
    inner: [[220, 200], [580, 200], [600, 220], [600, 380], [580, 400], [220, 400], [200, 380], [200, 220]],
    starts: [{ x: 340, y: 100, angle: 0 }, { x: 340, y: 150, angle: 0 }],
    // Gate 0 is the finish. Cross 1, 2, 3, then 0 to complete a lap.
    // normal points in the permitted travel direction.
    checkpoints: [
      { a: [400, 40], b: [400, 200], normal: [1, 0] },
      { a: [600, 300], b: [760, 300], normal: [0, 1] },
      { a: [400, 400], b: [400, 560], normal: [-1, 0] },
      { a: [40, 300], b: [200, 300], normal: [0, -1] },
    ],
  };

  function inside(x, y, polygon) {
    let result = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [ax, ay] = polygon[i];
      const [bx, by] = polygon[j];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) result = !result;
    }
    return result;
  }

  function edgeDistance(x, y, polygon) {
    return Math.min(...polygon.map((a, i) => {
      const b = polygon[(i + 1) % polygon.length];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
    }));
  }

  function onRoad(track, x, y, radius = 0) {
    return inside(x, y, track.outer) && !inside(x, y, track.inner)
      && edgeDistance(x, y, track.outer) >= radius
      && edgeDistance(x, y, track.inner) >= radius;
  }

  // Returns the fraction of a movement at which a forward gate crossing occurs.
  function crossing(from, to, gate) {
    const side = (p) => (p.x - gate.a[0]) * gate.normal[0] + (p.y - gate.a[1]) * gate.normal[1];
    const before = side(from), after = side(to);
    if (before >= 0 || after < 0) return null;
    const t = -before / (after - before);
    const x = from.x + (to.x - from.x) * t, y = from.y + (to.y - from.y) * t;
    const dx = gate.b[0] - gate.a[0], dy = gate.b[1] - gate.a[1];
    const along = ((x - gate.a[0]) * dx + (y - gate.a[1]) * dy) / (dx * dx + dy * dy);
    return along >= 0 && along <= 1 ? t : null;
  }

  // Freeze the default data; createGame takes its own copy of custom geometry.
  function freeze(value) {
    Object.values(value).forEach((v) => { if (v && typeof v === 'object') freeze(v); });
    return Object.freeze(value);
  }
  freeze(TRACK);
  const api = { TRACK, onRoad, crossing };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RacingTrack = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
