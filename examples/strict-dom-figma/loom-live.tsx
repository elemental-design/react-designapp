import * as React from 'react';
import { createPrimitives } from './loom-primitives';

export default function renderTrailCard(width = 320) {
  const { VStack, HStack, Text, render } = createPrimitives();
  return render(
    <VStack id="trail" width={width} padding={5} gap={3} background="card">
      <HStack id="trail/header" width="fill" gap={2}>
        <Text id="trail/title" typography="title">
          Cedar Loop
        </Text>
        <HStack id="trail/status" width="hugging" padding={1} background="badge">
          <Text id="trail/status/label" typography="label">
            Open
          </Text>
        </HStack>
      </HStack>
      <Text id="trail/description" typography="body" width="fill">
        Follow the creek past the footbridge for a view of the falls.
      </Text>
    </VStack>,
    { projectId: 'strict-dom-figma-example', rootId: 'trail-card' },
  );
}
