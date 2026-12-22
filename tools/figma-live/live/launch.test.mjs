import test from 'node:test';
import assert from 'node:assert/strict';
import { connectPlugin } from './launch.mjs';

function fixture({ quickOpen = false, oldProbe = false } = {}) {
  const calls = [];
  let modalOpen = false;
  const frame = {
    isDetached: () => false,
    locator: (selector) => ({
      isVisible: async () => selector !== '#focus' || !oldProbe,
      fill: async (value) => calls.push([selector, 'fill', value]),
      click: async () => calls.push([selector, 'click']),
    }),
  };
  const page = {
    url: () => 'https://www.figma.com/design/test/Reference',
    bringToFront: async () => calls.push(['focus']),
    keyboard: {
      press: async (key) => {
        calls.push(['key', key]);
        quickOpen = !quickOpen;
      },
    },
    frames: () => [frame],
    getByTestId: (id) => {
      if (id === 'pluginModalWindow') return { isVisible: async () => modalOpen };
      if (id === 'quick-actions-search-input')
        return {
          isVisible: async () => quickOpen,
          waitFor: async () => assert.equal(quickOpen, true),
          fill: async (name) => calls.push(['search', name]),
        };
      if (id === 'plugins-menu-item')
        return {
          filter: () => ({
            waitFor: async () => assert.equal(quickOpen, true),
            click: async () => {
              modalOpen = true;
              calls.push(['launch']);
            },
          }),
        };
      assert.fail(`Unexpected control ${id}`);
    },
  };
  const browser = {
    contexts: () => [{ pages: () => [page] }],
    close: async () => assert.fail('Must not close the supplied browser connection'),
  };
  return { browser, page, calls };
}

test('focuses the selected design, launches the registered plugin and fills token automatically', async () => {
  const f = fixture();
  await connectPlugin('test-token', { browser: f.browser, page: f.page, pluginName: 'DLS live' });
  assert.deepEqual(f.calls[0], ['focus']);
  assert.ok(f.calls.some((c) => c[0] === 'search' && c[1] === 'DLS live'));
  assert.ok(f.calls.some((c) => c[0] === 'launch'));
  assert.ok(f.calls.some((c) => c[0] === '#token' && c[1] === 'fill' && c[2] === 'test-token'));
  assert.ok(f.calls.some((c) => c[0] === '#connect' && c[1] === 'click'));
});
test('an already-open Quick Actions dialog is reused instead of toggled closed', async () => {
  const f = fixture({ quickOpen: true });
  await connectPlugin('test-token', { browser: f.browser, page: f.page });
  assert.equal(f.calls.filter((c) => c[0] === 'key').length, 0);
});
test('an old HTTP probe is diagnosed before entering the live token', async () => {
  const f = fixture({ oldProbe: true });
  await assert.rejects(
    connectPlugin('test-token', { browser: f.browser, page: f.page }),
    /old HTTP probe/,
  );
  assert.equal(f.calls.filter((c) => c[0] === '#token').length, 0);
});
