## Steps

1. Download `hexlode` for your system and check it, as the [readme](https://github.com/pixelactstudio/hexlode#command-line) shows.
2. Build the pipeline in the [Studio](/studio) and download its file, here `web.hexlode`.
3. Check it, then run it over a folder:

```bash
hexlode validate web.hexlode --native
hexlode run web.hexlode photos/ --output out/
```

4. Watch a folder and run new and changed images as they arrive:

```bash
hexlode watch web.hexlode inbox/ --output out/ --state done.json
```

## What to expect

`hexlode` writes only inside the output folder and keeps existing files unless you pass `--overwrite`. A watch waits until a file stops changing before it runs it, and runs until you press Ctrl+C. With `--state`, a later watch skips files already done; add `--existing` to run files that were in the folder before it started. `hexlode watch --help` lists every option.
