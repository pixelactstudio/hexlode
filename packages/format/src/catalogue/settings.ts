import { z } from "zod";

import { HEX_COLOUR } from "../constants";

/** A `#rrggbb` or `#rrggbbaa` colour setting, kept in lowercase. */
export const colour = (value: string) =>
  z
    .string()
    .regex(HEX_COLOUR)
    .transform((hex) => hex.toLowerCase())
    .default(value);
