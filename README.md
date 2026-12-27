<div align="center">
  <img src="./apps/web/public/hexlode-mark.svg" alt="" width="64" height="64" />
  <h1>Hexlode</h1>
  <p>Open-source image tools that run in your browser, in your own site and from the command line.</p>
  <p>
    <a href="https://hexlode.damnlabs.com"><strong>hexlode.damnlabs.com</strong></a> ·
    <a href="https://hexlode.damnlabs.com/docs"><strong>Docs</strong></a>
  </p>
</div>

<p align="center">
  <a href="https://github.com/pixelactstudio/hexlode/actions/workflows/ci.yml">
    <img src="https://github.com/pixelactstudio/hexlode/actions/workflows/ci.yml/badge.svg" alt="CI" />
  </a>
  <a href="https://github.com/pixelactstudio/hexlode/actions/workflows/codeql.yml">
    <img src="https://github.com/pixelactstudio/hexlode/actions/workflows/codeql.yml/badge.svg" alt="CodeQL" />
  </a>
  <a href="https://www.npmjs.com/package/@hexlode/sdk">
    <img src="https://img.shields.io/npm/v/@hexlode/sdk?label=%40hexlode%2Fsdk" alt="@hexlode/sdk on npm" />
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="Apache-2.0 license" />
  </a>
</p>

![The Hexlode Studio running a pipeline that turns eight photos into three sets of files](./apps/web/public/screenshots/studio-dark-1200.webp)

Hexlode converts, compresses, resizes, crops and watermarks images. Images can be processed on your
own device, without uploading them. There are no accounts and no database.

You build a pipeline once and save it as a `.hexlode` file or a link. The same pipeline then runs on
the website, in other websites, on folders, on the command line and in CI.

## What you can do with it

- **Tools.** Convert, compress, resize, crop, rotate and strip metadata, plus HEIC to JPG, WebP to
  JPG, JPG to PDF, photo watermarks and logos. They open JPEG, PNG, WebP, AVIF, JPEG XL, QOI and
  HEIC images.
- **Studio.** A node canvas that runs many images through one pipeline, with branches and several
  outputs. A desktop screen is needed.
- **Tool pages.** Pin the settings other people may change and share the pipeline as a simple page.
- **Autopilot.** While its tab is open, it runs new files in a folder through a pipeline and writes
  the results to another folder. Chromium browsers only.
- **[SDK](#sdk).** `@hexlode/sdk` runs a pipeline in your website, on your visitor's device.
- **[Command line](#command-line).** `hexlode` runs the same pipelines with a native engine in Rust.
- **[GitHub Action](./apps/action/README.md).** Runs a pipeline over a repository's images in CI.
- **[MCP server](#mcp-server).** Lets AI agents run pipelines on folders you allow.

## Command line

Each [`hexlode-cli` release](https://github.com/pixelactstudio/hexlode/releases) holds one archive
per system, with its SHA-256 beside it.

| System               | Target                       |
| -------------------- | ---------------------------- |
| Linux, x64           | `x86_64-unknown-linux-musl`  |
| Linux, arm64         | `aarch64-unknown-linux-musl` |
| macOS, Intel         | `x86_64-apple-darwin`        |
| macOS, Apple silicon | `aarch64-apple-darwin`       |
| Windows, x64         | `x86_64-pc-windows-msvc`     |

### Linux and macOS

<!-- x-release-please-start-version -->

```bash
version=0.1.1
target=x86_64-unknown-linux-musl # pick yours from the table
name=hexlode-$version-$target
base=https://github.com/pixelactstudio/hexlode/releases/download/hexlode-cli-v$version

curl -fsSLO "$base/$name.tar.gz"
curl -fsSLO "$base/$name.tar.gz.sha256"
sha256sum --check "$name.tar.gz.sha256" # on macOS: shasum -a 256 --check "$name.tar.gz.sha256"
tar -xzf "$name.tar.gz"
sudo install -m 755 "$name/hexlode" /usr/local/bin/hexlode
hexlode --version
```

<!-- x-release-please-end -->

### Windows

In PowerShell:

<!-- x-release-please-start-version -->

```powershell
$version = "0.1.1"
$name = "hexlode-$version-x86_64-pc-windows-msvc"
$base = "https://github.com/pixelactstudio/hexlode/releases/download/hexlode-cli-v$version"

Invoke-WebRequest "$base/$name.zip" -OutFile "$name.zip"
Invoke-WebRequest "$base/$name.zip.sha256" -OutFile "$name.zip.sha256"
$expected = (Get-Content "$name.zip.sha256").Split(" ")[0]
if ((Get-FileHash "$name.zip").Hash -ne $expected) { throw "Checksum mismatch" }
Expand-Archive "$name.zip" -DestinationPath .
& ".\$name\hexlode.exe" --version
```

<!-- x-release-please-end -->

Then move `hexlode.exe` to a folder on your `PATH`.

The archives also carry a build provenance attestation:
`gh attestation verify <archive> --repo pixelactstudio/hexlode`.

### Use it

Export a `.hexlode` file from the Studio, or copy a pipeline link.

```bash
hexlode run web.hexlode photos/ --output out/   # run a pipeline over a folder
hexlode watch web.hexlode inbox/ --output out/  # run new and changed files as they arrive
hexlode validate web.hexlode                    # check a pipeline without running it
hexlode inspect photo.jpg                       # format, size and metadata
hexlode nodes                                   # list the node types
```

`hexlode` writes only inside the output folder, and keeps existing files unless you pass
`--overwrite`. `hexlode <command> --help` lists every option.

### MCP server

`hexlode mcp` speaks the Model Context Protocol on stdin and stdout. Its tools read and write only
inside the folders you name with `--allow`.

```json
{
  "mcpServers": {
    "hexlode": { "command": "hexlode", "args": ["mcp", "--allow", "/path/to/images"] }
  }
}
```

## SDK

```sh
npm install @hexlode/sdk
```

```js
import { runPipeline } from "@hexlode/sdk";

// The path of a .hexlode file, the file imported as data, a pipeline code or a pipeline link.
const files = await runPipeline(input.files, "/web-photos.hexlode");
```

Importing the package also defines `<hexlode-drop>`, a form field that submits the processed images
instead of the originals:

```html
<hexlode-drop name="photos" multiple pipeline="/web-photos.hexlode"></hexlode-drop>
```

The [SDK readme](./packages/sdk/README.md) covers the CDN build, Vite settings, attributes, events,
styling and Content Security Policy. [The docs](https://hexlode.damnlabs.com/docs)
have a live demo, React examples and guides.

## Self-hosting

The website is static files. Hexlode publishes them behind nginx in one Docker image for x86 and
ARM, with no database:

```bash
docker run -p 3000:3000 ghcr.io/pixelactstudio/hexlode:latest
```

Put a reverse proxy with HTTPS in front: browsers allow the file storage Hexlode processes images in
only on secure pages. Settings are fixed when the site is built, so to change one, copy
`.env.example` to `.env` and run `docker compose up -d --build`. [DEPLOY.md](./DEPLOY.md) covers
them.

## Privacy

The hosted site uses cookieless PostHog analytics and error reports. Hexlode's own events hold
counts, timings, node types, settings and error codes, not images or file names. The
[privacy page](https://hexlode.damnlabs.com/privacy) lists them all. The published Docker image
has no PostHog key, so it sends nothing.

## Repository

| Path          | What it holds                                                           |
| ------------- | ----------------------------------------------------------------------- |
| `apps/web`    | The website: tools, the Studio, tool pages and Autopilot.               |
| `apps/action` | The GitHub Action.                                                      |
| `packages/`   | Shared TypeScript: the pipeline format, the browser engine and the SDK. |
| `crates/`     | The native engine in Rust, its codecs and the `hexlode` command.        |
| `tooling/`    | Shared TypeScript and Vite+ configuration.                              |

- [idea.md](./idea.md): the product. [implementation.md](./implementation.md): the plan and design.
- [CONTEXT.md](./CONTEXT.md): the vocabulary. [docs/adr/](./docs/adr/): the decisions.
- [CONTRIBUTING.md](./CONTRIBUTING.md), [SECURITY.md](./SECURITY.md) and the
  [code of conduct](./CODE_OF_CONDUCT.md).
- [Report a problem](https://github.com/pixelactstudio/hexlode/issues/new/choose).

## License

[Apache License 2.0](./LICENSE). Copyright 2026 Dev Talan. The jSquash codecs keep their own
licences, which the built app serves at `/licenses/jsquash.txt`. The native codecs' licences are
listed in [ADR 0021](./docs/adr/0021-native-codecs.md).

Made by [Damn Labs](https://damnlabs.com), a [Pixelact Studio](https://pixelactstudio.com) product.
