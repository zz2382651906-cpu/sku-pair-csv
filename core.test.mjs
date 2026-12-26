import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTable, convert } from './core.mjs';

const columns = { group: 0, name: 1, sku: 2, price: 3, stock: 4, color: 5, size: 6 };
const header = 'Style,Name,SKU,Price,Qty,Color,Size';
const first = ['A', 'Tee', '0001', '9.90', '7', 'Blue', 'S'];
const second = ['A', 'Tee', '0002', '0', '0', 'Red', 'M'];
const fixture = (...rows) => ({ headers: header.split(','), rows });
const at = (record, changes) => Object.assign([...record], changes);
const expectFailure = (result, row, pattern) => {
  assert.equal(result.parents, '');
  assert.equal(result.variations, '');
  assert.deepEqual(result.groups, []);
  assert.ok(result.errors.some(e => e.row === row && pattern.test(e.message)), JSON.stringify(result.errors));
};

test('BOM, CRLF, commas inside quotes, embedded newlines, literal quotes and trailing cells', () => {
  const table = parseTable('\uFEFF a ,b,c\r\n1,"a,\r\nb ""c""",\r\n\r\n2,3,4');
  assert.deepEqual(table, { headers: ['a','b','c'], rows: [['1','a,\r\nb "c"',''],['2','3','4']] });
});

test('TSV and semicolon tables accept quoted delimiters and CR-only endings', () => {
  for (const sep of ['\t', ';']) {
    assert.deepEqual(parseTable('\n"Name, display"' + sep + 'Price\r"Ab' + sep + 'c"' + sep + '9,95\r'),
      { headers: ['Name, display','Price'], rows: [['Ab' + sep + 'c', '9,95']] });
  }
});

test('malformed inputs fail closed', () => {
  for (const text of ['', '\n', 'a,b\n', 'a\nb', 'a,,c\n1,2,3', 'a,A\n1,2', 'a,b\n1', 'a,b\n1,2,3',
    'a,b\n1,"no end', 'a,b\n1,x"y', 'a,b\n1,"x"y', 'a,b\n1,\u0000', 'a,b\n1,\uFFFD']) {
    assert.throws(() => parseTable(text), Error, text);
  }
});

test('2 MiB UTF-8 size is measured in bytes', () => {
  const input = 'a,b\n1,' + '界'.repeat(699048);
  assert.doesNotThrow(() => parseTable(input));
  assert.throws(() => parseTable(input + '界'), /2 MB/);
});

test('5,000 data rows are allowed, 5,001 rejected', () => {
  const input = header + '\n' + Array.from({ length: 5000 }, (_, i) => 'A,Tee,child' + i + ',1,0,Blue,S' + i).join('\n');
  const table = parseTable(input);
  assert.equal(table.rows.length, 5000);
  assert.equal(convert(table, columns).groups[0].count, 5000);
  assert.throws(() => parseTable(input + '\n' + first.join(',')), /5,000/);
});

test('two explicit CSV schemas preserve IDs, prices, draft parents, enabled variations and inventory', () => {
  const result = convert(fixture(first, second), columns);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.groups, [{ sku: 'A', name: 'Tee', count: 2, colors: ['Blue','Red'], sizes: ['S','M'] }]);
  const parents = parseTable(result.parents);
  const variations = parseTable(result.variations);
  const attributes = ['Attribute 1 name', 'Attribute 1 value(s)', 'Attribute 1 visible', 'Attribute 1 global',
    'Attribute 2 name', 'Attribute 2 value(s)', 'Attribute 2 visible', 'Attribute 2 global'];
  assert.deepEqual(parents.headers, ['Type','SKU','Name','Published', ...attributes]);
  assert.deepEqual(parents.rows, [['variable','A','Tee','-1','Color','Blue, Red','1','0','Size','S, M','1','0']]);
  assert.deepEqual(variations.headers,
    ['Type','SKU','Name','Published','Parent','Regular price','Stock','In stock?', ...attributes]);
  assert.deepEqual(variations.rows, [
    ['variation','0001','Tee','1','A','9.90','7','1','Color','Blue','1','0','Size','S','1','0'],
    ['variation','0002','Tee','1','A','0','0','0','Color','Red','1','0','Size','M','1','0']
  ]);
});

test('one attribute alone becomes attribute 1, optional stock unmapped', () => {
  const result = convert(fixture(at(first, {4: '', 5: ''}), second), { ...columns, color: -1, stock: -1 });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.groups[0].colors, []);
  assert.equal(parseTable(result.parents).rows[0][4], 'Size');
  assert.doesNotMatch(result.variations, /Stock|In stock\?|Attribute 2/);
  const colorsOnly = convert(fixture(first, second), { ...columns, size: -1 });
  assert.equal(parseTable(colorsOnly.parents).rows[0][4], 'Color');
});

test('interleaved parents, commas and quotes, option sets, and identical options under different parents', () => {
  const extra = at(first, { 0: 'B', 1: '运动衫, "Special"', 2: '0003' });
  const result = convert(fixture(first, extra, second, at(first, { 2: '0004', 6: 'M' })), columns);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.groups.map(p => p.count), [3, 1]);
  assert.deepEqual(result.groups[0].colors, ['Blue', 'Red']);
  assert.equal(parseTable(result.parents).rows[1][2], extra[1]);
  assert.deepEqual(parseTable(result.variations).rows.map(row => row[4]), ['A', 'B', 'A', 'A']);
});

test('mapping requires separate valid indices and at least one attribute', () => {
  for (const bad of [{ group: -1 }, { name: -1 }, { sku: -1 }, { price: -1 }, { price: '3' },
    { color: -1, size: -1 }, { color: 6 }, { price: 10 }, { stock: -2 }]) {
    expectFailure(convert(fixture(first), { ...columns, ...bad }), 1, /Choose/);
  }
});

test('required values, SKU conflicts in both directions, repeated combinations and inconsistent labels', () => {
  for (const index of Object.values(columns)) {
    expectFailure(convert(fixture(first, at(second, { [index]: ' ' })), columns), 3, /required/);
  }
  for (const [change, pattern] of [
    [{ 2: '0001' }, /Duplicate variation/], [{ 2: 'a' }, /parent SKU/],
    [{ 0: '0001' }, /already a variation/], [{ 0: 'a' }, /parent SKU spelling/], [{ 1: 'Tee 2' }, /name/],
    [{ 5: 'blue', 6: 's' }, /Duplicate option/], [{ 5: 'BLUE' }, /consistent spelling/],
    [{ 5: 'Blue, Green' }, /one option/], [{ 6: 'L|XL' }, /one option/],
    [{ 0: 'ID:45' }, /reserved/], [{ 2: 'x,y' }, /comma/]
  ]) expectFailure(convert(fixture(first, at(second, change)), columns), 3, pattern);
});

test('no formula triggers, control characters or markup in mapped text fields', () => {
  for (const trigger of [' =cmd', '-cmd', '+cmd', '@cmd', '＝cmd', '\t=cmd', '\n=cmd', '\u200B=cmd', '<img>']) {
    for (const i of [0, 1, 2, 5, 6]) {
      expectFailure(convert(fixture(at(first, { [i]: trigger })), columns), 2, /formula|control|plain text/);
    }
  }
});

test('negative, currency, exponent, grouping and fractional stock rejected', () => {
  for (const price of ['-1', '$9', '1,23', '1e2', '1 000', 'NaN', 'Infinity', '+1', '=2']) {
    expectFailure(convert(fixture(first, at(second, { 3: price })), columns), 3, /Regular price/);
  }
  for (const stock of ['-1', '0.5', '1e2', '999999999999999999', '=0']) {
    expectFailure(convert(fixture(first, at(second, { 4: stock })), columns), 3, /Stock/);
  }
});
