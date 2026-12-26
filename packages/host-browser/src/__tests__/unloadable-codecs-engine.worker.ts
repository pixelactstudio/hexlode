/// <reference lib="webworker" />
/** An engine worker whose codecs cannot load, as when their files do not download. */
import "#/engine.worker";

const refuse = () => Promise.reject(new TypeError("Failed to fetch"));
Object.assign(WebAssembly, { instantiate: refuse, instantiateStreaming: refuse });
