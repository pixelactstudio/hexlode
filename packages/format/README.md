# @hexlode/format

The [Hexlode](https://github.com/pixelactstudio/hexlode) pipeline file format. It reads, checks and
writes pipeline files and pipeline links, in browsers and Node.js. It does not process images: to
run a pipeline, use [`@hexlode/sdk`](https://www.npmjs.com/package/@hexlode/sdk) on a web page or the
`hexlode` command anywhere else.

## Install

```sh
npm install @hexlode/format
```

## Use

```js
import {
  checkPipelineFile,
  exportPipelineFile,
  importPipelineFile,
  pipelineLinkUrl,
  readPipelineLink,
} from "@hexlode/format";

const named = importPipelineFile(text); // { name, pipeline, tool? }; migrates files of older versions
const file = exportPipelineFile(named); // the text of a pipeline file

const link = await pipelineLinkUrl("https://hexlode.damnlabs.com", named);
const again = await readPipelineLink(new URL(link).hash);

const { ok, problems } = checkPipelineFile(text); // everything that is wrong, each with its place
```

A file or link that cannot be read throws a `PipelineFileError`, whose `code` says why, such as
`not_pipeline_file` or `newer_version`.

`NODE_CATALOGUE` describes every node type: its ports, settings schema and defaults. The package also
holds the JSON Schemas of the file and of each node's settings, in `schema/`.

## Licence

Apache-2.0
