import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { motion } from "motion/react";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { imageTray } from "#/features/image-input/tray";
import { FileDrop } from "#/features/runs/file-drop";
import { formatBytes, formatCount } from "#/lib/format";

/** Thumbnails shown for the images in the tray; the rest are a number. */
const SHOWN = 5;

/** One image in the pile. A format the browser cannot show leaves an empty tile. */
function PiledImage({ file }: { file: File }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    if (image.current) image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <img
      ref={image}
      alt=""
      className="bg-muted ring-card size-16 shrink-0 rounded-md object-cover ring-4 not-first:-ml-6"
    />
  );
}

/**
 * The images step of the home page: a drop area, and once it has images, what is there and what
 * to do next. The images wait in the tray, so the tool or Studio opened next starts with them.
 */
export function HomeImages() {
  const images = useSyncExternalStore(imageTray.subscribe, imageTray.get, imageTray.get);
  const add = (files: Parameters<typeof imageTray.add>[0]) => imageTray.add(files);
  if (images.length === 0) return <FileDrop size="hero" onFiles={add} />;
  const bytes = images.reduce((sum, { file }) => sum + file.size, 0);
  const more = images.length - SHOWN;
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
      {/* As tall as the drop area it replaces, so the tools below stay where they are. */}
      <Card padding={5} className="flex min-h-54 flex-col justify-center">
        <VStack gap={5}>
          <HStack gap={5} vAlign="center" hAlign="between" wrap="wrap">
            <HStack gap={5} vAlign="center" wrap="wrap">
              <span className="flex items-center">
                {images.slice(0, SHOWN).map(({ file, relativePath }) => (
                  <PiledImage key={`${relativePath}:${file.size}:${file.lastModified}`} file={file} />
                ))}
                {more > 0 ? (
                  <span className="pl-3">
                    <Text type="supporting" hasTabularNumbers>{`+${formatCount(more)}`}</Text>
                  </span>
                ) : null}
              </span>
              <VStack gap={0.5}>
                <Text type="large" weight="semibold" hasTabularNumbers>
                  {`${formatCount(images.length)} image${images.length === 1 ? "" : "s"} · ${formatBytes(bytes)}`}
                </Text>
                <Text type="supporting">Pick a tool below. Your images come with you.</Text>
              </VStack>
            </HStack>
            <HStack gap={2} vAlign="center">
              <Button label="Remove all" variant="ghost" onClick={() => imageTray.clear()} />
              {/* The Studio needs a larger screen. */}
              <span className="hidden lg:block">
                <Button label="Use in the Studio" href="/studio" variant="secondary" />
              </span>
            </HStack>
          </HStack>
          <FileDrop size="slim" onFiles={add} />
        </VStack>
      </Card>
    </motion.div>
  );
}
