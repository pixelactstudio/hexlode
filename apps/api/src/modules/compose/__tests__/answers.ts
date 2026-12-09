import type { ComposeAnswer } from "../compose-answer";

/** A model answer for the job most people describe: shrink, convert to WebP, zip. */
export function validAnswer(overrides: Partial<ComposeAnswer> = {}): ComposeAnswer {
  return {
    name: "Web-ready WebP",
    summary: "Resizes to 1600 pixels on the longest edge, converts to WebP and zips the results.",
    nodes: [
      { id: "files", type: "files", settings: "{}" },
      { id: "resize", type: "resize", settings: '{"longestEdge":1600}' },
      { id: "convert", type: "convert", settings: '{"format":"webp"}' },
      { id: "output", type: "output", settings: "{}" },
    ],
    connections: [
      { source: "files", sourcePort: "out", target: "resize" },
      { source: "resize", sourcePort: "out", target: "convert" },
      { source: "convert", sourcePort: "out", target: "output" },
    ],
    tool: null,
    ...overrides,
  };
}

/** An answer the format refuses: Resize has no `else` port. */
export function answerWithUnknownPort(): ComposeAnswer {
  const answer = validAnswer();
  return {
    ...answer,
    connections: answer.connections.map((connection, index) =>
      index === 1 ? { ...connection, sourcePort: "else" } : connection,
    ),
  };
}

/** The response the Messages API would stream to an end, with the answer as its text block. */
export function modelMessage(answer: unknown, stopReason = "end_turn") {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [
      { type: "thinking", thinking: "", signature: "signature" },
      { type: "text", text: typeof answer === "string" ? answer : JSON.stringify(answer) },
    ],
    stop_reason: stopReason,
    usage: { input_tokens: 120, output_tokens: 340, cache_read_input_tokens: 9000, cache_creation_input_tokens: 0 },
  };
}
