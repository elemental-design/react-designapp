const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { html } = require('../lib');
const { renderToJSON } = require('react-figmaapp');
const walk = node => [node, ...(node.children || []).flatMap(walk)];

test('authored identity survives RSD primitives and sibling reorder independently of names', () => {
  const item = id => React.createElement(html.span, { key: id, id, 'aria-label': 'same name' }, id);
  const render = ids => walk(renderToJSON(React.createElement(html.div, { id: 'root', nativeID: 'ignored', style: { width: 200 } }, ids.map(item))).document);
  for (const ids of [['a', 'b'], ['b', 'a']]) {
    const nodes = render(ids);
    assert.equal(nodes.find(node => node.renderId === 'root').type, 'FRAME');
    assert.deepEqual(nodes.filter(node => node.type === 'TEXT').map(node => node.renderId), ids);
    assert.deepEqual(nodes.filter(node => node.type === 'TEXT').map(node => node.name), ['same name', 'same name']);
    assert.equal(nodes.some(node => node.renderId === 'ignored'), false);
  }
  for (const tag of ['input', 'textarea']) {
    const nodes = walk(renderToJSON(React.createElement(html[tag], { nativeID: tag, value: 'Hello' })).document);
    assert.equal(nodes.find(node => node.renderId === tag).type, 'FRAME');
    assert.equal(nodes.filter(node => node.renderId === tag).length, 1);
  }
  const image = React.createElement(html.img, { renderId: 'image', src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=', width: 1, height: 1 });
  assert.equal(walk(renderToJSON(image).document).filter(node => node.renderId === 'image').length, 1);
});
