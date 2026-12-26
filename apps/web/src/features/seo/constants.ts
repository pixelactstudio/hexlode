import type { SeoPage, SeoPageDefinition } from "#/features/seo/types";

export const SITE_NAME = "Hexlode";

/**
 * The production address. Canonical links, share cards and the sitemap always point here, so
 * staging and local copies never compete with it in search results.
 */
export const SITE_URL = "https://hexlode.damnlabs.com";

/** Between a page's title and the site name, as in `Convert images | Hexlode`. */
export const TITLE_SEPARATOR = " | ";

/** The browser and link preview colour: the dark page tone. */
export const THEME_COLOUR = "#0a0a0a";

/** The brand red from the logomark, for share cards and icons. */
export const BRAND_RED = "#ff1616";

/** Open Graph's recommended share card size, which X, Discord, Slack and LinkedIn all crop well. */
export const SHARE_CARD = { width: 1200, height: 630 } as const;

/** Where the generated share cards are served from: `/og/<page>.png`. */
export const SHARE_CARD_DIRECTORY = "/og";

/** The icon sizes `pnpm seo:build` renders from the logomark, served from `/icons/`. */
export const ICON_SIZES = { apple: 180, small: 192, large: 512 } as const;

/** The organisation that publishes Hexlode, for structured data. */
export const PUBLISHER = { name: "Damn Labs", url: "https://damnlabs.com" } as const;

/**
 * The searches Hexlode aims to rank for. Page titles, descriptions and headings use these words;
 * search engines ignore a keywords meta tag, so this list only feeds structured data.
 */
export const KEYWORDS = [
  "batch image converter",
  "bulk image compressor",
  "batch resize images",
  "convert images to WebP",
  "AVIF converter",
  "JPEG XL converter",
  "compress images to 200 KB",
  "remove EXIF data",
  "remove GPS location from photos",
  "HEIC to JPG",
  "WebP to JPG",
  "JPG to PDF",
  "watermark photos in bulk",
  "add logo to photos",
  "crop images to 1:1",
  "image pipeline",
  "node-based image editor",
  "image converter without upload",
  "browser image processing",
] as const;

const TOOL_FREQUENCY = { changeFrequency: "monthly", priority: 0.9 } as const;
const GUIDE = { changeFrequency: "monthly", priority: 0.6 } as const;

/** Every page search engines may list, in sitemap order. */
export const SEO_PAGES: Record<SeoPage, SeoPageDefinition> = {
  home: {
    path: "/",
    title: "Hexlode | Batch image converter, compressor and resizer",
    description:
      "Batch convert, compress, resize and crop images, and strip EXIF data, right in your browser. Free and open source, and it can run on your device without uploading.",
    card: {
      eyebrow: "Free and open source",
      title: "Batch image editing,",
      accent: "right in your browser.",
      body: "Convert, compress, resize, crop and clean up hundreds of images at once.",
      chips: ["WebP", "AVIF", "JPEG XL", "PNG", "JPEG", "QOI"],
      art: "studio",
    },
    changeFrequency: "weekly",
    priority: 1,
  },
  studio: {
    path: "/studio",
    title: "Studio: node-based batch image pipelines",
    description:
      "Build reusable image pipelines from nodes: resize, crop, convert, compress and rename hundreds of images in one run. Free, open source and in your browser.",
    card: {
      eyebrow: "Studio",
      title: "Image pipelines",
      accent: "you can run again.",
      body: "Connect nodes, preview every step on a sample, then run the whole batch.",
      chips: ["Templates", "Live previews", "Batch runs", "Reusable"],
      art: "studio",
    },
    changeFrequency: "weekly",
    priority: 0.9,
  },
  convert: {
    path: "/convert",
    title: "Convert images to WebP, AVIF, JPEG XL or PNG",
    description:
      "Convert JPEG, PNG, WebP, AVIF, JPEG XL, QOI and HEIC images in bulk, with each encoder's real quality settings. Free, in your browser, with no upload needed.",
    card: {
      eyebrow: "Quick tool",
      title: "Convert images",
      accent: "to any modern format.",
      body: "Batch convert with each encoder's real quality and lossless settings.",
      chips: ["JPEG", "PNG", "WebP", "AVIF", "JPEG XL", "QOI"],
      art: "icon",
    },
    ...TOOL_FREQUENCY,
  },
  compress: {
    path: "/compress",
    title: "Compress images in bulk, to a target size",
    description:
      "Make JPEG, PNG, WebP and AVIF images smaller in bulk, by quality or to a target size such as 200 KB. Free, in your browser, with no upload needed.",
    card: {
      eyebrow: "Quick tool",
      title: "Compress images",
      accent: "to the size you need.",
      body: "Set a quality, or a target such as 200 KB, and compress a whole batch.",
      chips: ["Target size", "Quality", "JPEG", "WebP", "AVIF", "PNG"],
      art: "icon",
    },
    ...TOOL_FREQUENCY,
  },
  resize: {
    path: "/resize",
    title: "Resize images in bulk by width, height or percent",
    description:
      "Resize many images at once by width, height, percent or longest edge, with fit, fill or exact modes and Lanczos resampling. Free, with no upload needed.",
    card: {
      eyebrow: "Quick tool",
      title: "Resize images",
      accent: "hundreds at a time.",
      body: "By width, height, percent or longest edge, with sharp Lanczos resampling.",
      chips: ["Longest edge", "Width", "Height", "Percent", "Fit", "Fill"],
      art: "icon",
    },
    ...TOOL_FREQUENCY,
  },
  crop: {
    path: "/crop",
    title: "Crop images to 1:1, 4:5 or 16:9 in bulk",
    description:
      "Crop many images at once to 1:1, 4:5, 16:9 or a custom aspect ratio, from the centre or an edge. Free, in your browser, with no upload needed.",
    card: {
      eyebrow: "Quick tool",
      title: "Crop images",
      accent: "to any aspect ratio.",
      body: "Square thumbnails, portrait posts or widescreen banners, in one run.",
      chips: ["1:1", "4:5", "3:2", "16:9", "9:16", "Custom"],
      art: "icon",
    },
    ...TOOL_FREQUENCY,
  },
  rotate: {
    path: "/rotate",
    title: "Rotate, flip and auto-orient photos in bulk",
    description:
      "Turn photos upright from their EXIF orientation, rotate them by quarter turns or flip them, many at once. Free, in your browser, with no upload needed.",
    card: {
      eyebrow: "Quick tool",
      title: "Rotate and flip",
      accent: "a whole batch of photos.",
      body: "Turn photos upright from their camera orientation, or rotate and flip them.",
      chips: ["Auto-orient", "90°", "180°", "270°", "Flip"],
      art: "icon",
    },
    ...TOOL_FREQUENCY,
  },
  "strip-metadata": {
    path: "/strip-metadata",
    title: "Remove EXIF and GPS data from photos",
    description:
      "Remove EXIF, GPS location and camera data from photos in bulk, without re-encoding them. Keep copyright if you want. Free, with no upload needed.",
    card: {
      eyebrow: "Quick tool",
      title: "Remove EXIF data",
      accent: "and GPS location.",
      body: "Strip hidden metadata from many photos at once, without re-encoding.",
      chips: ["All metadata", "Location only", "Keep copyright", "No re-encoding"],
      art: "icon",
    },
    ...TOOL_FREQUENCY,
  },
  "heic-to-jpg": {
    path: "/tools/heic-to-jpg",
    title: "Convert HEIC to JPG in bulk",
    description:
      "Convert iPhone HEIC photos to JPG, many at once, upright and with their date and camera details kept. Free, in your browser, with no upload needed.",
    card: {
      eyebrow: "Ready-made tool",
      title: "HEIC to JPG",
      accent: "for iPhone photos.",
      body: "Turn a whole batch of HEIC photos into JPEG files every app accepts.",
      chips: ["HEIC", "HEIF", "JPG", "Upright", "Batch"],
      art: "icon",
    },
    ...TOOL_FREQUENCY,
  },
  "webp-to-jpg": {
    path: "/tools/webp-to-jpg",
    title: "Convert WebP to JPG in bulk",
    description:
      "Convert WebP images to JPG files that every app opens, many at once, with transparent areas made white instead of black. Free, with no upload needed.",
    card: {
      eyebrow: "Ready-made tool",
      title: "WebP to JPG",
      accent: "for every app.",
      body: "Turn images saved from the web into JPEG files, with transparency made white.",
      chips: ["WebP", "JPG", "White background", "Batch"],
      art: "icon",
    },
    ...TOOL_FREQUENCY,
  },
  "jpg-to-pdf": {
    path: "/tools/jpg-to-pdf",
    title: "JPG to PDF: combine images into one PDF",
    description:
      "Combine JPG, PNG and other images into one PDF, one page each, turned upright, on A4, Letter or the image size. Free, in your browser, with no upload needed.",
    card: {
      eyebrow: "Ready-made tool",
      title: "JPG to PDF",
      accent: "one page per image.",
      body: "Combine photos of documents and receipts into a single PDF.",
      chips: ["JPG", "PNG", "A4", "Letter", "One PDF"],
      art: "icon",
    },
    ...TOOL_FREQUENCY,
  },
  "watermark-photos": {
    path: "/tools/watermark-photos",
    title: "Watermark photos in bulk with your name",
    description:
      "Add a text watermark such as your name or copyright to many photos at once, in a corner or tiled across, keeping each format. Free, with no upload needed.",
    card: {
      eyebrow: "Ready-made tool",
      title: "Watermark photos",
      accent: "a whole shoot at once.",
      body: "Your name or copyright on every photo, in a corner or tiled across.",
      chips: ["Text", "Corner", "Tiled", "Opacity", "Batch"],
      art: "icon",
    },
    ...TOOL_FREQUENCY,
  },
  "add-logo-to-photos": {
    path: "/tools/add-logo-to-photos",
    title: "Add your logo to photos in bulk",
    description:
      "Place your PNG or SVG logo on many photos at once, at the same corner, size and opacity, keeping each format. Free, in your browser, with no upload needed.",
    card: {
      eyebrow: "Ready-made tool",
      title: "Add your logo",
      accent: "to every photo.",
      body: "Same corner, size and opacity on a whole batch of photos.",
      chips: ["PNG logo", "SVG logo", "Corner", "Opacity", "Batch"],
      art: "icon",
    },
    ...TOOL_FREQUENCY,
  },
  "docs-sdk": {
    path: "/docs/sdk",
    title: "SDK: run image pipelines in your website",
    description:
      "Add @hexlode/sdk to a website to resize, convert and clean images in the visitor’s browser before a form uploads them, or call it from your own code.",
    card: {
      eyebrow: "Docs",
      title: "The Hexlode SDK",
      accent: "for your website.",
      body: "A drop zone for your forms, or one function call.",
      chips: ["hexlode-drop", "runPipeline", "React", "CDN"],
      art: "icon",
    },
    ...GUIDE,
  },
  guides: {
    path: "/guides",
    title: "Guides to batch image processing",
    description:
      "Short guides: compress a folder, build a pipeline, process images before upload, and run pipelines in CI, from the command line or with an AI agent.",
    card: {
      eyebrow: "Guides",
      title: "Get one job done,",
      accent: "step by step.",
      body: "Short guides for the website, the SDK, CI, the command line and agents.",
      chips: ["Website", "SDK", "CI", "CLI", "MCP"],
      art: "icon",
    },
    ...GUIDE,
  },
  "guide-compress-a-folder": {
    path: "/guides/compress-a-folder",
    title: "Compress a folder of photos to a target size",
    description:
      "Compress every photo in a folder to fit a size such as 200 KB, in your browser: the steps, what to choose and what happens when an image cannot fit.",
    card: {
      eyebrow: "Guide",
      title: "Compress a folder",
      accent: "to a target size.",
      body: "Every photo under 200 KB, in one run.",
      chips: ["Folder", "200 KB", "WebP", "JPEG"],
      art: "icon",
    },
    ...GUIDE,
  },
  "guide-build-a-pipeline": {
    path: "/guides/build-a-pipeline",
    title: "Build an image pipeline and reuse it",
    description:
      "Build a batch image pipeline in the Studio from nodes, save it in your browser or as a .hexlode file, share it as a link and run it again later.",
    card: {
      eyebrow: "Guide",
      title: "Build a pipeline",
      accent: "and run it again.",
      body: "Connect steps once, then save, share and reuse them.",
      chips: ["Studio", "Save", "Share"],
      art: "icon",
    },
    ...GUIDE,
  },
  "guide-process-before-upload": {
    path: "/guides/process-before-upload",
    title: "Process images in your website before upload",
    description:
      "Put a drop zone in your form that resizes, converts and strips images in the visitor’s browser, so your server receives only the processed files.",
    card: {
      eyebrow: "Guide",
      title: "Process images",
      accent: "before upload.",
      body: "Your form sends the processed files, not the originals.",
      chips: ["SDK", "Forms", "No build step"],
      art: "icon",
    },
    ...GUIDE,
  },
  "guide-github-action": {
    path: "/guides/github-action",
    title: "Optimize images in CI with GitHub Actions",
    description:
      "Run a Hexlode pipeline over a repository’s images on every push with the GitHub Action, and keep the results as a build artifact.",
    card: {
      eyebrow: "Guide",
      title: "Images in CI",
      accent: "with GitHub Actions.",
      body: "The same pipeline, on every push.",
      chips: ["GitHub Action", "YAML", "Artifacts"],
      art: "icon",
    },
    ...GUIDE,
  },
  "guide-command-line": {
    path: "/guides/command-line",
    title: "Batch process images from the command line",
    description:
      "Run a Hexlode pipeline over a folder with the hexlode command, or watch a folder and process new and changed images as they arrive.",
    card: {
      eyebrow: "Guide",
      title: "The command line",
      accent: "and watched folders.",
      body: "Run a pipeline over a folder, or watch one.",
      chips: ["run", "watch", "validate"],
      art: "icon",
    },
    ...GUIDE,
  },
  "guide-ai-agent": {
    path: "/guides/ai-agent",
    title: "Let an AI agent process images with MCP",
    description:
      "Connect an AI agent to the Hexlode MCP server so it can build and run image pipelines on your machine, only inside the folders you allow.",
    card: {
      eyebrow: "Guide",
      title: "Image tools",
      accent: "for AI agents.",
      body: "An MCP server that works inside folders you allow.",
      chips: ["MCP", "run_pipeline", "--allow"],
      art: "icon",
    },
    ...GUIDE,
  },
  privacy: {
    path: "/privacy",
    title: "Privacy",
    description:
      "How Hexlode handles your images and data: what it keeps in your browser, what it measures without cookies, and what error reports contain.",
    card: {
      eyebrow: "Privacy",
      title: "Your images,",
      accent: "on your device.",
      body: "What Hexlode keeps in your browser and what it measures, in plain words.",
      chips: ["No cookies", "Anonymous analytics", "Open source"],
      art: "icon",
    },
    changeFrequency: "yearly",
    priority: 0.3,
  },
};
