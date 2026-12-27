# Offline speech dependencies

The optional browser transcription worker runs [whisper.node](https://github.com/mybigday/whisper.node)
via [@fugood/node-whisper-wasm 1.2.0-rc.3](https://www.npmjs.com/package/@fugood/node-whisper-wasm/v/1.2.0-rc.3).
It uses [whisper.cpp](https://github.com/ggml-org/whisper.cpp) and the multilingual
[OpenAI Whisper](https://github.com/openai/whisper) Base or Small model in
[GGML Q5_1 format](https://huggingface.co/ggerganov/whisper.cpp/tree/5359861c739e955e79d9a303bcbc70fb988958b1).
Exact download names, sizes and SHA-256 digests are in [the asset manifest](../lib/speech-assets.mjs).

## MIT License

The following notices and terms apply to the corresponding runtime and weights.

```text
whisper.node
Copyright (c) 2025 ggml / whisper.cpp contributors
Copyright (c) 2025 Jhen-Jie Hong <developer@jhen.me>
Copyright (c) 2025 Hans Chen <hans.chen@bricks.tools>

whisper.cpp
Copyright (c) 2023-2026 The ggml authors

OpenAI Whisper
Copyright (c) 2022 OpenAI

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
