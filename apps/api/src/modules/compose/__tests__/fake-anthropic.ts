/**
 * A stand-in for `@anthropic-ai/sdk`, installed with `vi.mock` at the module boundary. Tests queue
 * what each call answers and read back what each call sent; nothing reaches the network.
 */

interface RecordedCall {
  params: Record<string, unknown>;
  options: { signal?: AbortSignal } | undefined;
}

export class FakeApiError extends Error {
  readonly status: number | undefined;

  constructor(status: number | undefined) {
    super("upstream error");
    this.name = "APIError";
    this.status = status;
  }
}

export interface FakeAnthropicState {
  calls: RecordedCall[];
  /** Each call takes the next: a message to answer with, or an error to fail with. */
  answers: unknown[];
  constructorOptions: unknown[];
}

export function createFakeAnthropicModule(state: FakeAnthropicState) {
  class FakeAnthropic {
    readonly beta = {
      messages: {
        stream: (params: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
          // The composer keeps adding to its messages array, so record a copy of what was sent.
          state.calls.push({ params: structuredClone(params), options });
          const answer = state.answers.shift();
          return {
            finalMessage: () =>
              answer === undefined
                ? Promise.reject(new Error("no answer queued"))
                : answer instanceof Error
                  ? Promise.reject(answer)
                  : Promise.resolve(answer),
          };
        },
      },
    };

    constructor(options: unknown) {
      state.constructorOptions.push(options);
    }
  }
  return { default: FakeAnthropic, Anthropic: FakeAnthropic, APIError: FakeApiError };
}
