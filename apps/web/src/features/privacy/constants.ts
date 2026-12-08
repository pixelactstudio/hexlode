/** When the privacy page last changed in substance. Update it with the page. */
export const PRIVACY_UPDATED = "9 December 2026";

/** Everything Hexlode keeps in the browser, for the privacy page. */
export const STORED_IN_BROWSER = [
  {
    label: "Run files",
    description:
      "While a run is active, items and step results are kept in your browser's private file storage. Run files are deleted after delivery, when a new run starts and on your next visit. Step results are kept up to the size you set, then the oldest are deleted.",
  },
  {
    label: "Saved pipelines and settings",
    description: "Only when you click Save or change a setting.",
  },
  {
    label: "The pipeline open in the Studio",
    description:
      "Its nodes, settings and name, so a reload does not lose your work, kept for that tab only. Unsaved changes are also kept for a day, so a new tab can offer them back. Never your images.",
  },
  {
    label: "Your colour mode",
    description: "Dark, light or system, once you pick one in the top bar.",
  },
  {
    label: "A copy of the app",
    description:
      "Hexlode's own pages, scripts, styles, fonts and image codecs, saved after your first visit so the app opens and runs without a connection. Never your images. Each new version of Hexlode replaces it.",
  },
  {
    label: "Photos shared to the app",
    description:
      "On Android, photos you share to the installed app wait here until Strip metadata opens them, then they are deleted.",
  },
] as const;

/** What a Hexlode API keeps or receives, when this site is connected to one, for the privacy page. */
export const WITH_THE_API = [
  {
    label: "Your account",
    description:
      "Signing in is optional. The API keeps the name, email address and picture your sign-in provider shares, so you can publish and manage keys. Each sign-in keeps the IP address and browser it came from until you sign out or it expires after 30 days.",
  },
  {
    label: "Request counts",
    description:
      "To limit how often one caller can use it, the API counts requests by IP address, account and API key. The counts are deleted within two hours, and daily Describe counts after a day.",
  },
  {
    label: "The Hub",
    description:
      "Stores what you publish, pipelines and custom nodes, with your name. Anyone can find public ones; unlisted ones open only from their link.",
  },
  {
    label: "API keys",
    description: "Stored hashed. The full key is shown once, when you create it.",
  },
  {
    label: "Describe",
    description:
      "Sends your description and the pipeline on the canvas to the API, which asks Anthropic's Claude to compose a pipeline. Your images are not sent.",
  },
  {
    label: "Server runs",
    description:
      "Where the server offers them, runs on the server process the files you upload and keep nothing after the response.",
  },
] as const;
