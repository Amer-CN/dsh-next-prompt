import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url));
const prefix = '../icon-kit/next-prompt-conversation-fold-';

test('Discover and the package share a standalone 36px master with no drawn tile', () => {
  const { icon, exports } = JSON.parse(read('../package.json'));
  assert.equal(exports['./icon'], icon);
  const bytes = read(`../${icon}`);
  const installed = bytes.toString('utf8');
  assert.match(installed, /<svg\b[^>]*\bviewBox="0 0 36 36"/);
  assert.match(installed, /<title\b[^>]*>Next Prompt<\/title>/);
  assert.match(installed, /<desc\b[^>]*>[^<]+<\/desc>/);
  assert.doesNotMatch(installed, /<rect\b/i, 'the Discover tile is drawn by DSH, not by the mark');
  assert.doesNotMatch(installed, /<(?:image|text|filter|script|style|foreignObject|linearGradient|radialGradient)\b|\bhref\s*=|\bstroke\s*=/i);
  assert.deepEqual(bytes, read(`${prefix}color.svg`));
});

test('the Conversation Fold kit has explicit light, dark, and current-color fallbacks', () => {
  for (const suffix of ['color', 'black', 'white', 'mono']) {
    const svg = read(`${prefix}${suffix}.svg`).toString('utf8');
    assert.match(svg, /<svg\b[^>]*\bviewBox="0 0 36 36"/);
    assert.doesNotMatch(svg, /<(?:rect|image|text|filter|script|style|foreignObject|linearGradient|radialGradient)\b|\bhref\s*=|\bstroke\s*=/i);
    assert.match(svg, /fill-rule="evenodd"/);
  }
  assert.match(read(`${prefix}color.svg`).toString('utf8'), /#658EFF/);
  assert.match(read(`${prefix}color.svg`).toString('utf8'), /#41E1AC/);
  assert.match(read(`${prefix}mono.svg`).toString('utf8'), /fill="currentColor"/);
});
