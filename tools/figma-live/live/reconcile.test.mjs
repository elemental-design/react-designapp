import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reconcile, META } from './reconcile.mjs';
function environment() {
  let counter = 0;
  class Node {
    constructor(type) {
      this.id = String(++counter);
      this.type = type;
      this.data = {};
      this.children = [];
      this.removed = false;
    }
    setPluginData(k, v) {
      this.data[k] = v;
    }
    getPluginData(k) {
      return this.data[k] || '';
    }
    resize(w, h) {
      this.width = w;
      this.height = h;
    }
    appendChild(n) {
      this.insertChild(this.children.length, n);
    }
    insertChild(i, n) {
      if (n.removed) throw Error('Removed node');
      if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1);
      this.children.splice(Math.min(i, this.children.length), 0, n);
      n.parent = this;
    }
    findAll(predicate) {
      return this.children.flatMap((n) => [...(predicate(n) ? [n] : []), ...n.findAll(predicate)]);
    }
    remove() {
      for (const n of [...this.children]) n.remove();
      if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
      this.removed = true;
    }
  }
  const root = new Node('DOCUMENT'),
    page = new Node('PAGE');
  root.appendChild(page);
  const create = (type) => {
    const n = new Node(type);
    page.appendChild(n);
    return n;
  };
  return {
    root,
    currentPage: page,
    loadAllPagesAsync: async () => {},
    listAvailableFontsAsync: async () => [],
    createFrame: () => create('FRAME'),
    createRectangle: () => create('RECTANGLE'),
    createNodeFromSvg: () => create('FRAME'),
    commitUndo: () => {},
  };
}
const rect = (id) => ({
  renderId: id,
  type: 'RECTANGLE',
  name: id,
  width: 20,
  height: 30,
  x: 0,
  y: 0,
  fills: [],
  strokes: [],
  effects: [],
});
const frame = (id, children) => ({ ...rect(id), type: 'FRAME', layoutMode: 'NONE', children });
const snapshot = (children) => ({
  schemaVersion: 1,
  projectId: 'test',
  rootId: 'root',
  file: { document: { children: [{ children }] } },
  revision: 1,
  sessionId: 'test',
});
test('reorder/reparent retains IDs; removed properties reset; restart hydrates', async () => {
  const figma = environment();
  const a = await reconcile(figma, snapshot([frame('a', [rect('x')]), frame('b', [rect('y')])]));
  const desired = snapshot([frame('b', [rect('x'), rect('y')]), frame('a', [])]);
  const b = await reconcile(figma, desired);
  assert.deepEqual(b.mappings, a.mappings);
  assert.equal(b.created.length, 0);
  const x = figma.root.findAll((n) => n.id === a.mappings.x)[0];
  assert.equal(x.parent.id, a.mappings.b);
  assert.equal(x.cornerRadius, 0);
  const c = await reconcile(figma, desired);
  assert.deepEqual(c.mappings, a.mappings);
  assert.equal(c.created.length, 0);
});
test('replacement/deletion preserve foreign descendants and unrelated page content', async () => {
  const figma = environment();
  const a = await reconcile(figma, snapshot([frame('a', [rect('child')]), rect('gone')]));
  const managed = figma.root.findAll((n) => n.id === a.mappings.a)[0];
  const foreign = figma.createRectangle();
  managed.appendChild(foreign);
  const unrelated = figma.createRectangle();
  const b = await reconcile(figma, snapshot([rect('a')]));
  assert.notEqual(b.mappings.a, a.mappings.a);
  assert.deepEqual(b.replaced, ['a']);
  assert.ok(b.deleted.includes('gone'));
  assert.equal(foreign.removed, false);
  assert.equal(unrelated.removed, false);
});
test('duplicate desired/native identity fails before changing existing canvas', async () => {
  const figma = environment();
  await assert.rejects(reconcile(figma, snapshot([rect('a'), rect('a')])), /duplicate/);
  assert.equal(figma.currentPage.children.length, 0);
  const a = await reconcile(figma, snapshot([rect('a')]));
  const native = figma.root.findAll((n) => n.id === a.mappings.a)[0];
  const duplicate = figma.createRectangle();
  duplicate.setPluginData(META, native.getPluginData(META));
  native.parent.appendChild(duplicate);
  await assert.rejects(reconcile(figma, snapshot([rect('a')])), /Duplicate native/);
  assert.equal(native.removed, false);
});
test('SVG replacement retains semantic ID mapping while reporting new native ID', async () => {
  const figma = environment();
  const svg = { ...rect('icon'), type: 'VECTOR', svg: '<svg/>' };
  const a = await reconcile(figma, snapshot([svg]));
  const b = await reconcile(figma, snapshot([{ ...svg, svg: '<svg><rect/></svg>' }]));
  assert.notEqual(a.mappings.icon, b.mappings.icon);
  assert.deepEqual(b.replaced, ['icon']);
});

const layout = (mode = 'HORIZONTAL') => ({
  mode, width: 'FIXED', height: 'HUG', gap: 12,
  padding: { top: 20, right: 20, bottom: 20, left: 20 },
  primaryAlign: 'MIN', counterAlign: 'CENTER',
});
test('opt-in native stacks retain gap/padding/fill and reset to positioned layout', async () => {
  const figma = environment();
  const child = { ...rect('child'), liveLayout: { width: 'FILL', height: 'FIXED' } };
  const stack = { ...frame('stack', [child]), liveLayout: layout() };
  const first = await reconcile(figma, snapshot([stack]));
  const native = figma.root.findAll(n => n.id === first.mappings.stack)[0];
  assert.equal(native.layoutMode, 'HORIZONTAL');
  assert.equal(native.itemSpacing, 12);
  assert.equal(native.paddingTop, 20);
  assert.equal(native.layoutSizingVertical, 'HUG');
  const leaf = figma.root.findAll(n => n.id === first.mappings.child)[0];
  assert.equal(leaf.layoutSizingHorizontal, 'FILL');
  const updated = await reconcile(figma, snapshot([{ ...stack, liveLayout: {...layout('VERTICAL'), gap: 24} }]));
  assert.deepEqual(updated.mappings, first.mappings);
  assert.equal(native.layoutMode, 'VERTICAL');
  assert.equal(native.itemSpacing, 24);
  await reconcile(figma, snapshot([frame('stack', [rect('child')])]));
  assert.equal(native.layoutMode, 'NONE');
  assert.equal(leaf.layoutGrow, 0);
});
test('invalid native layout fails before canvas mutation', async () => {
  const figma = environment();
  await assert.rejects(reconcile(figma, snapshot([{...rect('fill'), liveLayout:{width:'FILL', height:'FIXED'}}])), /auto-layout parent/);
  await assert.rejects(reconcile(figma, snapshot([{...frame('stack',[]),liveLayout:{...layout(), gap:NaN}}])), /spacing/);
  await assert.rejects(reconcile(figma, snapshot([{...rect('hug'),liveLayout:{width:'HUG', height:'FIXED'}}])), /HUG requires/);
  assert.equal(figma.currentPage.children.length, 0);
});

test('native text sizing is opt-in and returns to fixed bounds on a later snapshot', async () => {
  const figma = environment();
  const create = figma.createFrame;
  figma.createText = () => {
    const n = create();
    n.type = 'TEXT'; n.characters = '';
    n.getRangeAllFontNames = () => [];
    n.getStyledTextSegments = () => [];
    return n;
  };
  figma.listAvailableFontsAsync = async () => [{fontName:{family:'Inter',style:'Regular'}}];
  figma.loadFontAsync = async () => {};
  const label = { ...rect('label'), type:'TEXT', characters:'ZEC', style:{fontFamily:'Inter',fontWeight:400,fontSize:10,lineHeightPx:14,textAlignHorizontal:'LEFT',textAlignVertical:'TOP'}, liveLayout:{width:'HUG',height:'HUG',textAutoResize:'WIDTH_AND_HEIGHT'} };
  const first = await reconcile(figma,snapshot([{...frame('stack',[label]),liveLayout:layout()}]));
  const native = figma.root.findAll(n => n.id === first.mappings.label)[0];
  assert.equal(native.textAutoResize,'WIDTH_AND_HEIGHT');
  const updated = await reconcile(figma,snapshot([frame('stack',[{...label,liveLayout:undefined}])]));
  assert.equal(updated.mappings.label,first.mappings.label);
  assert.equal(native.textAutoResize,'NONE');
  assert.equal(native.width,20);
});

test('overlapping ribbons keep top-only corners and restore uniform corners when removed', async () => {
  const figma = environment();
  const ribbon = { ...frame('ribbon', []), rectangleCornerRadii: [24, 24, 0, 0] };
  const stack = { ...frame('pools', [ribbon, frame('balance', [])]), liveLayout: { ...layout('VERTICAL'), gap: -16 } };
  const first = await reconcile(figma, snapshot([stack]));
  const pools = figma.root.findAll(n => n.id === first.mappings.pools)[0];
  const native = figma.root.findAll(n => n.id === first.mappings.ribbon)[0];
  assert.equal(pools.itemSpacing, -16);
  assert.equal(pools.itemReverseZIndex, false);
  assert.deepEqual([native.topLeftRadius, native.topRightRadius, native.bottomRightRadius, native.bottomLeftRadius], [24, 24, 0, 0]);
  const next = await reconcile(figma, snapshot([frame('pools', [{ ...frame('ribbon', []), cornerRadius: 14 }])]));
  assert.equal(next.mappings.ribbon, first.mappings.ribbon);
  assert.equal(native.cornerRadius, 14);
  const clean = environment();
  await assert.rejects(reconcile(clean, snapshot([{ ...ribbon, rectangleCornerRadii: [24, -1, 0, 0] }])), /corner radii/);
  assert.equal(clean.currentPage.children.length, 0);
});

test('fixed stack bounds survive native auto-layout recomputation and hot updates', async () => {
  const figma = environment();
  const create = figma.createFrame;
  figma.createFrame = () => {
    const n = create();
    const insert = n.insertChild.bind(n);
    n.insertChild = (i, child) => {
      insert(i, child);
      // Figma can inherit HUG sizing when layout mode is enabled again.
      if (n.layoutMode === 'VERTICAL') { n.width = 90; n.height = 48; }
    };
    return n;
  };
  const square = { ...frame('qr', [rect('content')]), width: 280, height: 280,
    liveLayout: { ...layout('VERTICAL'), height: 'FIXED' } };
  const first = await reconcile(figma, snapshot([square]));
  const node = figma.root.findAll(n => n.id === first.mappings.qr)[0];
  assert.equal(node.width, 280); assert.equal(node.height, 280);
  const next = await reconcile(figma, snapshot([{ ...square, width: 260, height: 260 }]));
  assert.equal(next.mappings.qr, first.mappings.qr);
  assert.equal(node.width, 260); assert.equal(node.height, 260);
});

function textEnvironment() {
  const figma = environment();
  const regular = { family: 'Inter', style: 'Regular' };
  const bold = { family: 'Inter', style: 'Bold' };
  const loads = [];
  figma.listAvailableFontsAsync = async () => [regular, bold].map(fontName => ({ fontName }));
  figma.loadFontAsync = async face => { loads.push(face); };
  figma.createText = () => {
    const node = figma.createFrame();
    node.type = 'TEXT';
    node.characters = '';
    node.getRangeAllFontNames = () => node.oldFaces || [{ ...node.fontName }];
    node.getStyledTextSegments = () => [];
    node.setRangeFontName = (start, end, font) => { node.run = { start, end, font }; };
    node.setRangeFontSize = node.setRangeLetterSpacing = node.setRangeLineHeight = () => {};
    return node;
  };
  const label = (id, characters) => ({
    ...rect(id), type: 'TEXT', characters,
    style: { fontFamily: 'Inter', fontWeight: 400, fontSize: 12, lineHeightPx: 16 },
  });
  return { figma, label, loads, regular, bold };
}

test('one load per physical font across existing layers, fallback aliases and mixed runs', async () => {
  const { figma, label, loads, regular, bold } = textEnvironment();
  const rows = Array.from({ length: 256 }, (_, i) => label('line-' + i, 'Before'));
  const first = await reconcile(figma, snapshot(rows));
  assert.deepEqual(loads, [regular]);
  const old = { family: 'Other', style: 'Regular' };
  for (const node of figma.root.findAll(n => n.type === 'TEXT')) {
    node.oldFaces = [{ ...regular }, { ...old }, { ...bold }];
  }
  loads.length = 0;
  const updated = rows.map((row, i) => ({
    ...row, characters: 'After',
    style: { ...row.style, fontFamily: i % 2 ? 'Missing' : 'Inter' },
    characterStyleOverrides: [1, 1, 0, 0, 0],
    styleOverrideTable: { 1: { fontFamily: 'Inter', fontWeight: 700 } },
  }));
  const next = await reconcile(figma, snapshot(updated));
  const key = face => face.family + '/' + face.style;
  assert.deepEqual(loads.map(key).sort(), [regular, bold, old].map(key).sort());
  assert.deepEqual(next.mappings, first.mappings);
  assert.deepEqual(next.diagnostics, ['Font fallback: Missing 400 → Inter Regular']);
  const node = figma.root.findAll(n => n.id === next.mappings['line-0'])[0];
  assert.equal(node.characters, 'After');
  assert.deepEqual(node.run, { start: 0, end: 2, font: bold });
});

test('a failed old font load leaves the prior revision intact and can be retried', async () => {
  const { figma, label, regular } = textEnvironment();
  const first = await reconcile(figma, snapshot([label('a', 'One'), label('b', 'Two')]));
  const [a, b] = figma.root.findAll(n => n.type === 'TEXT');
  b.oldFaces = [{ family: 'Old', style: 'Italic' }];
  const next = snapshot([label('a', 'Three'), label('b', 'Four')]);
  figma.loadFontAsync = async face => {
    if (face.family === 'Old') throw Error('Old font unavailable');
  };
  await assert.rejects(reconcile(figma, next), /Old font unavailable/);
  assert.deepEqual([a.characters, b.characters], ['One', 'Two']);
  const retry = [];
  figma.loadFontAsync = async face => { retry.push(face); };
  const result = await reconcile(figma, next);
  assert.deepEqual(retry, [regular, ...b.oldFaces]);
  assert.deepEqual(result.mappings, first.mappings);
  assert.deepEqual([a.characters, b.characters], ['Three', 'Four']);
});

test('opt-in text reload preserves native auto layout, siblings and identity', async () => {
  const { figma, label } = textEnvironment();
  const edition = (revision, copy, width, offset, sessionId = 'running') => ({
    ...snapshot([{
      ...frame('stack', [
        { ...label('body', copy), liveLayout: { width: 'FILL', height: 'HUG', textAutoResize: 'HEIGHT' } },
        { ...rect('footer'), y: offset },
      ]),
      width, height: offset + 30, liveLayout: layout('VERTICAL'),
    }]), incrementalText: true, sessionId, revision,
  });
  let previous;
  async function render(snapshot) {
    const result = await reconcile(figma, snapshot, previous);
    previous = { snapshot, result };
    return result;
  }
  const first = await render(edition(1, 'a', 240, 16));
  assert.equal(first.textUpdates, null);
  const stack = figma.root.findAll(n => n.id === first.mappings.stack)[0];
  const [body, footer] = stack.children;
  let writes = 0;
  const resize = footer.resize.bind(footer);
  footer.resize = (...values) => { writes++; resize(...values); };
  const second = await render(edition(2, 'two lines', 240, 32));
  assert.equal(second.textUpdates, 1);
  assert.equal(writes, 0);
  assert.equal(body.characters, 'two lines');
  assert.equal(body.textAutoResize, 'HEIGHT');
  assert.deepEqual(second.mappings, first.mappings);
  assert.equal(second.readback.length, 3);
  assert.equal((await render(edition(3, 'b', 280, 16))).textUpdates, null);
  assert.ok(writes > 0);
  assert.equal(stack.width, 280);
  assert.equal((await render(edition(4, 'c', 280, 16, 'restart'))).textUpdates, null);
  body.characters = 'manual edit';
  assert.equal((await render(edition(5, 'd', 280, 16, 'restart'))).textUpdates, null);
  stack.insertChild(0, footer);
  const reordered = await render(edition(6, 'e', 280, 16, 'restart'));
  assert.equal(reordered.textUpdates, null);
  assert.equal(stack.children[0].id, first.mappings.body);
  const changed = edition(7, 'f', 280, 16, 'restart');
  changed.file.document.children[0].children[0].children[1].fills = [
    { type: 'SOLID', color: { r: 0, g: 0, b: 0 } },
  ];
  assert.equal((await render(changed)).textUpdates, null);
  assert.equal(footer.fills[0].type, 'SOLID');
});

test('only changed text needs fonts on a hot update, and fallback forces a full render', async () => {
  const { figma, label, loads, regular, bold } = textEnvironment();
  const edition = (revision, copy, family = 'Inter') => {
    const heading = label('heading', 'Heading');
    heading.style.fontFamily = family;
    heading.style.fontWeight = 700;
    return { ...snapshot([heading, label('body', copy)]), incrementalText: true, revision };
  };
  const first = edition(1, 'a');
  const result = await reconcile(figma, first);
  assert.deepEqual(loads, [bold, regular]);
  const heading = figma.root.findAll(n => n.id === result.mappings.heading)[0];
  const second = edition(2, 'b');
  loads.length = 0;
  const hot = await reconcile(figma, second, { snapshot: first, result });
  assert.equal(hot.textUpdates, 1);
  assert.deepEqual(loads, [regular]);
  const stale = await reconcile(figma, edition(3, 'c'), {
    snapshot: second, result: { ...hot, sessionId: 'other' },
  });
  assert.equal(stale.textUpdates, null);
  const fallback = await reconcile(figma, edition(4, 'd', 'Missing'), {
    snapshot: edition(3, 'c'), result: stale,
  });
  assert.equal(fallback.textUpdates, null);
  assert.equal(fallback.diagnostics.length, 1);
  assert.deepEqual(heading.fontName, regular);
  assert.deepEqual(fallback.mappings, result.mappings);
});
