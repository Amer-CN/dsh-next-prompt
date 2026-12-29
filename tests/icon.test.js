import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the package icon is the standalone 36px Forward Cue master used by Discover', () => {
  const { icon } = JSON.parse(read('../package.json'));
  const installed = read(`../${icon}`);
  assert.match(installed, /<svg\b[^>]*\bviewBox="0 0 36 36"/);
  assert.match(installed, /<title\b[^>]*>Next Prompt<\/title>/);
  assert.match(installed, /<desc\b[^>]*>[^<]+<\/desc>/);
  assert.doesNotMatch(installed, /<(?:image|text|filter|script|foreignObject|linearGradient|radialGradient)\b|\bhref\s*=/i);
  assert.deepEqual(Buffer.from(installed), Buffer.from(read('../icon-kit/next-prompt-forward-cue-color.svg')));
});
