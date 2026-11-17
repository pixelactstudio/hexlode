import { Card } from '@astryxdesign/core/Card'
import { Divider } from '@astryxdesign/core/Divider'
import { Item } from '@astryxdesign/core/Item'
import { Kbd } from '@astryxdesign/core/Kbd'
import { HStack, VStack } from '@astryxdesign/core/Stack'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Token } from '@astryxdesign/core/Token'
import { Search } from 'lucide-react'
import { motion } from 'motion/react'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'

import { IconTile } from '#/features/app-shell/icon-tile'
import type { ConnectionCheck } from '#/features/engine/compatibility'
import type { NodeRegistry } from '#/features/engine/types'
import {
  QUICK_ADD_MARGIN,
  QUICK_ADD_MAX_HEIGHT,
  QUICK_ADD_WIDTH,
} from '#/features/studio/constants'
import { CATEGORIES, NODE_ICONS, toneOf } from '#/features/studio/node-ui'
import { nodeChoices } from '#/features/studio/quick-add'

/** Where the popover opens, in pixels from the canvas's top left corner, and the canvas size. */
export interface QuickAddPlacement {
  at: { x: number; y: number }
  canvas: { width: number; height: number }
}

/** Pins the popover's corner to the point, flipping above or left where it would not fit. */
function placementStyle({ at, canvas }: QuickAddPlacement) {
  const room = QUICK_ADD_MAX_HEIGHT + QUICK_ADD_MARGIN
  const below = canvas.height - at.y >= room
  const above = !below && at.y >= room
  const left = Math.max(
    QUICK_ADD_MARGIN,
    Math.min(at.x + 6, canvas.width - QUICK_ADD_WIDTH - QUICK_ADD_MARGIN),
  )
  const vertical = below
    ? { top: at.y + 6 }
    : above
      ? { bottom: canvas.height - at.y + 6 }
      : { top: QUICK_ADD_MARGIN }
  return {
    style: { left, ...vertical },
    origin: `${at.x - left}px ${below || !above ? '0%' : '100%'}`,
  }
}

/**
 * The node picker: a search box and a list at a point on the canvas. With `checks` (what the
 * source output can feed), nodes that fit come first and refused ones show greyed with the
 * reason. Type to filter, arrows to move, Enter to add, Escape to close.
 */
export function QuickAddMenu({
  registry,
  hasFiles,
  placement,
  sourceLabel,
  checks,
  onChoose,
  onClose,
}: {
  registry: NodeRegistry
  hasFiles: boolean
  placement: QuickAddPlacement
  /** What the new node connects after, such as “Filter · Everything else”. */
  sourceLabel?: string
  checks?: Record<string, ConnectionCheck>
  onChoose: (type: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const rows = useRef(new Map<number, HTMLDivElement>())

  const order = (category: string) => CATEGORIES.findIndex((entry) => entry.id === category)
  const definitions = registry
    .list()
    .map((definition, index) => ({ definition, index }))
    .sort(
      (a, b) => order(a.definition.category) - order(b.definition.category) || a.index - b.index,
    )
    .map(({ definition }) => definition)
  const choices = nodeChoices(definitions, { query, hasFiles, checks })
  const usable = choices.filter((choice) => choice.check?.status !== 'refused')
  const current = Math.min(active, usable.length - 1)
  const firstRefused = choices.findIndex((choice) => choice.check?.status === 'refused')

  // A press anywhere outside closes the popover.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) onClose()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [onClose])

  useEffect(() => {
    rows.current.get(current)?.scrollIntoView({ block: 'nearest' })
  }, [current])

  // The popover stays a moment while it fades out: its search box lets go of the keyboard at
  // once, so canvas shortcuts work straight away.
  const release = () => {
    const focused = document.activeElement
    if (focused instanceof HTMLElement && root.current?.contains(focused)) focused.blur()
  }
  const choose = (type: string) => {
    release()
    onChoose(type)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (usable.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((current + step + usable.length) % usable.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const choice = usable[current]
      if (choice) choose(choice.type)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      release()
      onClose()
    }
  }

  const { style, origin } = placementStyle(placement)

  return (
    <motion.div
      ref={root}
      className="absolute z-20"
      style={{ ...style, width: QUICK_ADD_WIDTH, transformOrigin: origin }}
      initial={{ opacity: 0, scale: 0.94, y: -4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.1 } }}
      transition={{ type: 'spring', stiffness: 520, damping: 34, mass: 0.6 }}
      onKeyDown={onKeyDown}
      role="dialog"
      aria-label={sourceLabel ? `Add a node after ${sourceLabel}` : 'Add a node'}
    >
      <Card padding={2} elevation="high">
        <VStack gap={2}>
          <TextInput
            label="Find a node"
            isLabelHidden
            placeholder={sourceLabel ? `Add after ${sourceLabel}` : 'Add a node'}
            size="sm"
            startIcon={Search}
            value={query}
            hasAutoFocus
            onChange={(value) => {
              setQuery(value)
              setActive(0)
            }}
          />
          <div className="-mx-1 max-h-80 overflow-y-auto px-1">
            {choices.length === 0 ? (
              <span className="block px-2 py-3">
                <Text type="supporting">No node matches “{query.trim()}”.</Text>
              </span>
            ) : null}
            {choices.map((choice, index) => {
              const icon = NODE_ICONS[choice.type]
              const refused = choice.check?.status === 'refused'
              const position = usable.indexOf(choice)
              const narrows = choice.check?.status === 'narrows' ? choice.check : null
              return (
                <div
                  key={choice.type}
                  ref={(element) => {
                    if (element && position >= 0) rows.current.set(position, element)
                    else if (position >= 0) rows.current.delete(position)
                  }}
                >
                  {index === firstRefused ? (
                    <VStack gap={1} paddingBlock={1}>
                      <Divider />
                      <span className="block px-2 pt-1">
                        <Text type="supporting">Cannot take this output</Text>
                      </span>
                    </VStack>
                  ) : null}
                  <div onPointerMove={() => position >= 0 && setActive(position)}>
                    <Item
                      label={choice.label}
                      description={
                        choice.check && choice.check.status !== 'ok'
                          ? choice.check.message
                          : choice.description
                      }
                      descriptionLines={1}
                      density="compact"
                      startContent={
                        icon ? (
                          <IconTile icon={icon} tone={toneOf(choice.category)} size="sm" />
                        ) : undefined
                      }
                      endContent={
                        narrows ? <Token label="Narrows" size="sm" color="blue" /> : undefined
                      }
                      isHighlighted={position === current}
                      isDisabled={refused}
                      onClick={() => choose(choice.type)}
                    />
                  </div>
                </div>
              )
            })}
          </div>
          <Divider />
          <HStack gap={3} vAlign="center" paddingInline={1}>
            <HStack gap={1} vAlign="center">
              <Kbd keys="up" />
              <Kbd keys="down" />
              <Text type="supporting">Move</Text>
            </HStack>
            <HStack gap={1} vAlign="center">
              <Kbd keys="enter" />
              <Text type="supporting">Add</Text>
            </HStack>
            <HStack gap={1} vAlign="center">
              <Kbd keys="escape" />
              <Text type="supporting">Close</Text>
            </HStack>
          </HStack>
        </VStack>
      </Card>
    </motion.div>
  )
}
