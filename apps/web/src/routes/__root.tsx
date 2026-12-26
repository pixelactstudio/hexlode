import { LinkProvider } from "@astryxdesign/core/Link";
import { Theme } from "@astryxdesign/core/theme";
import { createRootRoute, HeadContent, Scripts } from "@tanstack/react-router";

import { NotFoundPage } from "#/features/app-shell/not-found-page";
import { SiteFrame } from "#/features/app-shell/site-frame";
import { EARLY_DROP_SCRIPT } from "#/features/image-input/early-drop";
import { rootHead } from "#/features/seo/head";
import { COLOUR_MODE_SCRIPT } from "#/features/theme/colour-mode";
import { useColourMode } from "#/features/theme/use-colour-mode";
import { DEFAULT_COLOUR_MODE } from "#/features/theme/constants";
import { hexlodeTheme } from "#/features/theme/hexlode";
import { publicConfig } from "#/features/usage/public-config";
import { RouterLink } from "#/lib/router-link";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
  head: () => {
    const seo = rootHead({ environment: publicConfig.environment });
    return {
      meta: [{ charSet: "utf-8" }, { name: "viewport", content: "width=device-width, initial-scale=1" }, ...seo.meta],
      links: [{ rel: "stylesheet", href: appCss }, ...seo.links],
    };
  },
  shellComponent: RootDocument,
  notFoundComponent: NotFoundPage,
});

function RootDocument({ children }: { children: React.ReactNode }) {
  const mode = useColourMode();
  return (
    // The inline script sets the colour mode before paint, so the attribute can differ from the
    // prerendered default.
    <html lang="en" data-astryx-theme="hexlode" data-colour-mode={DEFAULT_COLOUR_MODE} suppressHydrationWarning>
      <head>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed script from our own constants, needed before the first paint. */}
        <script dangerouslySetInnerHTML={{ __html: COLOUR_MODE_SCRIPT }} />
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed script from our own constants, needed before the app's scripts. */}
        <script dangerouslySetInnerHTML={{ __html: EARLY_DROP_SCRIPT }} />
        <HeadContent />
      </head>
      <body>
        <Theme theme={hexlodeTheme} mode={mode}>
          <LinkProvider component={RouterLink}>
            <SiteFrame>{children}</SiteFrame>
          </LinkProvider>
        </Theme>
        <Scripts />
      </body>
    </html>
  );
}
