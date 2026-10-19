// renderer-oss.js — Trident read-only diagram renderer (OSS)
// Input: Trident markup text → parser.js graphData → SVG / Canvas / PNG
// No dependencies beyond parser.js. No mutation, no editing, no collab.

// ---------------------------------------------------------------------------
// Layout constants
// ---------------------------------------------------------------------------

const DEFAULT_NODE_W = 120;
const DEFAULT_NODE_H = 40;
const LABEL_LINE_H = 15; // node label line height at font-size 12
const CONTAINER_PADDING = 40;
const CONTAINER_LABEL_H = 24;
const GRID_SPACING_X = 160;
const GRID_SPACING_Y = 90;
const DIAGRAM_PADDING = 48;

const CONTAINER_FILLS = [
  '#E3F2FD', '#F3E5F5', '#E8F5E9', '#FFF3E0',
  '#FCE4EC', '#E0F7FA', '#F9FBE7', '#EDE7F6',
];
const CONTAINER_STROKE  = '#9E9E9E';
const NODE_FILL         = '#FFFFFF';
const NODE_STROKE       = '#90A4AE';
const CONN_COLOR        = '#607D8B';
const TEXT_DARK         = '#212121';
const TEXT_MID          = '#546E7A';
const BG_FILL           = '#FAFAFA';
const ANNO_STICKY_FILL  = '#FFF9C4';
const ANNO_STICKY_STROKE = '#FFD700';
const ANNO_BODY_STROKE  = '#CCCCCC';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Truncate string to fit within maxPx (rough: ~7px per char). */
function clip(s, maxPx) {
  const maxCh = Math.max(1, Math.floor(maxPx / 7));
  return s.length <= maxCh ? s : s.slice(0, maxCh - 1) + '…';
}

/** Assign grid positions to nodes that have no x/y. */
function autoLayout(nodes) {
  const unpos = nodes.filter(n => n.x == null || n.y == null);
  if (unpos.length === 0) return;
  const cols = Math.max(1, Math.ceil(Math.sqrt(unpos.length)));
  unpos.forEach((n, i) => {
    n.x = 100 + (i % cols) * GRID_SPACING_X;
    n.y = 100 + Math.floor(i / cols) * GRID_SPACING_Y;
  });
}

/** Bounding rect of all nodes belonging to a container (world coords). */
function containerChildBounds(containerId, nodes) {
  const kids = nodes.filter(n => String(n.container ?? '') === containerId && !n.isContainer);
  if (kids.length === 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of kids) {
    const w = n.width ?? DEFAULT_NODE_W;
    const h = nodeHeight(n);
    minX = Math.min(minX, n.x - w / 2);
    minY = Math.min(minY, n.y - h / 2);
    maxX = Math.max(maxX, n.x + w / 2);
    maxY = Math.max(maxY, n.y + h / 2);
  }
  return {
    x: minX - CONTAINER_PADDING,
    y: minY - CONTAINER_PADDING - CONTAINER_LABEL_H,
    w: (maxX - minX) + CONTAINER_PADDING * 2,
    h: (maxY - minY) + CONTAINER_PADDING * 2 + CONTAINER_LABEL_H,
  };
}

/** BPMN events/gateways draw their label under the marker, not inside it. */
function isLabelBelow(n) {
  const t = String(n.shapeType || '').toLowerCase();
  return t.startsWith('bpmn-') && (t.includes('event') || t.includes('gateway'));
}

/** A node's label split on explicit line breaks ("\n", or a literal <br/>). */
function labelLines(n) {
  return String(n.label ?? n.id ?? '').split(/\n|<br\s*\/?>/i);
}

/** Node height: explicit, else tall enough for its label lines. */
function nodeHeight(n) {
  if (n.height != null) return n.height;
  if (isLabelBelow(n)) return DEFAULT_NODE_H;
  return Math.max(DEFAULT_NODE_H, labelLines(n).length * LABEL_LINE_H + 12);
}

/** <text> with one <tspan> per line; the first line's baseline is at `y`. */
function multilineText(x, y, lines, lineH, attrs) {
  if (lines.length <= 1) return `<text x="${x}" y="${y}" ${attrs}>${lines[0] ?? ''}</text>`;
  const spans = lines.map((l, i) => `<tspan x="${x}" dy="${i === 0 ? 0 : lineH}">${l}</tspan>`).join('');
  return `<text x="${x}" y="${y}" ${attrs}>${spans}</text>`;
}

/**
 * The outline a node's shapeType is drawn with. Used for both drawing and
 * connection clipping, so an edge always ends on the outline that is drawn.
 */
function outlineKind(t) {
  if (t === 'diamond' || t === 'flowchart-decision' || t.startsWith('bpmn-gateway') || t.startsWith('uml-decision') || t === 'uml-junction' || t === 'uml-choice') return 'diamond';
  if (t === 'flowchart-double-circle' || t === 'bpmn-end-event' || t === 'bpmn-terminate-event' || t === 'uml-final-state' || t === 'uml-flow-final') return 'double-ellipse';
  if (t === 'circle' || t === 'ellipse' || t === 'flowchart-circle' || t.startsWith('bpmn-') && t.includes('event') || t.startsWith('uml-') && (t.includes('state') || t.includes('point') || t.includes('socket')) || t === 'drop' || t === 'organic-bubble') return 'ellipse';
  if (t === 'cylinder' || t.startsWith('flowchart-cylinder') || t.includes('storage') || t === 'bpmn-data-store' || t === 'uml-database' || t === 'uml-datastore') return 'cylinder';
  if (t === 'stadium' || t === 'flowchart-stadium' || t === 'flowchart-loop-limit') return 'stadium';
  if (t === 'flowchart-subroutine' || t === 'bpmn-subprocess' || t === 'bpmn-call-activity' || t === 'uml-component') return 'subroutine';
  if (t === 'hexagon' || t === 'flowchart-hexagon' || t === 'octagon') return 'hexagon';
  if (t === 'parallelogram' || t === 'flowchart-parallelogram' || t === 'flowchart-manual-input') return 'parallelogram';
  if (t === 'flowchart-parallelogram-alt') return 'parallelogram-alt';
  if (t === 'trapezoid' || t === 'flowchart-trapezoid') return 'trapezoid';
  if (t === 'flowchart-inv-trapezoid') return 'inv-trapezoid';
  if (t === 'rounded-rect' || t === 'flowchart-rounded' || t.startsWith('bpmn-task') || t.endsWith('-task') || t.startsWith('uml-action') || t === 'uml-state' || t === 'uml-use-case') return 'rounded';
  return 'rect';
}

function nodeOutline(n) {
  const w = n.width  ?? DEFAULT_NODE_W;
  const h = nodeHeight(n);
  return { x: n.x ?? 0, y: n.y ?? 0, hw: w / 2, hh: h / 2, kind: outlineKind(String(n.shapeType || 'rectangle').toLowerCase()) };
}

/** Vertices of the straight-sided outlines, exactly as drawn; null for the rest. */
function outlinePolygon({ x, y, hw, hh, kind }) {
  switch (kind) {
    case 'diamond':
      return [{ x, y: y - hh }, { x: x + hw, y }, { x, y: y + hh }, { x: x - hw, y }];
    case 'hexagon': {
      const indent = hh * 0.5;
      return [
        { x: x - hw + indent, y: y - hh }, { x: x + hw - indent, y: y - hh }, { x: x + hw, y },
        { x: x + hw - indent, y: y + hh }, { x: x - hw + indent, y: y + hh }, { x: x - hw, y },
      ];
    }
    case 'parallelogram': {
      const skew = Math.min(16, hw * 0.3);
      return [{ x: x - hw + skew, y: y - hh }, { x: x + hw, y: y - hh }, { x: x + hw - skew, y: y + hh }, { x: x - hw, y: y + hh }];
    }
    case 'parallelogram-alt': {
      const skew = Math.min(16, hw * 0.3);
      return [{ x: x - hw, y: y - hh }, { x: x + hw - skew, y: y - hh }, { x: x + hw, y: y + hh }, { x: x - hw + skew, y: y + hh }];
    }
    case 'trapezoid': {
      const inset = Math.min(16, hw * 0.25);
      return [{ x: x - hw + inset, y: y - hh }, { x: x + hw - inset, y: y - hh }, { x: x + hw, y: y + hh }, { x: x - hw, y: y + hh }];
    }
    case 'inv-trapezoid': {
      const inset = Math.min(16, hw * 0.25);
      return [{ x: x - hw, y: y - hh }, { x: x + hw, y: y - hh }, { x: x + hw - inset, y: y + hh }, { x: x - hw + inset, y: y + hh }];
    }
    default:
      return null;
  }
}

/**
 * Point where the ray from the outline's center toward `toward` crosses the
 * drawn outline. Connections end here instead of at the center, so the
 * node (drawn on top) no longer hides the arrowhead.
 */
function clipToOutline(o, toward) {
  const dx = toward.x - o.x;
  const dy = toward.y - o.y;
  if ((dx === 0 && dy === 0) || o.hw <= 0 || o.hh <= 0) return { x: o.x, y: o.y };

  let t;
  const poly = outlinePolygon(o);
  if (poly) {
    // Smallest positive ray parameter over the edges (outlines are convex).
    t = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const ex = b.x - a.x, ey = b.y - a.y;
      const den = dx * ey - dy * ex;
      if (den === 0) continue;
      const ti = ((a.x - o.x) * ey - (a.y - o.y) * ex) / den;
      const si = ((a.x - o.x) * dy - (a.y - o.y) * dx) / den;
      if (ti > 0 && si >= 0 && si <= 1 && ti < t) t = ti;
    }
    if (!isFinite(t)) return { x: o.x, y: o.y };
  } else if (o.kind === 'ellipse' || o.kind === 'double-ellipse') {
    t = 1 / Math.hypot(dx / o.hw, dy / o.hh);
  } else {
    // Rectangular silhouettes (rounded corners and cylinder caps are close enough).
    t = 1 / Math.max(Math.abs(dx) / o.hw, Math.abs(dy) / o.hh);
  }
  return { x: o.x + dx * t, y: o.y + dy * t };
}

/** Outline of a node or container for connection routing. */
function entityOutline(id, nodes, containerRects) {
  const node = nodes.find(n => n.id === id && !n.isContainer);
  if (node) return nodeOutline(node);
  const rect = containerRects.get(id);
  if (rect) return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, hw: rect.w / 2, hh: rect.h / 2, kind: 'rect' };
  return null;
}

// ---------------------------------------------------------------------------
// Core SVG generator — takes parser.js graphData, returns SVG string
// ---------------------------------------------------------------------------

function generateDiagramSvg(graphData) {
  const nodes = (graphData.nodes ?? [])
    .filter(n => !n.isContainer)
    .map(n => ({ ...n }));
  const containers  = graphData.containers  ?? [];
  const connections = graphData.connections ?? [];
  const annotations = graphData.annotations ?? [];

  autoLayout(nodes);

  // Build container bounding rects from child node positions
  const containerRects = new Map();
  for (const c of containers) {
    const bounds = containerChildBounds(c.id, nodes);
    if (bounds) containerRects.set(c.id, bounds);
  }

  // Global bounding box
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

  for (const [, r] of containerRects) {
    minX = Math.min(minX, r.x);        minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);  maxY = Math.max(maxY, r.y + r.h);
  }
  for (const n of nodes) {
    const w = n.width ?? DEFAULT_NODE_W, h = nodeHeight(n);
    minX = Math.min(minX, n.x - w / 2);  minY = Math.min(minY, n.y - h / 2);
    maxX = Math.max(maxX, n.x + w / 2);  maxY = Math.max(maxY, n.y + h / 2);
  }
  for (const a of annotations) {
    minX = Math.min(minX, a.x ?? 0);
    minY = Math.min(minY, a.y ?? 0);
    maxX = Math.max(maxX, (a.x ?? 0) + (a.width  ?? 150));
    maxY = Math.max(maxY, (a.y ?? 0) + (a.height ?? 80));
  }

  // Place orphan containers (no children) to the right of everything else
  let orphanOffsetX = isFinite(maxX) ? maxX + 60 : 60;
  for (const c of containers) {
    if (!containerRects.has(c.id)) {
      const r = { x: orphanOffsetX, y: isFinite(minY) ? minY : 0, w: 180, h: 100 };
      containerRects.set(c.id, r);
      minX = Math.min(minX, r.x);
      minY = Math.min(minY, r.y);
      maxX = Math.max(maxX, r.x + r.w);
      maxY = Math.max(maxY, r.y + r.h);
      orphanOffsetX += 200;
    }
  }

  if (!isFinite(minX)) {
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<svg width="400" height="200" xmlns="http://www.w3.org/2000/svg">',
      `<rect width="400" height="200" fill="${BG_FILL}"/>`,
      `<text x="200" y="108" text-anchor="middle" font-family="'Segoe UI',Arial,sans-serif" font-size="15" fill="#9E9E9E">Empty diagram</text>`,
      '</svg>',
    ].join('\n');
  }

  const vx = minX - DIAGRAM_PADDING, vy = minY - DIAGRAM_PADDING;
  const vw = (maxX - minX) + DIAGRAM_PADDING * 2;
  const vh = (maxY - minY) + DIAGRAM_PADDING * 2;
  const MAX_DIM = 1800;
  const scale = Math.min(1, MAX_DIM / Math.max(vw, vh, 1));
  const svgW = Math.round(vw * scale), svgH = Math.round(vh * scale);

  const parts = [];

  // Background
  parts.push(`<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="${BG_FILL}"/>`);

  // Arrow marker definition
  parts.push(
    '<defs>',
    `  <marker id="arr" markerWidth="9" markerHeight="9" refX="9" refY="3.5" orient="auto">`,
    `    <path d="M0,0 L0,7 L9,3.5 z" fill="${CONN_COLOR}"/>`,
    '  </marker>',
    '</defs>',
  );

  // --- Containers ---
  containers.forEach((c, i) => {
    const r = containerRects.get(c.id);
    const fill   = c.color ? c.color + '99' : CONTAINER_FILLS[i % CONTAINER_FILLS.length];
    const stroke = c.outlineColor ?? c.color ?? CONTAINER_STROKE;
    const label  = esc(clip(String(c.label ?? c.id ?? ''), r.w - 20));
    parts.push(
      `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
      `<text x="${r.x + 12}" y="${r.y + CONTAINER_LABEL_H - 6}" font-family="'Segoe UI',Arial,sans-serif" font-size="13" font-weight="600" fill="${c.textColor ?? TEXT_DARK}">${label}</text>`,
    );
  });

  // --- Connections ---
  for (const conn of connections) {
    const srcId = conn.source?.id ?? conn.source;
    const dstId = conn.target?.id ?? conn.target;
    const srcOutline = entityOutline(srcId, nodes, containerRects);
    const dstOutline = entityOutline(dstId, nodes, containerRects);
    if (!srcOutline || !dstOutline) continue;
    const srcC = { x: srcOutline.x, y: srcOutline.y };
    const dstC = { x: dstOutline.x, y: dstOutline.y };

    const lbl         = conn.label ? esc(clip(String(conn.label), 80)) : '';
    const mx          = (srcC.x + dstC.x) / 2, my = (srcC.y + dstC.y) / 2;
    const strokeColor = conn.color ?? CONN_COLOR;
    const isDashed    = conn.type?.includes('dashed') || conn.type?.includes('dotted');
    const dashAttr    = isDashed ? ' stroke-dasharray="6,3"' : '';
    const isLineOnly  = conn.type?.includes('line') && !conn.type?.includes('arrow');
    const markerAttr  = isLineOnly ? '' : ' marker-end="url(#arr)"';
    // Wave (~~>) and bezier-routed edges render as a smooth curve rather than a
    // straight segment so the style reads distinctly in the static renderer.
    const isCurved    = conn.type?.includes('wave') || conn.routingMode === 'bezier';

    if (isCurved) {
      const dx = dstC.x - srcC.x, dy = dstC.y - srcC.y;
      const len = Math.hypot(dx, dy) || 1;
      const off = Math.min(60, len * 0.2); // perpendicular arc height
      const cxp = mx + (-dy / len) * off;
      const cyp = my + (dx / len) * off;
      // The curve leaves/arrives along its control point, so clip toward it.
      const src = clipToOutline(srcOutline, { x: cxp, y: cyp });
      const dst = clipToOutline(dstOutline, { x: cxp, y: cyp });
      parts.push(
        `<path d="M${src.x},${src.y} Q${cxp},${cyp} ${dst.x},${dst.y}" fill="none" stroke="${strokeColor}" stroke-width="1.5"${dashAttr}${markerAttr}/>`,
      );
    } else {
      const src = clipToOutline(srcOutline, dstC);
      const dst = clipToOutline(dstOutline, srcC);
      parts.push(
        `<line x1="${src.x}" y1="${src.y}" x2="${dst.x}" y2="${dst.y}" stroke="${strokeColor}" stroke-width="1.5"${dashAttr}${markerAttr}/>`,
      );
    }
    if (lbl) {
      parts.push(
        `<text x="${mx}" y="${my - 5}" text-anchor="middle" font-family="'Segoe UI',Arial,sans-serif" font-size="11" fill="${TEXT_MID}">${lbl}</text>`,
      );
    }
  }

  // --- Nodes ---
  for (const n of nodes) {
    const w      = n.width  ?? DEFAULT_NODE_W;
    const h      = nodeHeight(n);
    const fill   = n.color        ?? NODE_FILL;
    const stroke = n.outlineColor ?? NODE_STROKE;
    const textColor = n.textColor ?? TEXT_DARK;
    const shapeType = String(n.shapeType || 'rectangle').toLowerCase();
    const cx = n.x, cy = n.y, hw = w / 2, hh = h / 2;

    const isBpmnEventOrGateway = isLabelBelow(n);
    const labelY = isBpmnEventOrGateway ? (cy + hh + 14) : (cy + 4);
    const lines  = labelLines(n).map(l => esc(clip(l, isBpmnEventOrGateway ? 120 : (w - 12))));
    // Below-labels grow downward from under the marker; inside labels stay
    // centred on the single-line baseline.
    const nodeLabel = (baseY, fontSize) => {
      const lineH = fontSize + 3;
      const y0 = isBpmnEventOrGateway ? baseY : baseY - ((lines.length - 1) * lineH) / 2;
      return multilineText(cx, y0, lines, lineH, `text-anchor="middle" font-family="'Segoe UI',Arial,sans-serif" font-size="${fontSize}" fill="${textColor}"`);
    };

    const kind = outlineKind(shapeType);

    // Diamond / Rhombus
    if (kind === 'diamond') {
      parts.push(
        `<polygon points="${cx},${cy - hh} ${cx + hw},${cy} ${cx},${cy + hh} ${cx - hw},${cy}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
        nodeLabel(labelY, 11),
      );
    }
    // Double Circle
    else if (kind === 'double-ellipse') {
      parts.push(
        `<ellipse cx="${cx}" cy="${cy}" rx="${hw}" ry="${hh}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
        `<ellipse cx="${cx}" cy="${cy}" rx="${Math.max(2, hw - 4)}" ry="${Math.max(2, hh - 4)}" fill="none" stroke="${stroke}" stroke-width="1.5"/>`,
        nodeLabel(labelY, 11),
      );
    }
    // Circle / Ellipse
    else if (kind === 'ellipse') {
      parts.push(
        `<ellipse cx="${cx}" cy="${cy}" rx="${hw}" ry="${hh}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
        nodeLabel(labelY, 11),
      );
    }
    // Cylinder
    else if (kind === 'cylinder') {
      const capH = Math.min(12, hh * 0.5);
      parts.push(
        `<path d="M${cx - hw},${cy - hh + capH} L${cx - hw},${cy + hh - capH} A${hw},${capH} 0 0,0 ${cx + hw},${cy + hh - capH} L${cx + hw},${cy - hh + capH} Z" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
        `<ellipse cx="${cx}" cy="${cy - hh + capH}" rx="${hw}" ry="${capH}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
        nodeLabel(cy + 4, 11),
      );
    }
    // Stadium
    else if (kind === 'stadium') {
      parts.push(
        `<rect x="${cx - hw}" y="${cy - hh}" width="${w}" height="${h}" rx="${hh}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
        nodeLabel(cy + 4, 12),
      );
    }
    // Subroutine
    else if (kind === 'subroutine') {
      parts.push(
        `<rect x="${cx - hw}" y="${cy - hh}" width="${w}" height="${h}" rx="2" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
        `<line x1="${cx - hw + 8}" y1="${cy - hh}" x2="${cx - hw + 8}" y2="${cy + hh}" stroke="${stroke}" stroke-width="1.5"/>`,
        `<line x1="${cx + hw - 8}" y1="${cy - hh}" x2="${cx + hw - 8}" y2="${cy + hh}" stroke="${stroke}" stroke-width="1.5"/>`,
        nodeLabel(cy + 4, 12),
      );
    }
    // Hexagon
    else if (kind === 'hexagon') {
      const indent = hh * 0.5;
      parts.push(
        `<polygon points="${cx - hw + indent},${cy - hh} ${cx + hw - indent},${cy - hh} ${cx + hw},${cy} ${cx + hw - indent},${cy + hh} ${cx - hw + indent},${cy + hh} ${cx - hw},${cy}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
        nodeLabel(cy + 4, 11),
      );
    }
    // Parallelogram
    else if (kind === 'parallelogram') {
      const skew = Math.min(16, hw * 0.3);
      parts.push(
        `<polygon points="${cx - hw + skew},${cy - hh} ${cx + hw},${cy - hh} ${cx + hw - skew},${cy + hh} ${cx - hw},${cy + hh}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
        nodeLabel(cy + 4, 11),
      );
    }
    // Parallelogram Alt
    else if (kind === 'parallelogram-alt') {
      const skew = Math.min(16, hw * 0.3);
      parts.push(
        `<polygon points="${cx - hw},${cy - hh} ${cx + hw - skew},${cy - hh} ${cx + hw},${cy + hh} ${cx - hw + skew},${cy + hh}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
        nodeLabel(cy + 4, 11),
      );
    }
    // Trapezoid
    else if (kind === 'trapezoid') {
      const inset = Math.min(16, hw * 0.25);
      parts.push(
        `<polygon points="${cx - hw + inset},${cy - hh} ${cx + hw - inset},${cy - hh} ${cx + hw},${cy + hh} ${cx - hw},${cy + hh}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
        nodeLabel(cy + 4, 11),
      );
    }
    // Inverted Trapezoid
    else if (kind === 'inv-trapezoid') {
      const inset = Math.min(16, hw * 0.25);
      parts.push(
        `<polygon points="${cx - hw},${cy - hh} ${cx + hw},${cy - hh} ${cx + hw - inset},${cy + hh} ${cx - hw + inset},${cy + hh}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
        nodeLabel(cy + 4, 11),
      );
    }
    // Rounded-rect / BPMN Task / UML Action / State
    else if (kind === 'rounded') {
      parts.push(
        `<rect x="${cx - hw}" y="${cy - hh}" width="${w}" height="${h}" rx="12" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
        nodeLabel(cy + 4, 12),
      );
    }
    // Default Rectangle
    else {
      parts.push(
        `<rect x="${cx - hw}" y="${cy - hh}" width="${w}" height="${h}" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
        nodeLabel(cy + 4, 12),
      );
    }
  }

  // --- Annotations (rendered above nodes) ---
  for (const a of annotations) {
    const ax = a.x ?? 0, ay = a.y ?? 0;
    const aw = a.width  ?? 150, ah = a.height ?? 80;
    const isSticky   = a.style === 'stickyNote';
    const fill       = a.color       ?? (isSticky ? ANNO_STICKY_FILL   : 'none');
    const stroke     = a.outlineColor ?? (isSticky ? ANNO_STICKY_STROKE : ANNO_BODY_STROKE);
    const textColor  = a.textColor   ?? TEXT_DARK;
    const fontSize   = a.fontSize    ?? 11;
    const fontWeight = a.bold   ? 'bold'   : 'normal';
    const fontStyle  = a.italic ? 'italic' : 'normal';

    parts.push(`<rect x="${ax}" y="${ay}" width="${aw}" height="${ah}" rx="3" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`);

    const lines = String(a.content ?? '').split('\n').slice(0, 8);
    lines.forEach((line, idx) => {
      const clipped = esc(clip(line, aw - 12));
      parts.push(
        `<text x="${ax + 6}" y="${ay + fontSize + 4 + idx * (fontSize + 3)}" ` +
        `font-family="'Segoe UI',Arial,sans-serif" font-size="${fontSize}" ` +
        `font-weight="${fontWeight}" font-style="${fontStyle}" fill="${textColor}">${clipped}</text>`,
      );
    });
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg width="${svgW}" height="${svgH}" viewBox="${vx} ${vy} ${vw} ${vh}" xmlns="http://www.w3.org/2000/svg">`,
    ...parts,
    '</svg>',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Render Trident markup to an SVG string.
 * @param {string} markupText - Trident DSL text
 * @param {object} parser     - TridentParserV2 instance from parser.js
 * @returns {Promise<string>} SVG string
 */
async function renderToSVG(markupText, parser) {
  const graphData = await parser.parse(markupText);
  return generateDiagramSvg(graphData);
}

/**
 * Render Trident markup to a PNG Blob (browser only).
 * @param {string} markupText
 * @param {object} parser     - TridentParserV2 instance from parser.js
 * @param {object} [opts]
 * @param {number} [opts.scale=2] - Pixel density multiplier (2 = retina)
 * @returns {Promise<Blob>}
 */
async function renderToPNG(markupText, parser, opts = {}) {
  const svgString = await renderToSVG(markupText, parser);
  const scale = opts.scale ?? 2;
  return new Promise((resolve, reject) => {
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url  = URL.createObjectURL(blob);
    const img  = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width  = img.naturalWidth  * scale;
      canvas.height = img.naturalHeight * scale;
      const ctx = canvas.getContext('2d');
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      canvas.toBlob(b => b ? resolve(b) : reject(new Error('toBlob failed')), 'image/png');
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('SVG load failed')); };
    img.src = url;
  });
}

/**
 * Mount a read-only interactive canvas viewer inside containerEl (browser only).
 * Supports zoom (scroll wheel) and pan (drag). No selection, editing, or mutation.
 * @param {HTMLElement} containerEl - Must have explicit width/height (e.g. style="width:800px;height:600px")
 * @param {string} markupText
 * @param {object} parser - TridentParserV2 instance from parser.js
 * @returns {Promise<{canvas: HTMLCanvasElement, redraw: function}>}
 */
async function mountViewer(containerEl, markupText, parser) {
  const svgString = await renderToSVG(markupText, parser);
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url  = URL.createObjectURL(blob);
  const img  = new Image();

  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'display:block;width:100%;height:100%;cursor:grab';
  containerEl.appendChild(canvas);

  let tx = 0, ty = 0, zoom = 1;
  let dragging = false, lastX = 0, lastY = 0;

  function draw() {
    const w = canvas.width  = containerEl.clientWidth;
    const h = canvas.height = containerEl.clientHeight;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(zoom, zoom);
    if (img.complete && img.naturalWidth) ctx.drawImage(img, 0, 0);
    ctx.restore();
  }

  img.onload = () => {
    const cw = containerEl.clientWidth, ch = containerEl.clientHeight;
    zoom = Math.min(cw / img.naturalWidth, ch / img.naturalHeight, 1);
    tx = (cw - img.naturalWidth  * zoom) / 2;
    ty = (ch - img.naturalHeight * zoom) / 2;
    draw();
    URL.revokeObjectURL(url);
  };
  img.src = url;

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    tx = mx - (mx - tx) * factor;
    ty = my - (my - ty) * factor;
    zoom *= factor;
    draw();
  }, { passive: false });

  canvas.addEventListener('mousedown', e => {
    dragging = true; lastX = e.clientX; lastY = e.clientY;
    canvas.style.cursor = 'grabbing';
  });
  canvas.addEventListener('mousemove', e => {
    if (!dragging) return;
    tx += e.clientX - lastX; ty += e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    draw();
  });
  const stopDrag = () => { dragging = false; canvas.style.cursor = 'grab'; };
  canvas.addEventListener('mouseup', stopDrag);
  canvas.addEventListener('mouseleave', stopDrag);

  return { canvas, redraw: draw };
}

// ---------------------------------------------------------------------------
// Exports — ESM, CommonJS, and browser global
// ---------------------------------------------------------------------------

export { renderToSVG, renderToPNG, mountViewer, generateDiagramSvg };

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { renderToSVG, renderToPNG, mountViewer, generateDiagramSvg };
}

if (typeof window !== 'undefined') {
  window.TridentRenderer = { renderToSVG, renderToPNG, mountViewer, generateDiagramSvg };
}
