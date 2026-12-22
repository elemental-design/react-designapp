# Using the initial live renderer

The renderer now supports source-save updates in a real Figma document through a local WebSocket and persistent plugin. It reuses `buildTree`, Yoga, and `buildFigmaDocument`; ordinary headless export remains available. Frames, rectangles, styled text runs, embedded images, and SVG are supported. Existing compatible nodes are updated in place; additions, deletions, reordering, reparenting and plugin restart hydration use internal occurrence identities, with optional authored native IDs.

## Start

Build the library and wrapper from the repository root:

```sh
pnpm --filter react-designapp run build:main
pnpm --filter react-figmaapp run build
```

From `tools/figma-live`, install the isolated tool dependencies (`npm install`). The previously registered `generated-plugin` folder works on the preparation host. On a new machine, create a disposable custom-UI development plugin and save its folder, as described in testing.md. Set `FIGMA_PLUGIN_DIR` to that registered folder if it is elsewhere. The dev command replaces that template's main code/UI/manifest while retaining its assigned ID and name. It must be a disposable plugin dedicated to this renderer.

Open the test-mode Figma app with the approved loopback debugging flags and select a disposable Draft. Then:

```sh
cd tools/figma-live
FIGMA_AUTO_LAUNCH=1 npm run dev -- ../../examples/strict-dom-figma/live.tsx
```

The command builds the plugin, starts an authenticated loopback WebSocket on port 3848, watches the TSX entry and its bundled imports, and automatically runs/reconnects the plugin through Playwright. A random token is generated if `FIGMA_BRIDGE_TOKEN` is omitted. With automatic launch disabled, enter the printed token in the plugin's UI and click Connect. `FIGMA_PLUGIN_NAME` defaults to the existing `react-designapp live probe` registration name. `FIGMA_DRAFT_URL` can select a specific already-open file; otherwise the first open Design file is used. `FIGMA_CDP_URL` defaults to http://127.0.0.1:9222.

Use the plugin’s Focus canvas button to zoom to the generated artwork. Saving source rebuilds and renders a fresh snapshot in an isolated Node process. Build failures appear in the terminal and plugin UI while the last successful canvas remains. Stop the watcher with Ctrl+C. WebSocket reconnect sends the current snapshot again; node metadata rebuilds the native mapping. Figma itself is not closed by the tool.

The original HTTP probe commands use port 3847 and remain separate from this live renderer.

## Authoring contract

A TSX entry default-exports a function returning a live snapshot:

```tsx
import * as React from 'react';
import { Artboard, Text, renderToLiveJSON } from 'react-designapp/figma';

export default () => renderToLiveJSON(
  <Artboard id="card" style={{ width: 320, height: 180 }}>
    <Text id="card/title" sourceId="title-declaration">Hello Figma</Text>
  </Artboard>,
  { projectId: 'my-project', rootId: 'preview' },
);
```

Identity props are optional. Use `id` for an explicit authored native identifier; `nativeID` is supported as an alias, following [React Native’s convention](https://reactnative.dev/docs/view#id). Precedence is `id` > `nativeID` > legacy `renderId`. Duplicate explicit IDs within a root fail before publication. An authored native identifier is stored in plugin provenance and maps to Figma’s assigned node ID; it does not replace the read-only Figma node.id.

Without these props, live export assigns deterministic internal `renderId` values from the parent identity and child position. Content/style/name edits preserve these IDs when structure stays the same. Explicit parent IDs anchor their anonymous descendants across movement of that parent. Inserting/reordering anonymous siblings can retarget or recreate nodes, following positional reconciliation; automatic IDs are not durable source identifiers. React `key` is currently omitted by the headless test-renderer JSON, so it cannot provide stable list identity here. For reorderable lists, use an explicit `id` derived from the domain key (for example `${product.id}/title`). Optional `sourceId` still identifies a declaration for future reverse-edit work.

An entirely anonymous tree is supported:

```tsx
export default () => renderToLiveJSON(
  <Artboard style={{ width: 320, height: 180 }}>
    <Text>Hello Figma</Text>
  </Artboard>,
  { projectId: 'my-project', rootId: 'preview' },
);
```

The exporter adds provenance only when supplied, so ordinary JSON output without these props is unchanged. Native node IDs are returned in acknowledged mappings and persist in Figma; they are never embedded in source. The live importer treats the page's exported children as contents of a dedicated managed root on the selected page. It does not replace a whole document or rename the user's page.

## Current limits

- One exported page per managed root. Positioned Yoga layout remains the default; native auto layout is available through explicit `liveLayout` metadata (below).
- Reload happens on source save. React state resets between renders; this is not state-preserving Fast Refresh.
- This is one-way source → canvas synchronization. Managed properties overwrite manual edits on the next snapshot. Foreign nodes are retained, including descendants moved out of removed managed containers. Bidirectional conflict handling is deferred.
- Figma fonts are resolved by family/weight/italic. Missing fonts produce an explicit Inter Regular fallback diagnostic. Node-side text measurement is approximate, so typography can differ from native Figma metrics.
- For each layer being edited, the renderer collects fonts from existing text, replacement text and mixed-style runs. It loads each family and style once per revision, in parallel, before editing the canvas. A font load failure leaves the prior revision in place. The next save retries the load.
- Pass `incrementalText: true` to `renderToLiveJSON` to opt into text-only updates in a running plugin. The plugin keeps the previous successful snapshot in memory. It writes the changed text layers when the non-text declarations, managed tree and prior text still match, then reads back all layers. Native auto layout handles reflow. Unrelated manual styling is left alone until a full render. The acknowledgement reports `textUpdates` as a count or `null` for a full render. A new session, structural edit, font fallback or recovery from a failed apply forces a full render.
- SVG geometry changes replace the SVG root and acknowledge the new native ID. Unchanged SVG preserves its native ID. Component/instance semantics and arbitrary REST node types are outside this export schema.
- Plugin application is serialized with latest queued revision coalescing, but native mutations are not atomic. A property failure reports an error; metadata enables recovery on the next snapshot/reconnect.
- TSX and bundled local dependencies are watched. External npm/workspace packages are consumed from their built output; rebuilding those packages is a separate step. `.figma-live/` output is ignored.
- CDP launch controls were observed on Figma 126.9.11. Initial native plugin registration/save remains a setup handoff. The app's internal FIGMA_TEST flag skips some normal close confirmations; restore normal launch after testing.

## Validation

From `tools/figma-live`:

```sh
npm run test:live
# With the dev bridge running and its token:
FIGMA_BRIDGE_TOKEN=<bridge-token> npm run test:live:e2e
```

The real-app test temporarily edits the committed fixture, verifies source-save text/size changes, insertion/deletion, rich-text font runs, an image fill hash, SVG mapping, and unchanged IDs. It closes/relaunches the plugin and verifies hydration creates no nodes. It restores the fixture in finally and saves ignored local readback/screenshot evidence under artifacts/.

Verified on 2026-10-06: the card remained `4:4`, title `4:6`, panel `4:7`, body `4:8`, SVG root `4:9`, and image `4:11` through hot updates and restart. Final real-app run passed without font diagnostics. CommonJS and ES module library builds passed; four reconciliation tests passed; eight targeted Figma suites passed (13 tests). The broader Jest run passed 118 assertions/56 snapshots but four Sketch suites could not load the pre-existing node-sketch-bridge native binding on Node 22 ARM64. The existing emptyPage snapshot file also contains an obsolete CANVAS-named entry; its assertions pass, but including that file makes Jest report the obsolete snapshot. Neither pre-existing issue was modified.

## Hot reload with an already running plugin

Leave the live plugin open. Stop the previous Node watcher/bridge with Ctrl+C to release port 3848, then run from tools/figma-live:

```sh
npm run hot -- ../../examples/strict-dom-figma/live.tsx
```

This starts only the TSX watcher and WebSocket bridge. It does not read/write the plugin folder, rebuild the plugin, close/relaunch it, or connect Playwright. The existing plugin automatically reconnects with its existing token and hydrates the new bridge session. Ordinary Figma Desktop works here; test-mode/CDP is only needed for launch automation.

The token is reused from ignored artifacts/bridge-session.json, saved by subsequent dev/hot runs. For an existing session started before token caching was added, supply the token once:

```sh
FIGMA_BRIDGE_TOKEN=<token-already-entered-in-plugin> npm run hot -- ../../examples/strict-dom-figma/live.tsx
```

If the plugin was never connected, enter that same token in its UI and click Connect once. Only one watcher/bridge can own port 3848. Keep the source's projectId/rootId unchanged to reuse its native nodes. Plugin-runtime changes still require an ordinary dev build and plugin restart; hot only reloads the authored React source.

Identity update validation: eight targeted Figma suites passed (15 tests), covering anonymous IDs, id/nativeID precedence, legacy compatibility, parent anchoring, and explicit/automatic collision avoidance.

## Multiple Artboards

A Fragment containing sibling Artboards is rendered as an implicit page; all siblings are preserved. Yoga arranges ordinary siblings vertically, while explicit Page/document content retains its own supplied positioning. Containers whose children are all absolute-positioned need explicit width/height because those children do not contribute to Yoga intrinsic sizing.

## Opt-in native stack layout

The live importer reads optional `liveLayout` metadata on projected nodes. Ordinary headless exports and unannotated nodes keep their Yoga positions.

The [trail card](../../examples/strict-dom-figma/loom-live.tsx) uses a small [Loom-style binding for Strict DOM](../../examples/strict-dom-figma/loom-primitives.tsx) defined in this repo. It needs no separate Loom checkout. The binding renders `VStack` and `HStack` as `html.div` and `Text` as `html.span`. It records the layout props by authored `id`, then attaches them to the matching `renderId` in the live snapshot. This preserves the intended layout even when two nodes have the same measured size.

After building the renderer and wrapper in [Start](#start), run the Strict DOM tests from the repository root to build and check the example without Figma Desktop.

```sh
pnpm --filter react-strict-dom-figma run test:unit
```

To try it with the live plugin, use the same setup as in [Start](#start) and pass the card as the entry point.

```sh
cd tools/figma-live
npm run dev -- ../../examples/strict-dom-figma/loom-live.tsx
```

Change the default width in `renderTrailCard` from `320` to `240` and save. The header fills the available width, the badge hugs its label, and the description wraps as the card grows taller.

The binding produces these layout settings for the header, title and description.

```js
header.liveLayout = {
  mode: 'HORIZONTAL',
  width: 'FILL', height: 'HUG',
  gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 },
  primaryAlign: 'MIN', counterAlign: 'CENTER',
};
title.liveLayout = { width: 'HUG', height: 'HUG', textAutoResize: 'WIDTH_AND_HEIGHT' };
description.liveLayout = { width: 'FILL', height: 'HUG', textAutoResize: 'HEIGHT' };
```

FILL requires an authored auto-layout parent; HUG requires a native auto-layout frame or text. Invalid metadata is rejected during validation before canvas mutation. The plugin configures parent layout before children, then restores sizing after `resize()`, which otherwise resets hug modes. Unannotated nodes keep fixed text bounds and positioned frames. Switching an annotated frame back to positioned layout resets its layout mode. Native text sizing measures actual fonts in Figma and can reflow ancestor stacks; it does not repair geometry in unannotated positioned ancestors.

Readback now includes native layout mode, gap, padding, sizing and textAutoResize for live verification. The plugin's existing focus message optionally accepts a renderId from the managed root, enabling a close-up of one reference board without touching foreign content. Plugin-runtime changes require a rebuild/restart; source-save alone cannot update the installed importer.

## Automatic plugin connection reliability

`connectPlugin` accepts an optional already-selected `browser` and `page`, `pluginName`, and
`onProgress` callback. Reusing the consumer's selected connection avoids switching desktop targets
between document discovery and plugin launch. The helper focuses the design immediately before
Quick Actions, reuses an open search, retries opening it, then fills `#token` and clicks `#connect`
in the live plugin UI. An old HTTP probe is rejected before token entry. Consumers should still
wait for the bridge's native `applied` acknowledgement before declaring startup successful.

If the caller supplies the browser, it owns closing that CDP connection on failure. Otherwise the
helper closes its own connection on failure, preserving existing calling conventions. The helper
does not close Figma itself. Verified in Figma 126.10.13 from a closed plugin with the file-browser
tab initially active; three focused launcher tests cover focus/token entry, already-open Quick
Actions, and the old-probe diagnostic.
