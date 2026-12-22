import { textUpdates } from './text-updates.mjs';

export const META = 'react-designapp:live';
export const ROOT = 'react-designapp:root';
const SVG_CHILD = 'react-designapp:svg-child';
const identity = (node) => {
  const value = node.getPluginData(META);
  return value ? JSON.parse(value) : null;
};
const hash = (value) => {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16);
};

export async function reconcile(figma, snapshot, previous) {
  const { projectId, rootId, file } = snapshot;
  if (
    snapshot.schemaVersion !== 1 ||
    !projectId ||
    !rootId ||
    file?.document?.children?.length !== 1
  )
    throw Error('Invalid live snapshot');
  const scope = JSON.stringify([projectId, rootId]);
  const desired = new Map();
  function validate(d, parentAuto = false) {
    if (!d.renderId || desired.has(d.renderId))
      throw Error(`Missing/duplicate renderId: ${d.renderId || d.name}`);
    if (!['FRAME', 'RECTANGLE', 'TEXT', 'VECTOR'].includes(d.type))
      throw Error(`Unsupported node type ${d.type}`);
    if (d.type === 'FRAME' && d.layoutMode !== 'NONE')
      throw Error('Use liveLayout to opt into native layout');
    if (d.rectangleCornerRadii !== undefined &&
        (!['FRAME', 'RECTANGLE'].includes(d.type) || !Array.isArray(d.rectangleCornerRadii) ||
         d.rectangleCornerRadii.length !== 4 ||
         !d.rectangleCornerRadii.every(r => Number.isFinite(r) && r >= 0)))
      throw Error(`Invalid corner radii: ${d.renderId}`);
    if (d.liveLayout) {
      const l = d.liveLayout;
      if ((l.width === 'FILL' || l.height === 'FILL') && !parentAuto)
        throw Error(`FILL requires an auto-layout parent: ${d.renderId}`);
      if ((l.width === 'HUG' || l.height === 'HUG') && d.type !== 'TEXT' && !l.mode)
        throw Error(`HUG requires text or an auto-layout frame: ${d.renderId}`);
      if (!['FIXED', 'FILL', 'HUG'].includes(l.width) || !['FIXED', 'FILL', 'HUG'].includes(l.height))
        throw Error(`Invalid live layout sizing: ${d.renderId}`);
      if (l.mode !== undefined) {
        if (d.type !== 'FRAME' || !['HORIZONTAL', 'VERTICAL'].includes(l.mode))
          throw Error(`Invalid live layout mode: ${d.renderId}`);
        if (!Number.isFinite(l.gap) || !['MIN', 'CENTER', 'MAX', 'SPACE_BETWEEN'].includes(l.primaryAlign) ||
            !['MIN', 'CENTER', 'MAX', 'BASELINE'].includes(l.counterAlign) ||
            !['top', 'right', 'bottom', 'left'].every(k => Number.isFinite(l.padding?.[k]) && l.padding[k] >= 0))
          throw Error(`Invalid live layout spacing/alignment: ${d.renderId}`);
      }
      if (l.textAutoResize !== undefined && (d.type !== 'TEXT' || !['HEIGHT', 'WIDTH_AND_HEIGHT', 'NONE'].includes(l.textAutoResize)))
        throw Error(`Invalid live text sizing: ${d.renderId}`);
      if (l.positioning !== undefined && !['ABSOLUTE', 'AUTO'].includes(l.positioning))
        throw Error(`Invalid live layout positioning: ${d.renderId}`);
    }
    if (!Number.isFinite(d.width) || !Number.isFinite(d.height) || d.width < 0 || d.height < 0)
      throw Error(`Invalid size: ${d.renderId}`);
    if (d.type === 'VECTOR' && !d.svg) throw Error(`Missing SVG: ${d.renderId}`);
    desired.set(d.renderId, d);
    (d.children || []).forEach(child => validate(child, !!d.liveLayout?.mode));
  }
  file.document.children[0].children.forEach(child => validate(child));
  await figma.loadAllPagesAsync();
  const roots = figma.root.findAll((n) => n.getPluginData(ROOT) === scope);
  if (roots.length > 1) throw Error('Duplicate live roots');
  let root = roots[0];
  if (root && root.type !== 'FRAME') throw Error('Incompatible live root');
  const existing = new Map();
  if (root)
    for (const n of root.findAll((n) => !!n.getPluginData(META))) {
      const meta = identity(n);
      if (meta.scope !== scope) continue;
      if (existing.has(meta.renderId)) throw Error(`Duplicate native identity: ${meta.renderId}`);
      existing.set(meta.renderId, n);
    }
  const diagnostics = [];
  const fonts = await figma.listAvailableFontsAsync();
  const resolved = new Map();
  function font(style) {
    const key = JSON.stringify([style.fontFamily, style.fontWeight, style.italic]);
    if (resolved.has(key)) return resolved.get(key);
    const weight = style.fontWeight || 400;
    const names =
      weight >= 700
        ? ['Bold']
        : weight >= 600
        ? ['Semi Bold', 'SemiBold']
        : weight >= 500
        ? ['Medium']
        : weight <= 300
        ? ['Light']
        : ['Regular', 'Normal', 'Book'];
    const preferred = style.italic
      ? names.map((n) => (n === 'Regular' ? 'Italic' : n + ' Italic'))
      : names;
    let found = fonts.find(
      (f) => f.fontName.family === style.fontFamily && preferred.includes(f.fontName.style),
    );
    if (!found) {
      found = fonts.find((f) => f.fontName.family === 'Inter' && f.fontName.style === 'Regular');
      diagnostics.push(`Font fallback: ${style.fontFamily} ${weight} → Inter Regular`);
    }
    if (!found) throw Error('Requested font unavailable and Inter Regular fallback missing');
    resolved.set(key, found.fontName);
    return found.fontName;
  }
  // Resolve the whole revision so a new fallback always gets applied and reported.
  const facesById = new Map();
  for (const d of desired.values()) {
    if (d.type !== 'TEXT') continue;
    const faces = [font(d.style)];
    for (const override of Object.values(d.styleOverrideTable || {})) faces.push(font({ ...d.style, ...override }));
    facesById.set(d.renderId, faces);
  }
  const edits = diagnostics.length ? null : textUpdates(snapshot, previous, root, existing);
  // Figma needs both the old and new faces on edited layers. Each load
  // crosses the plugin boundary even if the editor already has the font.
  const required = new Map();
  for (const [id, faces] of facesById) {
    if (edits && !edits.has(id)) continue;
    const node = existing.get(id);
    const length = node && !node.removed && node.type === 'TEXT' ? node.characters.length : 0;
    if (length) faces.push(...node.getRangeAllFontNames(0, length));
    for (const face of faces) required.set(JSON.stringify([face.family, face.style]), face);
  }
  await Promise.all(Array.from(required.values(), face => figma.loadFontAsync(face)));
  if (!root) {
    root = figma.createFrame();
    root.name = `Live: ${rootId}`;
    root.fills = [];
    root.clipsContent = false;
    root.resize(1, 1);
    root.setPluginData(ROOT, scope);
  }
  const mappings = {},
    created = [],
    replaced = [],
    deleted = [];
  const paint = (paints) =>
    (paints || []).map((p) => {
      if (p.type === 'SOLID')
        return {
          type: 'SOLID',
          color: { r: p.color.r, g: p.color.g, b: p.color.b },
          opacity: p.color.a ?? 1,
          blendMode: p.blendMode || 'NORMAL',
        };
      if (p.type === 'IMAGE' && p.imageData) {
        const bytes = figma.base64Decode(p.imageData.replace(/^data:[^;]+;base64,/, ''));
        return {
          type: 'IMAGE',
          imageHash: figma.createImage(bytes).hash,
          scaleMode: p.scaleMode || 'FILL',
        };
      }
      throw Error(`Unsupported paint: ${p.type}`);
    });
  function moveForeign(child) {
    const absolute = child.absoluteTransform;
    root.appendChild(child);
    if (absolute) {
      const t = root.absoluteTransform,
        det = t[0][0] * t[1][1] - t[0][1] * t[1][0];
      if (det) {
        const inv = [
          [t[1][1] / det, -t[0][1] / det, 0],
          [-t[1][0] / det, t[0][0] / det, 0],
        ];
        inv[0][2] = -(inv[0][0] * t[0][2] + inv[0][1] * t[1][2]);
        inv[1][2] = -(inv[1][0] * t[0][2] + inv[1][1] * t[1][2]);
        child.relativeTransform = inv.map((row) => [
          row[0] * absolute[0][0] + row[1] * absolute[1][0],
          row[0] * absolute[0][1] + row[1] * absolute[1][1],
          row[0] * absolute[0][2] + row[1] * absolute[1][2] + row[2],
        ]);
      }
    }
  }
  function preserveForeign(node) {
    if (!node.children) return;
    for (const child of [...node.children]) {
      const meta = identity(child);
      if ((!meta || meta.scope !== scope) && child.getPluginData(SVG_CHILD) !== scope)
        moveForeign(child);
      else preserveForeign(child);
    }
  }

  async function apply(d, parent, index) {
    let node = existing.get(d.renderId);
    if (node?.removed) node = null;
    const svgHash = d.type === 'VECTOR' ? hash(d.svg) : null;
    const expected = d.type === 'VECTOR' ? 'FRAME' : d.type;
    if (
      node &&
      (node.type !== expected ||
        identity(node).type !== d.type ||
        (svgHash && identity(node).svgHash !== svgHash))
    ) {
      preserveForeign(node);
      node.remove();
      replaced.push(d.renderId);
      node = null;
    }
    if (!node) {
      node =
        d.type === 'VECTOR'
          ? figma.createNodeFromSvg(d.svg)
          : d.type === 'TEXT'
          ? figma.createText()
          : d.type === 'RECTANGLE'
          ? figma.createRectangle()
          : figma.createFrame();
      created.push(d.renderId);
      if (d.type === 'VECTOR')
        for (const child of node.findAll(() => true)) child.setPluginData(SVG_CHILD, scope);
    }
    // Tag immediately so partial failures can be recovered on reconnect.
    node.setPluginData(
      META,
      JSON.stringify({
        scope,
        renderId: d.renderId,
        sourceId: d.sourceId || null,
        type: d.type,
        svgHash,
      }),
    );
    if (!edits) parent.insertChild(index, node);
    node.name = d.name;
    if (d.type === 'TEXT') {
      node.fontName = font(d.style);
      node.characters = d.characters;
      node.fontSize = d.style.fontSize;
      node.textAlignHorizontal = d.style.textAlignHorizontal;
      node.textAlignVertical = d.style.textAlignVertical;
      node.letterSpacing = { unit: 'PIXELS', value: d.style.letterSpacing || 0 };
      node.lineHeight = { unit: 'PIXELS', value: d.style.lineHeightPx };
      node.textAutoResize = 'NONE';
      const keys = d.characterStyleOverrides || [];
      for (let start = 0; start < keys.length; ) {
        let end = start + 1;
        while (end < keys.length && keys[end] === keys[start]) end++;
        const o = d.styleOverrideTable[keys[start]];
        if (o) {
          const style = { ...d.style, ...o };
          node.setRangeFontName(start, end, font(style));
          node.setRangeFontSize(start, end, style.fontSize);
          node.setRangeLetterSpacing(start, end, {
            unit: 'PIXELS',
            value: style.letterSpacing || 0,
          });
          node.setRangeLineHeight(start, end, { unit: 'PIXELS', value: style.lineHeightPx });
        }
        start = end;
      }
    }
    if (d.type !== 'VECTOR') {
      node.fills = paint(d.fills);
      node.strokes = paint(d.strokes);
      node.strokeWeight = d.strokeWeight || 0;
      node.strokeAlign = d.strokeAlign || 'INSIDE';
      node.effects = d.effects || [];
      if (d.type === 'TEXT') {
        const keys = d.characterStyleOverrides || [];
        for (let start = 0; start < keys.length; ) {
          let end = start + 1;
          while (end < keys.length && keys[end] === keys[start]) end++;
          const o = d.styleOverrideTable[keys[start]];
          if (o?.fills) node.setRangeFills(start, end, paint(o.fills));
          start = end;
        }
      }
      if (d.type !== 'TEXT') {
        node.cornerRadius = d.cornerRadius || 0;
        if (d.rectangleCornerRadii) {
          [node.topLeftRadius, node.topRightRadius, node.bottomRightRadius, node.bottomLeftRadius] =
            d.rectangleCornerRadii;
        }
      }
    }
    // Clear native sizing before applying fresh dimensions. resize() resets HUG,
    // so restore content sizing only after all children/styles are installed.
    if (d.type === 'FRAME') node.layoutMode = 'NONE';
    node.resize(Math.max(d.width, 0.01), Math.max(d.height, 0.01));
    node.x = d.x;
    node.y = d.y;
    if (d.type === 'FRAME') {
      const l = d.liveLayout;
      node.layoutMode = l?.mode || 'NONE';
      if (l?.mode) {
        node.layoutWrap = 'NO_WRAP';
        node.itemSpacing = l.gap;
        node.itemReverseZIndex = false;
        node.paddingTop = l.padding.top;
        node.paddingRight = l.padding.right;
        node.paddingBottom = l.padding.bottom;
        node.paddingLeft = l.padding.left;
        node.primaryAxisAlignItems = l.primaryAlign;
        node.counterAxisAlignItems = l.counterAlign;
      }
      node.clipsContent = !!d.clipsContent;
      for (let i = 0; i < d.children.length; i++) await apply(d.children[i], node, i);
    }
    const l = d.liveLayout;
    const autoParent = parent.type === 'FRAME' && parent.layoutMode !== 'NONE';
    if (autoParent) {
      node.layoutPositioning = l?.positioning || 'AUTO';
      node.layoutGrow = 0;
      node.layoutAlign = 'INHERIT';
    }
    if (l) {
      if ((l.width === 'FILL' || l.height === 'FILL') && !autoParent)
        throw Error(`FILL requires an auto-layout parent: ${d.renderId}`);
      if (d.type === 'TEXT') node.textAutoResize = l.textAutoResize || 'NONE';
      if (autoParent || l.mode) {
        // Enabling auto layout and inserting children can recompute dimensions
        // while Figma still has the previous HUG mode. Restore authored fixed
        // axes after that recomputation, then reapply HUG/FILL on the other axis.
        if (l.width === 'FIXED' || l.height === 'FIXED') {
          node.resize(
            l.width === 'FIXED' ? Math.max(d.width, 0.01) : node.width,
            l.height === 'FIXED' ? Math.max(d.height, 0.01) : node.height,
          );
        }
        node.layoutSizingHorizontal = l.width;
        node.layoutSizingVertical = l.height;
      }
    }
    mappings[d.renderId] = node.id;
  }
  if (edits) {
    for (const [id, node] of existing) mappings[id] = node.id;
    for (const id of edits) await apply(desired.get(id), existing.get(id).parent);
  } else {
    for (let i = 0; i < file.document.children[0].children.length; i++)
      await apply(file.document.children[0].children[i], root, i);
  }
  for (const [id, node] of existing)
    if (!desired.has(id) && !node.removed) {
      preserveForeign(node);
      node.remove();
      deleted.push(id);
    }
  figma.commitUndo();
  return {
    type: 'applied',
    revision: snapshot.revision,
    ...(snapshot.incrementalText === true && { textUpdates: edits ? edits.size : null }),
    sessionId: snapshot.sessionId,
    rootNodeId: root.id,
    mappings,
    created,
    replaced,
    deleted,
    diagnostics,
    readback: root
      .findAll((n) => !!n.getPluginData(META))
      .map((n) => ({
        renderId: identity(n).renderId,
        id: n.id,
        type: n.type,
        name: n.name,
        width: n.width,
        height: n.height,
        x: n.x,
        y: n.y,
        characters: n.type === 'TEXT' ? n.characters : undefined,
        layoutMode: n.type === 'FRAME' ? n.layoutMode : undefined,
        itemSpacing: n.type === 'FRAME' ? n.itemSpacing : undefined,
        itemReverseZIndex: n.type === 'FRAME' ? n.itemReverseZIndex : undefined,
        rectangleCornerRadii: ['FRAME', 'RECTANGLE'].includes(n.type)
          ? [n.topLeftRadius, n.topRightRadius, n.bottomRightRadius, n.bottomLeftRadius]
          : undefined,
        padding: n.type === 'FRAME' ? [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft] : undefined,
        layoutSizingHorizontal: n.layoutSizingHorizontal,
        layoutSizingVertical: n.layoutSizingVertical,
        textAutoResize: n.type === 'TEXT' ? n.textAutoResize : undefined,
        textRuns:
          n.type === 'TEXT'
            ? n.getStyledTextSegments(['fontName', 'fontSize', 'fills'])
            : undefined,
        imageHash:
          n.type !== 'TEXT' && Array.isArray(n.fills)
            ? n.fills.find((p) => p.type === 'IMAGE')?.imageHash
            : undefined,
        parentId: n.parent.id,
      })),
  };
}
