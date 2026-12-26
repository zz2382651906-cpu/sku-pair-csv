import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parseTable } from './core.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const csv = join(here, 'example.csv');
const map = join(here, 'mapping.json');
const run = (...args) => spawnSync(process.execPath, [join(here, 'cli.mjs'), ...args],
  { encoding: 'utf8', timeout: 15000, windowsHide: true });
function scratch(t) {
  const root = mkdtempSync(join(tmpdir(), 'sku-pair-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('help and argument errors give distinct exit statuses', () => {
  const help = run('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /NEW_DIRECTORY/);
  assert.equal(run().status, 2);
  assert.equal(run(csv, map, '--force').status, 2);
});

test('sample validates and exports an exact two-file pair using absolute paths with spaces', t => {
  const dir = join(scratch(t), 'sample output');
  const check = run(csv, map);
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /Parents 2 .* Variations 6/);
  assert.match(check.stdout, /No files written/);
  const output = run(csv, map, dir);
  assert.equal(output.status, 0, output.stderr);
  assert.deepEqual(readdirSync(dir).sort(), ['parents.csv', 'variations.csv']);
  const parents = parseTable(readFileSync(join(dir, 'parents.csv'), 'utf8'));
  const variants = parseTable(readFileSync(join(dir, 'variations.csv'), 'utf8'));
  assert.deepEqual(parents.rows.map(row => [row[1], row[3]]), [['LN100', '-1'], ['ST200', '-1']]);
  assert.equal(variants.rows.length, 6);
  assert.deepEqual(variants.rows[1].slice(0, 8),
    ['variation', 'LN100-SAND-M', 'Linen Shirt', '1', 'LN100', '49.00', '12', '1']);
});

test('existing paths are never overwritten, even an empty directory', t => {
  const dir = scratch(t);
  assert.equal(run(csv, map, dir).status, 1);
  const sentinel = join(dir, 'parents.csv');
  writeFileSync(sentinel, 'existing data');
  for (const output of [dir, sentinel]) {
    const answer = run(csv, map, output);
    assert.equal(answer.status, 1);
    assert.match(answer.stderr, /already exists/);
  }
  assert.equal(readFileSync(sentinel, 'utf8'), 'existing data');
  assert.deepEqual(readdirSync(dir), ['parents.csv']);
});

test('reordered UTF-8 headers, BOM, extra supplier data and optional fields', t => {
  const root = scratch(t);
  const input = join(root, 'art.tsv');
  const config = join(root, 'cols.json');
  const out = join(root, 'out');
  writeFileSync(input, '\uFEFFPrice\t尺码\tGroup\tIgnore\tTitle\tSKU\n9.00\tS\tP0\tSample\t衬衫\t001');
  writeFileSync(config, '\uFEFF' + JSON.stringify({ group: 'Group', sku: 'SKU', name: 'Title', size: '尺码', price: 'Price' }));
  const response = run(input, config, out);
  assert.equal(response.status, 0, response.stderr);
  const data = readFileSync(join(out, 'variations.csv'), 'utf8');
  assert.doesNotMatch(data, /Stock|Color|Sample/);
  assert.deepEqual(parseTable(data).rows[0], ['variation', '001', '衬衫', '1', 'P0', '9.00', 'Size', 'S', '1', '0']);
});

test('mapping mistakes fail without creating output', t => {
  const root = scratch(t);
  const config = join(root, 'map.json');
  const out = join(root, 'out');
  for (const [source, pattern] of [
    ['{', /Invalid mapping/], ['[]', /JSON object/], ['{"colour":"Color"}', /Unknown mapping/],
    ['{"size":0}', /header name/], ['{"stock":"stock"}', /Missing source header/], ['{}', /Row 1/]
  ]) {
    writeFileSync(config, source);
    const response = run(csv, config, out);
    assert.equal(response.status, 1);
    assert.match(response.stderr, pattern);
    assert.equal(existsSync(out), false);
  }
});

test('read errors and duplicate SKUs stop conversion before writing', t => {
  const root = scratch(t);
  const input = join(root, 'data.csv');
  const out = join(root, 'out');
  const lines = readFileSync(csv, 'utf8').trim().split(/\r?\n/);
  for (const [source, pattern] of [
    [Buffer.from([0xff, 0xff]), /UTF-8/],
    [Buffer.alloc(2 * 1024 * 1024 + 1), /exceeds/],
    [[lines[0], lines[1], lines[1]].join('\n'), /Row 3 .*Duplicate variation/]
  ]) {
    writeFileSync(input, source);
    const response = run(input, map, out);
    assert.equal(response.status, 1);
    assert.match(response.stderr, pattern);
    assert.equal(existsSync(out), false);
  }
});
