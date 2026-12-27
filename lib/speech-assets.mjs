// Each path is content-versioned. Update both the digest and name on rotation.
// Only the runtime and model files are fetched. Audio stays on the user's device.
const runtime = 'https://cdn.jsdelivr.net/npm/@fugood/node-whisper-wasm@1.2.0-rc.3/wasm/';
const weights = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/';

export const speechAssets = {
  'whisper-6c8c1b9a.js': {
    url: runtime + 'whisper-node.js',
    sha256: '6c8c1b9ac89e65e6da97016672d74808c42b5592d5e67b922dd4460c20ecf349',
    size: 128967,
    type: 'text/javascript; charset=utf-8',
  },
  'whisper-b59f4540.wasm': {
    url: runtime + 'whisper-node.wasm',
    sha256: 'b59f45402049480b1ecc697cacb1ea1cdbe47022e0db74d5bdcd0b194e27ab72',
    size: 4732910,
    type: 'application/wasm',
  },
  'base-422f1ae4.bin': {
    url: weights + 'ggml-base-q5_1.bin',
    sha256: '422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898',
    size: 59707625,
    type: 'application/octet-stream',
  },
  'small-ae85e4a9.bin': {
    url: weights + 'ggml-small-q5_1.bin',
    sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb',
    size: 190085487,
    type: 'application/octet-stream',
  },
};
