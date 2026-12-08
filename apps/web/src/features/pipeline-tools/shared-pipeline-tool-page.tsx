import { Button } from '@astryxdesign/core/Button'
import { HStack } from '@astryxdesign/core/Stack'
import { useToast } from '@astryxdesign/core/Toast'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { productRegistry } from '@hexlode/core/nodes'
import { withCustomNodeTypes } from '#/features/custom-nodes/registry'
import { openInStudio } from '#/features/pipeline-tools/open-in-studio'
import { Missing, PipelineToolBody } from '#/features/pipeline-tools/pipeline-tool-page'
import { useToolOpened } from '#/features/pipeline-tools/use-tool-opened'
import { type NamedPipeline, PipelineFileError, readPipelineLink } from '@hexlode/format'
import { pipelineStore } from '#/features/pipelines/storage'
import { ToolPageFrame } from '#/features/tools/tool-page'
import { track } from '#/features/usage/usage'
import { usePageView } from '#/features/usage/use-page-view'

/** Links may use custom nodes; their modules load when a run starts. */
const linkCatalogue = withCustomNodeTypes(productRegistry)

type Opened =
  | { status: 'reading' }
  | { status: 'ready'; named: NamedPipeline }
  | { status: 'failed'; message: string }

/** Reads the pipeline from the address after `#`, again whenever that part changes. */
function useLinkedPipeline(): Opened {
  const [opened, setOpened] = useState<Opened>({ status: 'reading' })
  useEffect(() => {
    let current = 0
    const read = async () => {
      const attempt = ++current
      setOpened({ status: 'reading' })
      try {
        const named = await readPipelineLink(window.location.hash, linkCatalogue)
        if (attempt !== current) return
        setOpened({ status: 'ready', named })
        track('pipeline_link', {
          action: 'open',
          result: 'ok',
          nodeCount: named.pipeline.nodes.length,
        })
      } catch (reason) {
        if (attempt !== current) return
        const message =
          reason instanceof PipelineFileError ? reason.message : 'This link could not be read.'
        setOpened({ status: 'failed', message })
        track('pipeline_link', {
          action: 'open',
          result: 'error',
          nodeCount: 0,
          errorCode: 'invalid_link',
        })
      }
    }
    void read()
    window.addEventListener('hashchange', read)
    return () => {
      current += 1
      window.removeEventListener('hashchange', read)
    }
  }, [])
  return opened
}

/** A pipeline someone shared as a link, opened as a tool at `/tools/shared#…`. */
export function SharedPipelineToolPage() {
  usePageView({ page: 'pipeline-tool' })
  const navigate = useNavigate()
  const showToast = useToast()
  const opened = useLinkedPipeline()
  const [savedId, setSavedId] = useState<string | null>(null)
  useToolOpened(opened.status === 'ready' ? opened.named.tool : undefined, 'link')

  if (opened.status === 'reading') return null
  if (opened.status === 'failed') {
    return <Missing title="This link cannot be opened" description={opened.message} />
  }
  const { named } = opened
  const openStudio = () => {
    openInStudio(named)
    void navigate({ to: '/studio', search: { pipeline: undefined } })
  }
  if (named.tool) {
    return (
      <ToolPageFrame
        title={named.tool.title}
        description={named.tool.description}
        actions={
          <Button label="Open in the Studio" size="sm" variant="ghost" onClick={openStudio} />
        }
      >
        <PipelineToolBody pipeline={named.pipeline} tool={named.tool} requires={named.requires} />
      </ToolPageFrame>
    )
  }
  const save = () => {
    try {
      const saved = pipelineStore().save(named)
      setSavedId(saved.id)
      showToast({ body: `Saved “${saved.name}” in this browser.`, uniqueID: 'saved' })
    } catch (reason) {
      const body = reason instanceof Error ? reason.message : 'The pipeline could not be saved.'
      showToast({ body, type: 'error', uniqueID: 'saved' })
    }
  }
  return (
    <ToolPageFrame
      title={named.name}
      description="A pipeline someone shared as a link. It runs here, in your browser."
      actions={
        <HStack gap={1} vAlign="center">
          {savedId ? (
            <Button
              label="Open my saved copy"
              size="sm"
              variant="ghost"
              onClick={() =>
                void navigate({ to: '/tools/$pipelineId', params: { pipelineId: savedId } })
              }
            />
          ) : (
            <Button label="Save to my tools" size="sm" variant="ghost" onClick={save} />
          )}
          <Button label="Open in the Studio" size="sm" variant="ghost" onClick={openStudio} />
        </HStack>
      }
    >
      <PipelineToolBody pipeline={named.pipeline} requires={named.requires} />
    </ToolPageFrame>
  )
}
