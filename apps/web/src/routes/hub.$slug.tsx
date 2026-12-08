import { createFileRoute } from '@tanstack/react-router'

import { useApi } from '#/features/api/api-context'
import { ApiUnavailable } from '#/features/api/api-unavailable'
import { hubPipelineHead } from '#/features/hub/head'
import { HubPipelinePage } from '#/features/hub/hub-pipeline-page'
import { loadHubPipeline } from '#/features/hub/load-hub-pipeline'
import { usePageView } from '#/features/usage/use-page-view'

export const Route = createFileRoute('/hub/$slug')({
  loader: async ({ params, parentMatchPromise, abortController }) => {
    const root = await parentMatchPromise
    return loadHubPipeline(root.loaderData?.apiUrl, params.slug, abortController.signal)
  },
  head: ({ loaderData }) => hubPipelineHead(loaderData?.pipeline ?? null),
  component: HubPipelineRoute,
})

function HubPipelineRoute() {
  usePageView({ page: 'hub-pipeline' })
  const { slug } = Route.useParams()
  const loaded = Route.useLoaderData()
  if (!useApi()) return <ApiUnavailable />
  return (
    <HubPipelinePage
      key={slug}
      slug={slug}
      initial={loaded.pipeline}
      initialReadAt={loaded.readAt}
    />
  )
}
