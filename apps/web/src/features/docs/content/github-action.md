## Steps

1. Build the pipeline in the [Studio](/studio), download its `.hexlode` file and commit it to your repository as `web.hexlode`.
2. Add a workflow, such as `.github/workflows/images.yml`:

```yaml
name: Images

on:
  push:
    paths: ["images/**", "web.hexlode"]

permissions:
  contents: read

jobs:
  optimise:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v7

      - uses: pixelactstudio/hexlode/apps/action@<commit-sha>
        with:
          pipeline: web.hexlode
          inputs: |
            images/**/*.jpg
            images/**/*.png
          output: dist/images

      - uses: actions/upload-artifact@v7
        with:
          name: images
          path: dist/images
```

3. Replace `<commit-sha>` with the full commit SHA of an `action-v1` release from the [releases page](https://github.com/pixelactstudio/hexlode/releases).

## What to expect

The action downloads `hexlode`, checks it, runs the pipeline and writes the results to `dist/images`, which the last step keeps as an artifact. The step fails when the run does not end cleanly. The [action readme](https://github.com/pixelactstudio/hexlode/tree/main/apps/action#readme) lists every input and output.
