# Voice input and read aloud

Adapted from DeepSeek Harness 0.4.0-rc.1 (MIT), [voice input](https://github.com/deepseek-ai/deepseek-harness/tree/a27af8b2726eccfcbdbffc1c79b5100248bb81bc/packages/experimental/voice-input-bundle) and [read aloud](https://github.com/deepseek-ai/deepseek-harness/tree/a27af8b2726eccfcbdbffc1c79b5100248bb81bc/packages/experimental/read-aloud-bundle).

[apply.ts](apply.ts) binds input and read-aloud controls independently. The read-aloud service exposes `speech.canPlay()` while its bundle is active. The Host registers recognition providers and resolves the saved selection. Windows ARM64 Hosts omit SenseVoice. NSH uses the Host catalog for recognition options and the read-aloud stream for voice availability.
