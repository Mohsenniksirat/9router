import test from 'node:test';
import assert from 'node:assert/strict';
import { computeLineDiff } from '../src/lib/diffUtils';

test('computeLineDiff: create action marks every line as add with 1-based newLine numbers', () => {
  const result = computeLineDiff('/notes/new.md', null, 'line one\nline two\nline three');

  assert.equal(result.path, '/notes/new.md');
  assert.equal(result.action, 'create');
  assert.equal(result.additions, 3);
  assert.equal(result.deletions, 0);
  assert.deepEqual(result.lines, [
    { type: 'add', newLine: 1, text: 'line one' },
    { type: 'add', newLine: 2, text: 'line two' },
    { type: 'add', newLine: 3, text: 'line three' },
  ]);
});

test('computeLineDiff: delete action marks every line as del with 1-based oldLine numbers', () => {
  const result = computeLineDiff('/notes/old.md', 'alpha\nbeta', null);

  assert.equal(result.path, '/notes/old.md');
  assert.equal(result.action, 'delete');
  assert.equal(result.additions, 0);
  assert.equal(result.deletions, 2);
  assert.deepEqual(result.lines, [
    { type: 'del', oldLine: 1, text: 'alpha' },
    { type: 'del', oldLine: 2, text: 'beta' },
  ]);
});

test('computeLineDiff: small update computes exact LCS line-by-line types and line numbers', () => {
  const oldText = ['const a = 1;', 'const b = 2;', 'const c = 3;', 'const d = 4;'].join('\n');
  const newText = ['const a = 1;', 'const b = 20;', 'const c = 3;', 'const e = 5;'].join('\n');

  const result = computeLineDiff('/src/demo.ts', oldText, newText);

  assert.equal(result.path, '/src/demo.ts');
  assert.equal(result.action, 'update');
  assert.equal(result.additions, 2);
  assert.equal(result.deletions, 2);
  assert.deepEqual(result.lines, [
    { type: 'context', oldLine: 1, newLine: 1, text: 'const a = 1;' },
    { type: 'del', oldLine: 2, text: 'const b = 2;' },
    { type: 'add', newLine: 2, text: 'const b = 20;' },
    { type: 'context', oldLine: 3, newLine: 3, text: 'const c = 3;' },
    { type: 'del', oldLine: 4, text: 'const d = 4;' },
    { type: 'add', newLine: 4, text: 'const e = 5;' },
  ]);
});

test('computeLineDiff: large-file guard avoids quadratic LCS matrix when a.length * b.length > 160000', () => {
  const oldLines = Array.from({ length: 450 }, (_, i) => `old line ${i + 1}`);
  const newLines = Array.from({ length: 450 }, (_, i) => `new line ${i + 1}`);

  const result = computeLineDiff('/large.txt', oldLines.join('\n'), newLines.join('\n'));

  assert.equal(result.action, 'update');
  assert.equal(result.deletions, 450);
  assert.equal(result.additions, 450);
  assert.equal(result.lines.length, 160);
  assert.deepEqual(result.lines[0], { type: 'del', oldLine: 1, text: 'old line 1' });
  assert.deepEqual(result.lines[79], { type: 'del', oldLine: 80, text: 'old line 80' });
  assert.deepEqual(result.lines[80], { type: 'add', newLine: 1, text: 'new line 1' });
  assert.deepEqual(result.lines[159], { type: 'add', newLine: 80, text: 'new line 80' });
});
