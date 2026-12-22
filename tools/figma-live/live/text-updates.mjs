// Opt in only for consecutive snapshots from the same running bridge. A
// reconnect, failed apply, structural change or stale mapping needs hydration.
export function textUpdates(snapshot, previous, root, existing) {
  const prior = previous?.snapshot;
  const result = previous?.result;
  if (snapshot.incrementalText !== true || prior?.incrementalText !== true || !snapshot.sessionId ||
      snapshot.sessionId !== prior.sessionId || snapshot.projectId !== prior.projectId ||
      snapshot.rootId !== prior.rootId || result?.type !== 'applied' ||
      result.sessionId !== prior.sessionId || !(snapshot.revision > prior.revision) ||
      result.revision !== prior.revision || !root || result.rootNodeId !== root.id ||
      result.diagnostics.length || existing.size !== result.readback.length) return null;

  const edits = new Set();
  function visit(next, before, parent, auto) {
    if (next.length !== before.length) return false;
    const children = parent.children;
    for (let i = 0; i < next.length; i++) {
      const d = next[i], old = before[i], id = d.renderId;
      const node = existing.get(id);
      if (!node || node.removed || node.id !== result.mappings[id] || children[i]?.id !== node.id ||
          node.type !== (d.type === 'VECTOR' ? 'FRAME' : d.type) ||
          id !== old.renderId || d.type !== old.type || d.sourceId !== old.sourceId) return false;
      if (d.type === 'TEXT') {
        if (node.characters !== old.characters) return false;
        if (properties(d, auto) !== properties(old, auto)) edits.add(id);
      } else {
        if (properties(d, auto) !== properties(old, auto)) return false;
        if (d.type === 'FRAME' && !visit(d.children, old.children, node, !!d.liveLayout?.mode))
          return false;
      }
    }
    return true;
  }
  const inputs = s => s.file.document.children[0].children;
  return visit(inputs(snapshot), inputs(prior), root, false) && edits.size ? edits : null;
}

function properties(node, auto) {
  // Ignore only derived export coordinates. Fixed bounds and absolute
  // offsets are authored inputs. Native auto layout handles text reflow.
  const { children, absoluteBoundingBox, absoluteRenderBounds, relativeTransform, size, ...props } = node;
  const layout = node.liveLayout;
  if (auto && layout?.positioning !== 'ABSOLUTE') {
    delete props.x;
    delete props.y;
  }
  if (layout && layout.width !== 'FIXED') delete props.width;
  if (layout && layout.height !== 'FIXED') delete props.height;
  return JSON.stringify(props);
}
