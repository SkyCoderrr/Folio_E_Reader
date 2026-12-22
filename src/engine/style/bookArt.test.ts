import { expect, it } from 'vitest';
import { classifyArt } from './bookArt';

const picture = (...pixels: Array<[count: number, rgba: number[]]>) =>
  pixels.flatMap(([n, rgba]) => Array.from({ length: n }, () => rgba).flat());
const CLEAR = [0, 0, 0, 0];

it('tells line art, coloured drawings and ordinary pictures apart', () => {
  expect(classifyArt(picture([90, CLEAR], [10, [0, 0, 0, 255]]))).toBe('ink');
  expect(classifyArt(picture([60, CLEAR], [20, [170, 20, 20, 255]], [20, [20, 40, 160, 255]]))).toBe('plate');
  expect(classifyArt(picture([50, CLEAR], [40, [255, 255, 255, 255]], [10, [0, 0, 0, 255]]))).toBe('plate'); // white filled, black outline
  expect(classifyArt(picture([60, CLEAR], [40, [240, 230, 200, 255]]))).toBeNull(); // light on transparent: fine on dark
  expect(classifyArt(picture([100, [20, 20, 20, 255]]))).toBeNull(); // a dark photo
  expect(classifyArt(picture([100, CLEAR]))).toBeNull();
});
