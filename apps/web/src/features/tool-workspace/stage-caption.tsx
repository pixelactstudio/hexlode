import { Button } from "@astryxdesign/core/Button";
import { IconButton } from "@astryxdesign/core/IconButton";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Spinner } from "@astryxdesign/core/Spinner";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Minus, Plus } from "lucide-react";
import type { ReactNode } from "react";

import { formatZoom } from "#/features/studio/viewer-math";
import type { ViewerState, ViewerStore } from "#/features/studio/viewer-store";
import type { CaptionFact } from "#/features/tool-workspace/caption";

const TONES = { smaller: "text-green-vivid", larger: "text-orange-vivid" };

/** Zoom out, in, fit and actual pixels. */
export function ZoomControls({ viewer, state }: { viewer: ViewerStore; state: ViewerState }) {
  return (
    <HStack gap={1} vAlign="center">
      <IconButton
        label="Zoom out"
        tooltip="Zoom out"
        icon={<Minus size={16} />}
        variant="ghost"
        size="sm"
        onClick={() => viewer.zoomStep(-1)}
      />
      <span className="w-10 text-center">
        <Text type="supporting" hasTabularNumbers>
          {formatZoom(state.view.zoom)}
        </Text>
      </span>
      <IconButton
        label="Zoom in"
        tooltip="Zoom in"
        icon={<Plus size={16} />}
        variant="ghost"
        size="sm"
        onClick={() => viewer.zoomStep(1)}
      />
      <Button label="Fit" size="sm" variant={state.fitted ? "secondary" : "ghost"} onClick={() => viewer.fit()} />
      <Button
        label="100%"
        tooltip="Actual pixels"
        size="sm"
        variant={!state.fitted && state.view.zoom === 1 ? "secondary" : "ghost"}
        onClick={() => viewer.actualSize()}
      />
    </HStack>
  );
}

/** Shows the original or the result, for images a split cannot compare. */
export function SideSwitch({
  side,
  onChange,
}: {
  side: "before" | "after";
  onChange: (side: "before" | "after") => void;
}) {
  return (
    <SegmentedControl
      label="Which image to show"
      size="sm"
      value={side}
      onChange={(value) => onChange(value === "before" ? "before" : "after")}
    >
      <SegmentedControlItem value="before" label="Before" />
      <SegmentedControlItem value="after" label="After" />
    </SegmentedControl>
  );
}

/** The line under the stage: the image's name, its facts before and after, and the view's controls. */
export function StageCaption({
  name,
  facts,
  note,
  isWorking,
  controls,
}: {
  name: string;
  facts: CaptionFact[];
  note?: string;
  isWorking: boolean;
  controls?: ReactNode;
}) {
  return (
    <div className="border-border flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t px-4 py-3">
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
        <div role="group" aria-label="Before and after" className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
          {facts.map((fact, index) => (
            <span key={fact.id} className="inline-flex items-baseline gap-2">
              <Text
                type={index === 0 ? "large" : "supporting"}
                weight={index === 0 ? "semibold" : undefined}
                hasTabularNumbers
              >
                {fact.text}
              </Text>
              {fact.change ? (
                <span className={fact.tone ? TONES[fact.tone] : "text-secondary"}>
                  <Text type={index === 0 ? "large" : "supporting"} color="inherit" weight="semibold" hasTabularNumbers>
                    {fact.change}
                  </Text>
                </span>
              ) : null}
            </span>
          ))}
          {isWorking ? <Spinner size="sm" shade="subtle" aria-label="Updating the preview" /> : null}
        </div>
        <Text type="supporting" maxLines={1}>
          {note ? `${name} · ${note}` : name}
        </Text>
      </div>
      {controls}
    </div>
  );
}
