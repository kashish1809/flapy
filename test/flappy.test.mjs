import test from 'node:test';
import assert from 'node:assert/strict';
import { generateFlappySvg } from '../src/flappy.mjs';

test('generates a valid SVG root with dimensions for supplied columns', () => {
  const svg = generateFlappySvg([[0, 1, 2, 3, 4, null, undefined]], {
    rows: 7,
    cellSize: 11,
    cellGap: 3,
    sets: [{ patterns: ['wave'], patternLength: 5, gapRows: 3 }],
  });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /width="11" height="95"/);
  assert.match(svg, /aria-label="GitHub contribution graph played as Flappy Bird"/);
});

test('uses a fallback grid when no columns are provided', () => {
  const svg = generateFlappySvg([]);
  assert.match(svg, /width="725" height="95"/);
});

test('clamps out-of-range contribution levels', () => {
  const svg = generateFlappySvg([[-4, 99]], { sets: [{ patterns: ['wave'], gapRows: 3 }] });
  assert.match(svg, /<rect x="0" y="0" width="11" height="11" rx="2\.5" fill="#1c2127"\/>/);
  assert.match(svg, /<rect x="0" y="14" width="11" height="11" rx="2\.5" fill="#04c449"\/>/);
});
