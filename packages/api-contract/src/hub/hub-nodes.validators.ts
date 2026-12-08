import { z } from "@hono/zod-openapi";

import {
  CURSOR_MAX_LENGTH,
  HUB_NODE_DESCRIPTION_MAX_LENGTH,
  HUB_NODE_MANIFEST_MAX_BYTES,
  HUB_NODE_MAX_SETTINGS,
  HUB_NODE_NAME_MAX_LENGTH,
  HUB_NODE_SETTING_TYPES,
  HUB_NODE_VERSION_MAX_LENGTH,
  PAGE_LIMIT_DEFAULT,
  PAGE_LIMIT_MAX,
  PIPELINE_SETTING_KEY_MAX_LENGTH,
  PIPELINE_TOOL_LABEL_MAX_LENGTH,
  SEARCH_QUERY_MAX_LENGTH,
  SHA256_HEX_PATTERN,
} from "../constants";

export const Sha256Schema = z
  .string()
  .regex(SHA256_HEX_PATTERN)
  .openapi({ description: "Lower-case hex SHA-256 of the WebAssembly module.", example: "0".repeat(64) });

export const HubNodeParamsSchema = z
  .object({ sha256: Sha256Schema.openapi({ param: { name: "sha256", in: "path" } }) })
  .strict();

export const HubNodeListQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(SEARCH_QUERY_MAX_LENGTH).optional(),
    cursor: z.string().min(1).max(CURSOR_MAX_LENGTH).optional(),
    limit: z.coerce.number().int().min(1).max(PAGE_LIMIT_MAX).default(PAGE_LIMIT_DEFAULT),
  })
  .strict();

const settingLabelSchema = z.string().trim().min(1).max(PIPELINE_TOOL_LABEL_MAX_LENGTH);
const optionValueSchema = z.string().min(1).max(PIPELINE_TOOL_LABEL_MAX_LENGTH);

export const HubNodeSettingSchema = z
  .object({
    key: z
      .string()
      .min(1)
      .max(PIPELINE_SETTING_KEY_MAX_LENGTH)
      .regex(/^[a-zA-Z][a-zA-Z0-9]*$/),
    type: z.enum(HUB_NODE_SETTING_TYPES),
    label: settingLabelSchema,
    default: z.union([z.number().finite(), z.boolean(), z.string().max(PIPELINE_TOOL_LABEL_MAX_LENGTH)]),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    step: z.number().finite().positive().optional(),
    options: z.array(optionValueSchema).min(1).max(32).optional(),
  })
  .strict()
  .openapi("HubNodeSetting");

/**
 * What the author says the module does. The API stores it as sent and marks it unverified: nothing
 * yet loads the module to check its exports against these settings.
 */
export const HubNodeManifestSchema = z
  .object({
    name: z.string().trim().min(1).max(HUB_NODE_NAME_MAX_LENGTH),
    version: z
      .string()
      .min(1)
      .max(HUB_NODE_VERSION_MAX_LENGTH)
      .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/),
    description: z.string().trim().max(HUB_NODE_DESCRIPTION_MAX_LENGTH).default(""),
    settings: z.array(HubNodeSettingSchema).max(HUB_NODE_MAX_SETTINGS),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    const keys = new Set<string>();
    manifest.settings.forEach((setting, index) => {
      if (keys.has(setting.key)) {
        ctx.addIssue({ code: "custom", path: ["settings", index, "key"], message: "Setting keys must be unique" });
      }
      keys.add(setting.key);
    });
  })
  .openapi("HubNodeManifest");

const fileSchema = z
  .custom<File>((value) => value instanceof File, { message: "Expected a file" })
  .openapi({ type: "string", format: "binary" });

export const UploadHubNodeFormSchema = z
  .object({
    module: fileSchema.openapi({ description: "The WebAssembly module, at most 4 MB." }),
    manifest: z
      .string()
      .min(2)
      .max(HUB_NODE_MANIFEST_MAX_BYTES)
      .openapi({ description: "The manifest as a JSON string; see `HubNodeManifest`." }),
  })
  .strict()
  .openapi("UploadHubNodeForm");

export type HubNodeListQuery = z.infer<typeof HubNodeListQuerySchema>;
export type HubNodeManifest = z.infer<typeof HubNodeManifestSchema>;
export type UploadHubNodeForm = z.infer<typeof UploadHubNodeFormSchema>;
