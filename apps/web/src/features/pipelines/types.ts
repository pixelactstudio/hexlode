import type { NamedPipeline } from "@hexlode/format";

export interface SavedPipeline extends NamedPipeline {
  id: string;
  createdAt: number;
  updatedAt: number;
  /** How many times the pipeline has run, counted in this browser. */
  runs?: number;
}

export interface Template extends NamedPipeline {
  id: string;
  description: string;
}
