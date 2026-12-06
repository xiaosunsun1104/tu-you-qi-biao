const { GIFEncoder, applyPalette, quantize } = require('gifenc');

function encodeCapture(width, height, frames) {
  const maxSide = 400;
  if (!Number.isInteger(width) || !Number.isInteger(height) ||
      width < 1 || height < 1 || width > maxSide || height > maxSide ||
      !Array.isArray(frames) || frames.length < 2 || frames.length > 40) {
    throw new Error('录制区域或时长无效。');
  }
  const encoder = GIFEncoder();
  for (const frame of frames) {
    if (!(frame instanceof Uint8Array) || frame.length !== width * height * 4) {
      throw new Error('录制帧已损坏，请重新录制。');
    }
    const palette = quantize(frame, 128);
    encoder.writeFrame(applyPalette(frame, palette), width, height, { palette, delay: 100, repeat: 0 });
  }
  encoder.finish();
  return Buffer.from(encoder.bytesView());
}

module.exports = { encodeCapture };
