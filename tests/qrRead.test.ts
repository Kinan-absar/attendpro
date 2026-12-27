import test from 'node:test';
import assert from 'node:assert/strict';
import { codeFromLink, codeLink, newDeviceKey } from '../utils/deviceCode.ts';
import { qrPath } from '../utils/qr.ts';
import jsQR from '../utils/vendor/jsqr.mjs';

const SITE = 'https://teamflow-absar.vercel.app';
/** Paints the drawn path into plain pixels. */
function paint(text: string, scale: number) {
  const { path, size } = qrPath(text);
  const side = size * scale;
  const px = new Uint8ClampedArray(side * side * 4).fill(255);
  const squares = [...path.matchAll(/M(\d+)[ ,](\d+)h(\d+)/g)];
  assert.ok(squares.length > 100, 'the path format is known');
  for (const [, x, y, w] of squares) for (let j = 0; j < scale; j++) for (let i = 0; i < Number(w) * scale; i++) { const k = ((Number(y) * scale + j) * side + Number(x) * scale + i) * 4; px[k] = 13; px[k + 1] = 33; px[k + 2] = 59; }
  return { px, side };
}
test('the phone reads the code that the computer draws', async () => {
  for (const scale of [3, 5, 9]) for (let n = 0; n < 8; n++) {
    const { id } = await newDeviceKey();
    const code = `${id}t2k9xqcmSA${id.slice(0, 16)}`;
    const { px, side } = paint(codeLink(SITE, code), scale);
    assert.equal(codeFromLink(jsQR(px, side, side)?.data || '', SITE), code);
  }
});
