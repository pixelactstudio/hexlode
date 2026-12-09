import { describe, expect, it } from "vite-plus/test";

import { HUB_PIPELINE_VISIBILITIES as CONTRACT_VISIBILITIES } from "@hexlode/api-contract/constants";
import { HUB_PIPELINE_VISIBILITIES as DATABASE_VISIBILITIES } from "@hexlode/database/enums/hub";

describe("the contract and the database", () => {
  it("agree on pipeline visibilities", () => {
    expect([...CONTRACT_VISIBILITIES]).toEqual([...DATABASE_VISIBILITIES]);
  });
});
