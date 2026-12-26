## Steps

1. Install `hexlode`, as the [readme](https://github.com/pixelactstudio/hexlode#command-line) shows.
2. Add it to your agent's MCP servers, naming the folders it may use:

```json
{
  "mcpServers": {
    "hexlode": { "command": "hexlode", "args": ["mcp", "--allow", "/path/to/images"] }
  }
}
```

3. Restart the agent and ask, for example: "Resize the photos in /path/to/images/raw to 1600 pixels wide, convert them to WebP and save them in /path/to/images/web."

## What to expect

The agent gets four tools: `list_nodes`, `validate_pipeline`, `run_pipeline` and `inspect_image`. It writes a pipeline and runs it on your machine. The tools read and write only inside the folders you name with `--allow`. Your agent still sends what you and the tools tell it, such as file names, to its model provider.
