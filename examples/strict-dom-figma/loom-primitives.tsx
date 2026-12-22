import * as React from 'react';
import { LiveRenderOptions, renderToLiveJSON } from 'react-figmaapp';
import { html } from 'react-strict-dom-figma';

const space = { 0: 0, 1: 4, 2: 8, 3: 12, 4: 16, 5: 20 };
const surfaces = {
  card: { backgroundColor: '#f3f6f2', borderRadius: 16 },
  badge: { backgroundColor: '#d3efdc', borderRadius: 6 },
};
const typography = {
  title: { fontSize: 20, fontWeight: 700, color: '#183b32' },
  label: { fontSize: 12, fontWeight: 700, color: '#17603e' },
  body: { fontSize: 15, color: '#37584f' },
};

// Strict DOM passes gap margins to its children through style.
type Props = { id: string; style?: unknown; children: React.ReactNode };
type StackProps = Props & {
  width: number | 'fill' | 'hugging';
  gap?: keyof typeof space;
  padding?: keyof typeof space;
  background?: keyof typeof surfaces;
};
type TextProps = Props & { typography: keyof typeof typography; width?: 'hugging' | 'fill' };

// Both fill-width children in this example sit in a vertical stack.
const fillWidth = { alignSelf: 'stretch' };

// Create one binding per snapshot so a previous render cannot supply stale layout.
export function createPrimitives() {
  const layouts = new Map<string, object>();

  const stack =
    (direction: 'row' | 'column') =>
    ({ id, width, gap = 0, padding = 0, background, style, children }: StackProps) => {
      const row = direction === 'row';
      const inset = space[padding];
      layouts.set(id, {
        mode: row ? 'HORIZONTAL' : 'VERTICAL',
        width: width === 'fill' ? 'FILL' : width === 'hugging' ? 'HUG' : 'FIXED',
        height: 'HUG',
        gap: space[gap],
        padding: { top: inset, right: inset, bottom: inset, left: inset },
        primaryAlign: 'MIN',
        counterAlign: row ? 'CENTER' : 'MIN',
      });
      const box = {
        flexDirection: direction,
        alignItems: row ? 'center' : 'flex-start',
        boxSizing: 'border-box',
        width: typeof width === 'number' ? width : undefined,
        gap: space[gap],
        padding: inset,
      };
      return (
        <html.div
          id={id}
          style={[box, width === 'fill' && fillWidth, background && surfaces[background], style]}
        >
          {children}
        </html.div>
      );
    };

  function Text({ id, typography: variant, width = 'hugging', style, children }: TextProps) {
    const fill = width === 'fill';
    layouts.set(id, {
      width: fill ? 'FILL' : 'HUG',
      height: 'HUG',
      textAutoResize: fill ? 'HEIGHT' : 'WIDTH_AND_HEIGHT',
    });
    return (
      <html.span
        id={id}
        style={[{ fontFamily: 'Arial' }, typography[variant], fill && fillWidth, style]}
      >
        {children}
      </html.span>
    );
  }

  function render(element: React.ReactElement, options: LiveRenderOptions) {
    const snapshot = renderToLiveJSON(element, options);
    const roots = snapshot.file.document.children[0].children;
    // The serializer preserves authored IDs but does not copy arbitrary layout props.
    function attach(node: (typeof roots)[number]) {
      const layout = node.renderId && layouts.get(node.renderId);
      if (!layout) throw new Error(`Missing layout for ${node.renderId}`);
      Object.assign(node, { liveLayout: layout });
      if (node.type === 'FRAME') node.children.forEach(attach);
    }
    roots.forEach(attach);
    return snapshot;
  }

  return { HStack: stack('row'), VStack: stack('column'), Text, render };
}
