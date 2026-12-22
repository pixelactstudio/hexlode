import { Button } from "@astryxdesign/core/Button";
import { FileInput } from "@astryxdesign/core/FileInput";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { FolderOpen } from "lucide-react";
import { useRef } from "react";

import { canPickFolder, filesFromInput, type LocalInputFile, pickFolderFiles } from "#/features/image-input/folder";

const AREA = {
  md: "block",
  slim: "block [&_.astryx-file-input.dropzone]:flex-row [&_.astryx-file-input.dropzone]:py-3",
  hero: "block [&_.astryx-file-input.dropzone]:min-h-44",
  fill: "flex min-h-48 flex-1 flex-col lg:min-h-72 [&>*]:flex-1 [&_.astryx-field>div]:flex-1 [&_.astryx-file-input.dropzone]:flex-1",
};

/**
 * HEIC is listed by type as well as extension: iPhones hand a page its HEIC photos unconverted
 * only when it names the type.
 */
export const IMAGE_ACCEPT = "image/*,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.avif,.jxl,.qoi,.heic,.heif";

/** A drop area for images plus a folder picker. Files are handed on, never kept here. */
export function FileDrop({
  onFiles,
  isDisabled,
  description = "JPEG, PNG, WebP, AVIF, JPEG XL, QOI or HEIC",
  size,
}: {
  onFiles: (files: LocalInputFile[]) => void;
  isDisabled?: boolean;
  description?: string;
  /**
   * 'hero' is the home page's tall area, 'fill' grows to the height of a tool page's panel, 'md'
   * fits the Studio inspector and 'slim' is one line, for a panel that already lists images.
   */
  size: "hero" | "fill" | "md" | "slim";
}) {
  const folderInput = useRef<HTMLInputElement>(null);
  const addFolder = async () => {
    if (!canPickFolder()) {
      folderInput.current?.click();
      return;
    }
    try {
      onFiles(await pickFolderFiles());
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      throw reason;
    }
  };
  const isSlim = size === "slim";
  return (
    <span className={`flex gap-2 ${isSlim ? "items-center" : "flex-col"} ${size === "fill" ? "flex-1" : ""}`}>
      <span className={`${AREA[size]} ${isSlim ? "min-w-0 flex-1" : ""}`}>
        <FileInput
          label="Images"
          isLabelHidden
          mode="dropzone"
          isMultiple
          accept={IMAGE_ACCEPT}
          value={[]}
          isDisabled={isDisabled}
          placeholder={isSlim ? "Add more images" : "Drop images here or choose files"}
          onChange={(files) => {
            const list = Array.isArray(files) ? files : files ? [files] : [];
            onFiles(list.map((file) => ({ file, relativePath: file.name })));
          }}
        />
      </span>
      {isSlim ? (
        <IconButton
          label="Add a folder"
          tooltip="Add a folder"
          variant="ghost"
          icon={<FolderOpen size={16} />}
          onClick={addFolder}
          isDisabled={isDisabled}
        />
      ) : (
        <HStack gap={2} vAlign="center" hAlign="between" wrap="wrap">
          <Text type="supporting">{description}</Text>
          <Button
            label="Add a folder"
            size="sm"
            variant="ghost"
            icon={<Icon icon={FolderOpen} size="sm" />}
            onClick={addFolder}
            isDisabled={isDisabled}
          />
        </HStack>
      )}
      <input
        ref={folderInput}
        type="file"
        hidden
        multiple
        {...{ webkitdirectory: "" }}
        onChange={(event) => {
          if (event.target.files) onFiles(filesFromInput(event.target.files));
          event.target.value = "";
        }}
      />
    </span>
  );
}
