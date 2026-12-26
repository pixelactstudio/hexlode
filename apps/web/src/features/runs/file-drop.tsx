import { Button } from "@astryxdesign/core/Button";
import { FileInput } from "@astryxdesign/core/FileInput";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { FolderOpen, ImagePlus } from "lucide-react";
import { type RefObject, useEffect, useRef } from "react";

import {
  canPickFolder,
  droppedFiles,
  filesFromInput,
  type LocalInputFile,
  pickFolderFiles,
  takeEarlyFolderDrop,
} from "#/features/image-input/folder";

const AREA = {
  md: "block",
  fill: "flex min-h-56 flex-1 flex-col [&>*]:flex-1 [&_.astryx-field>div]:flex-1 [&_.astryx-file-input.dropzone]:flex-1",
};

/**
 * HEIC is listed by type as well as extension: iPhones hand a page its HEIC photos unconverted
 * only when it names the type.
 */
export const IMAGE_ACCEPT = "image/*,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.avif,.jxl,.qoi,.heic,.heif";

type OnFiles = (files: LocalInputFile[]) => void;

/** Asks for a folder, through the hidden input where the browser has no folder picker. */
async function addFolder(input: RefObject<HTMLInputElement | null>, onFiles: OnFiles) {
  if (!canPickFolder()) {
    input.current?.click();
    return;
  }
  try {
    onFiles(await pickFolderFiles());
  } catch (reason) {
    if (reason instanceof DOMException && reason.name === "AbortError") return;
    throw reason;
  }
}

function FolderInput({ ref, onFiles }: { ref: RefObject<HTMLInputElement | null>; onFiles: OnFiles }) {
  return (
    <input
      ref={ref}
      type="file"
      hidden
      multiple
      {...{ webkitdirectory: "" }}
      onChange={(event) => {
        if (event.target.files) onFiles(filesFromInput(event.target.files));
        event.target.value = "";
      }}
    />
  );
}

/** A drop area for images plus a folder picker. Files are handed on, never kept here. */
export function FileDrop({
  onFiles,
  isDisabled,
  description = "JPEG, PNG, WebP, AVIF, JPEG XL, QOI or HEIC",
  size,
}: {
  onFiles: OnFiles;
  isDisabled?: boolean;
  description?: string;
  /** 'fill' takes the room of a tool page's stage, and 'md' fits the Studio inspector. */
  size: "fill" | "md";
}) {
  const folderInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  // The input is in the built HTML, so it can hold files chosen or dropped before React listened.
  // They are taken as if just chosen, which also clears the input.
  useEffect(() => {
    const input = imageInput.current;
    if (input?.files?.length) input.dispatchEvent(new Event("change", { bubbles: true }));
    void takeEarlyFolderDrop()?.then(onFiles);
  }, [onFiles]);
  return (
    <span className={`flex flex-col gap-2 ${size === "fill" ? "min-h-0 flex-1" : ""}`}>
      <span
        className={AREA[size]}
        // The drop area would take only the files of a folder's name and show one refusal.
        onDropCapture={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          event.stopPropagation();
          if (!isDisabled) void droppedFiles(event.dataTransfer).then(onFiles);
          // The area stays highlighted until it hears the drag leave, and it never hears this drop.
          event.target.dispatchEvent(new DragEvent("dragleave", { bubbles: true }));
        }}
      >
        <FileInput
          ref={imageInput}
          label="Images"
          isLabelHidden
          mode="dropzone"
          isMultiple
          accept={IMAGE_ACCEPT}
          value={[]}
          isDisabled={isDisabled}
          placeholder="Drop images here or choose files"
          onChange={(files) => {
            const list = Array.isArray(files) ? files : files ? [files] : [];
            onFiles(list.map((file) => ({ file, relativePath: file.name })));
          }}
        />
      </span>
      <HStack gap={2} vAlign="center" hAlign="between" wrap="wrap">
        <Text type="supporting">{description}</Text>
        <Button
          label="Add a folder"
          size="sm"
          variant="ghost"
          icon={<Icon icon={FolderOpen} size="sm" />}
          onClick={() => void addFolder(folderInput, onFiles)}
          isDisabled={isDisabled}
        />
      </HStack>
      <FolderInput ref={folderInput} onFiles={onFiles} />
    </span>
  );
}

/** Buttons that add more images or a folder, for a page that already shows some. */
export function AddImages({ onFiles, isDisabled }: { onFiles: OnFiles; isDisabled?: boolean }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  return (
    <HStack gap={1} vAlign="center">
      <Button
        label="Add images"
        size="sm"
        variant="secondary"
        icon={<Icon icon={ImagePlus} size="sm" />}
        onClick={() => fileInput.current?.click()}
        isDisabled={isDisabled}
      />
      <IconButton
        label="Add a folder"
        tooltip="Add a folder"
        size="sm"
        variant="ghost"
        icon={<FolderOpen size={16} />}
        onClick={() => void addFolder(folderInput, onFiles)}
        isDisabled={isDisabled}
      />
      <input
        ref={fileInput}
        type="file"
        hidden
        multiple
        accept={IMAGE_ACCEPT}
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])].map((file) => ({ file, relativePath: file.name })));
          event.target.value = "";
        }}
      />
      <FolderInput ref={folderInput} onFiles={onFiles} />
    </HStack>
  );
}
