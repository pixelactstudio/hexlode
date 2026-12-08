import { List, ListItem } from '@astryxdesign/core/List'
import { Workflow } from 'lucide-react'

import { IconTile } from '#/features/app-shell/icon-tile'
import { topologicalOrder } from '#/features/engine/compatibility'
import type { NodeRegistry, Pipeline } from '#/features/engine/types'
import { summariseNode } from '#/features/studio/node-summary'
import { NODE_ICONS, toneOf } from '#/features/studio/node-ui'

/** A pipeline's nodes in the order they run, each with its settings in one line. Read only. */
export function HubSteps({ pipeline, registry }: { pipeline: Pipeline; registry: NodeRegistry }) {
  const byId = new Map(pipeline.nodes.map((node) => [node.id, node]))
  const nodes = topologicalOrder(pipeline).flatMap((id) => byId.get(id) ?? [])
  return (
    <List hasDividers density="compact">
      {nodes.map((node) => {
        const definition = registry.get(node.type)
        return (
          <ListItem
            key={node.id}
            label={definition?.label ?? node.type}
            description={summariseNode(node.type, node.settings) || definition?.description}
            startContent={
              <IconTile icon={NODE_ICONS[node.type] ?? Workflow} tone={toneOf(definition?.category)} size="sm" />
            }
          />
        )
      })}
    </List>
  )
}
