import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Icon } from "@astryxdesign/core/Icon";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Heading, Text } from "@astryxdesign/core/Text";
import { FingerprintPattern, LogOut } from "lucide-react";
import { useState } from "react";

import { SOCIAL_PROVIDERS } from "@hexlode/auth/constants";

import { ApiKeysCard } from "#/features/account/api-keys-card";
import { CustomNodesCard } from "#/features/account/custom-nodes-card";
import {
  type AuthActionResult,
  addPasskey,
  signInErrorMessage,
  signInWithPasskey,
  signInWithProvider,
  signOut,
} from "#/features/account/auth-actions";
import { SOCIAL_PROVIDER_LABELS } from "#/features/account/constants";
import { useApiConnection } from "#/features/api/api-context";
import { type ApiError, toApiError } from "#/features/api/errors";
import { useRefreshSession, useSession } from "#/features/api/session";
import type { SignedInUser } from "#/features/api/types";
import { PROSE_WIDTH } from "#/features/app-shell/constants";
import { GitHubMark } from "#/features/app-shell/github-mark";
import { PageColumn } from "#/features/app-shell/page-column";

/** Runs one auth action at a time and keeps its error, if any, to show. */
function useAuthAction() {
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const run = async (name: string, action: () => Promise<AuthActionResult>) => {
    setRunning(name);
    setError(null);
    const result = await action();
    setRunning(null);
    if (!result.ok) setError(result.error);
    return result;
  };
  return { running, error, run };
}

function SignIn({ signInError }: { signInError: string | undefined }) {
  const { loadAuth } = useApiConnection();
  const refresh = useRefreshSession();
  const { running, error, run } = useAuthAction();
  const returnTo = `${window.location.origin}/account`;
  const shown = error?.message ?? (signInError ? signInErrorMessage(signInError) : null);
  return (
    <Card padding={5}>
      <VStack gap={4}>
        <VStack gap={1}>
          <Heading level={2}>Sign in</Heading>
          <Text type="supporting" color="secondary">
            To publish, star and fork pipelines in the Hub, and to create API keys.
          </Text>
        </VStack>
        {shown ? <Banner status="error" title="Not signed in" description={shown} /> : null}
        <VStack gap={2}>
          {SOCIAL_PROVIDERS.map((provider) => (
            <Button
              key={provider}
              label={`Continue with ${SOCIAL_PROVIDER_LABELS[provider]}`}
              variant="secondary"
              width="100%"
              icon={provider === "github" ? <Icon icon={GitHubMark} size="sm" /> : undefined}
              isLoading={running === provider}
              isDisabled={running !== null && running !== provider}
              clickAction={async () => {
                await run(provider, () => signInWithProvider(loadAuth, provider, returnTo));
              }}
            />
          ))}
          <Button
            label="Sign in with a passkey"
            variant="secondary"
            width="100%"
            icon={<Icon icon={FingerprintPattern} size="sm" />}
            isLoading={running === "passkey"}
            isDisabled={running !== null && running !== "passkey"}
            clickAction={async () => {
              const result = await run("passkey", () => signInWithPasskey(loadAuth));
              if (result.ok) await refresh();
            }}
          />
        </VStack>
      </VStack>
    </Card>
  );
}

function Profile({ user }: { user: SignedInUser }) {
  const { loadAuth } = useApiConnection();
  const refresh = useRefreshSession();
  const { running, error, run } = useAuthAction();
  const [passkeyAdded, setPasskeyAdded] = useState(false);
  return (
    <Card padding={5}>
      <VStack gap={4}>
        <HStack gap={3} vAlign="center" hAlign="between" wrap="wrap">
          <VStack gap={0.5}>
            <Heading level={2}>{user.name || user.email}</Heading>
            {user.name ? (
              <Text type="supporting" color="secondary">
                {user.email}
              </Text>
            ) : null}
          </VStack>
          <Button
            label="Sign out"
            variant="ghost"
            icon={<Icon icon={LogOut} size="sm" />}
            isLoading={running === "sign-out"}
            clickAction={async () => {
              const result = await run("sign-out", () => signOut(loadAuth));
              if (result.ok) await refresh();
            }}
          />
        </HStack>
        <HStack gap={3} vAlign="center" wrap="wrap">
          <Button
            label="Add a passkey"
            variant="secondary"
            icon={<Icon icon={FingerprintPattern} size="sm" />}
            isLoading={running === "passkey"}
            clickAction={async () => {
              const result = await run("passkey", () => addPasskey(loadAuth));
              setPasskeyAdded(result.ok);
            }}
          />
          <Text type="supporting" color="secondary">
            {passkeyAdded
              ? "Passkey added. Use it to sign in on this device."
              : "Sign in with this device next time, without GitHub or Google."}
          </Text>
        </HStack>
        {error ? <Banner status="error" title="That did not work" description={error.message} /> : null}
      </VStack>
    </Card>
  );
}

/**
 * The account page: sign in with GitHub, Google or a passkey; once signed in, sign out, add a
 * passkey and manage API keys. `signInError` is the code Better Auth puts in the address after a
 * social sign-in fails.
 */
export function AccountPage({ signInError }: { signInError: string | undefined }) {
  const session = useSession();
  return (
    <PageColumn gap={6} paddingBlock={10}>
      <span className="mx-auto flex w-full flex-col gap-6" style={{ maxWidth: PROSE_WIDTH }}>
        <Heading level={1}>Account</Heading>
        {session.isPending ? (
          <VStack gap={3}>
            <Skeleton width="100%" height={120} />
            <Skeleton width="100%" height={200} index={1} />
          </VStack>
        ) : session.isError ? (
          <Banner
            status="error"
            title="Your account could not be loaded"
            description={toApiError(session.error).message}
            endContent={<Button label="Try again" size="sm" variant="ghost" onClick={() => void session.refetch()} />}
          />
        ) : session.data ? (
          <>
            <Profile user={session.data} />
            <ApiKeysCard />
            <CustomNodesCard userId={session.data.id} />
          </>
        ) : (
          <SignIn signInError={signInError} />
        )}
      </span>
    </PageColumn>
  );
}
