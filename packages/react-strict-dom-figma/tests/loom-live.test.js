const { test } = require('node:test');
const assert = require('node:assert/strict');
const renderTrailCard = require('../../../examples/strict-dom-figma/lib/loom-live').default;

test('the trail card carries authored stack and text sizing into the live snapshot', () => {
  const { file } = renderTrailCard();
  const [card] = file.document.children[0].children;
  const [header, description] = card.children;
  const [title, badge] = header.children;

  assert.equal(card.layoutMode, 'NONE');
  assert.equal(card.width, 320);
  assert.deepEqual(card.liveLayout, {
    mode: 'VERTICAL',
    width: 'FIXED',
    height: 'HUG',
    gap: 12,
    padding: { top: 20, right: 20, bottom: 20, left: 20 },
    primaryAlign: 'MIN',
    counterAlign: 'MIN',
  });
  assert.equal(header.renderId, 'trail/header');
  assert.equal(header.liveLayout.mode, 'HORIZONTAL');
  assert.equal(header.liveLayout.width, 'FILL');
  assert.equal(header.liveLayout.counterAlign, 'CENTER');
  assert.equal(header.width, 280);
  assert.equal(badge.liveLayout.width, 'HUG');
  assert.equal(badge.x - title.x - title.width, header.liveLayout.gap);
  assert.equal(description.y - header.y - header.height, card.liveLayout.gap);
  assert.equal(title.liveLayout.textAutoResize, 'WIDTH_AND_HEIGHT');
  assert.deepEqual(description.liveLayout, {
    width: 'FILL',
    height: 'HUG',
    textAutoResize: 'HEIGHT',
  });
});

test('narrowing the card wraps the description and keeps the badge at its intrinsic width', () => {
  const card = (width) => renderTrailCard(width).file.document.children[0].children[0];
  const wide = card(320);
  const narrow = card(240);
  const [header, description] = narrow.children;
  assert.equal(header.width, 200);
  assert.equal(description.width, header.width);
  assert.equal(header.children[1].width, wide.children[0].children[1].width);
  assert.ok(description.height > wide.children[1].height);
  assert.ok(narrow.height > wide.height);
});
