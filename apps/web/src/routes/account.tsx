import { createFileRoute } from '@tanstack/react-router'

import { AccountPage } from '#/features/account/account-page'
import { SIGN_IN_ERROR_PATTERN } from '#/features/account/constants'
import { useApi } from '#/features/api/api-context'
import { ApiUnavailable } from '#/features/api/api-unavailable'
import { usePageView } from '#/features/usage/use-page-view'

export const Route = createFileRoute('/account')({
  head: () => ({
    meta: [{ title: 'Account | Hexlode' }, { name: 'robots', content: 'noindex' }],
  }),
  // Better Auth sends people back here with `?error=<code>` when a social sign-in fails.
  validateSearch: (search: Record<string, unknown>) => ({
    error:
      typeof search.error === 'string' && SIGN_IN_ERROR_PATTERN.test(search.error)
        ? search.error
        : undefined,
  }),
  component: AccountRoute,
})

function AccountRoute() {
  usePageView({ page: 'account' })
  const api = useApi()
  const { error } = Route.useSearch()
  // The account page only renders in the browser: it reads the session with the API's cookie.
  if (!api) return <ApiUnavailable />
  return <AccountPage signInError={error} />
}
