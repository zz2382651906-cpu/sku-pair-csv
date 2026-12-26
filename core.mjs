// Local-only CSV preparation for WooCommerce's built-in importer.
// https://woocommerce.com/document/product-csv-importer-exporter/
const MAX_ROWS = 5000;
const MAX_BYTES = 2 * 1024 * 1024;
const key = value => value.normalize('NFKC').toLowerCase();

// Count separators in the first nonempty record, ignoring quoted text. If a
// header mentions more than one separator, verify the whole table before use.
function delimiters(text) {
  const counts = new Map([[',', 0], ['\t', 0], [';', 0]]);
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\r' || ch === '\n')) break;
    else if (!quoted && counts.has(ch)) counts.set(ch, counts.get(ch) + 1);
  }
  const options = [...counts].filter(([, count]) => count).sort((a, b) => b[1] - a[1]);
  return options.length ? options.map(([sep]) => sep) : [','];
}

function readDelimited(text, sep) {
  const rows = [];
  let headers, i = 0;
  while (i < text.length) {
    const record = headers ? rows.length + 2 : 1;
    const fields = [];
    const start = i;
    while (true) {
      let value;
      if (text[i] === '"') {
        const opening = ++i;
        while (true) {
          i = text.indexOf('"', i);
          if (i < 0) throw new Error('Unclosed quote in row ' + record + '.');
          if (text[i + 1] !== '"') break;
          i += 2;
        }
        value = text.slice(opening, i).replace(/""/g, '"');
        i++;
        if (i < text.length && ![sep, '\r', '\n'].includes(text[i])) {
          throw new Error('Unexpected text after a closing quote in row ' + record + '.');
        }
      } else {
        const opening = i;
        while (i < text.length && text[i] !== sep && text[i] !== '\n' && text[i] !== '\r') {
          if (text[i] === '"') throw new Error('Unexpected quote in row ' + record + '.');
          i++;
        }
        value = text.slice(opening, i);
      }
      fields.push(value);
      if (text[i] !== sep) break;
      i++;
    }
    const blank = fields.length === 1 && !text.slice(start, i).trim();
    if (text[i] === '\r') i++;
    if (text[i] === '\n') i++;
    if (blank) continue;
    if (!headers) {
      headers = fields.map(field => field.trim());
      if (headers.length < 2) throw new Error('Expected comma, tab or semicolon separated columns.');
      if (headers.some(field => !field)) throw new Error('Each column needs a header.');
      if (new Set(headers.map(key)).size !== headers.length) {
        throw new Error('Duplicate headers. Give each column a unique name.');
      }
    } else {
      if (fields.length !== headers.length) {
        throw new Error('Row ' + record + ' has ' + fields.length + ' columns. Expected ' + headers.length + '.');
      }
      if (rows.length === MAX_ROWS) throw new Error('Use at most 5,000 data rows per file.');
      rows.push(fields);
    }
  }
  if (!rows.length) throw new Error('Include a header and at least one data row.');
  return { headers, rows };
}

export function parseTable(text) {
  if (typeof text !== 'string') throw new Error('Choose a text file or paste a table.');
  if (text.length > MAX_BYTES || new TextEncoder().encode(text).length > MAX_BYTES) {
    throw new Error('File exceeds the 2 MB limit.');
  }
  if (/[\0\uFFFD]/u.test(text)) throw new Error('Save your file as UTF-8 text and try again.');
  text = text.replace(/^\uFEFF/, '').replace(/^(?:[ ]*(?:\r\n?|\n))+/, '');
  let firstError;
  for (const sep of delimiters(text)) {
    try {
      return readDelimited(text, sep);
    } catch (error) {
      firstError ??= error;
    }
  }
  throw firstError;
}

const labels = {
  group: 'Parent SKU', name: 'Product name', sku: 'Variation SKU',
  price: 'Regular price', stock: 'Stock', color: 'Color', size: 'Size'
};
const optional = new Set(['stock', 'color', 'size']);
const unsafeText = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const formula = /^[=+\-@]/u;

function checkCell(field, raw, report) {
  const value = raw.trim();
  const label = labels[field];
  const normalized = key(value);
  if (!value) report(label + ' is required for every row when mapped.');
  else if (unsafeText.test(raw)) report(label + ' contains a line break or control character.');
  else if (field === 'price') {
    if (!/^[0-9]+(?:\.[0-9]+)?$/.test(value) || !Number.isFinite(Number(value))) {
      report('Regular price must be a non-negative number, e.g. 19.95, without currency symbols or grouping.');
    }
  } else if (field === 'stock') {
    if (!/^[0-9]+$/.test(value) || !Number.isSafeInteger(Number(value))) {
      report('Stock must be a non-negative whole number. Unmap Stock to skip inventory.');
    }
  } else if (formula.test(normalized.trimStart())) {
    report(label + ' looks like a spreadsheet formula. Use plain text.');
  } else if (/[<>]/.test(value)) {
    report(label + ' contains angle brackets. Use plain text.');
  } else if (field === 'group' || field === 'sku') {
    if (/^id:/.test(normalized)) report(label + ' starts with reserved "id:". Supply a SKU, not a database ID.');
    if (value.includes(',')) report(label + ' contains a comma. Supply one SKU per field.');
  } else if ((field === 'color' || field === 'size') && /[,|]/.test(normalized)) {
    report(label + ' must contain one option without commas or pipes.');
  }
  return value;
}

function csv(records) {
  return records.map(record => record.map(value => {
    const str = String(value);
    return /[",\r\n]/.test(str) ? '"' + str.replace(/"/g, '""') + '"' : str;
  }).join(',')).join('\r\n') + '\r\n';
}

// Record numbers include the header, and exclude empty lines. A CSV cannot
// enforce store settings. Test with new SKUs on staging, updates unchecked,
// and verify all parents were created as drafts before importing variations.
export function convert(table, mapping) {
  const errors = [];
  const fail = () => ({ errors, parents: '', variations: '', groups: [] });
  const headerError = message => errors.push({ row: 1, message });
  if (!Array.isArray(table?.headers) || !Array.isArray(table?.rows) ||
      !table.rows.length || table.rows.length > MAX_ROWS) {
    headerError('Supply a table with a header and 1 to 5,000 data rows.');
    return fail();
  }
  const columns = new Map();
  const used = new Set();
  for (const field of Object.keys(labels)) {
    const index = mapping?.[field] ?? -1;
    if (index === -1 && optional.has(field)) continue;
    if (!Number.isInteger(index) || index < 0 || index >= table.headers.length) {
      headerError('Choose a column for ' + labels[field] + '.');
    } else if (used.has(index)) {
      headerError('Choose a separate column for ' + labels[field] + '.');
    } else {
      columns.set(field, index);
      used.add(index);
    }
  }
  const attrs = ['color', 'size'].filter(field => columns.has(field));
  if (!attrs.length) headerError('Choose Color, Size or both.');
  if (errors.length) return fail();

  const parents = new Map();
  const childSKUs = new Map();
  const children = [];
  table.rows.forEach((row, i) => {
    const number = i + 2;
    const report = message => errors.push({ row: number, message });
    if (!Array.isArray(row) || row.length !== table.headers.length || row.some(v => typeof v !== 'string')) {
      report('Check the number and format of cells in this row.');
      return;
    }
    const item = {};
    const errorCount = errors.length;
    for (const [field, index] of columns) item[field] = checkCell(field, row[index], report);
    if (errors.length !== errorCount) return;
    const parentKey = key(item.group);
    const childKey = key(item.sku);
    if (childSKUs.has(parentKey)) report('Parent SKU is already a variation SKU in row ' + childSKUs.get(parentKey) + '.');
    if (!parents.has(parentKey)) {
      parents.set(parentKey, {
        sku: item.group, name: item.name, row: number, color: new Map(), size: new Map(), combos: new Map()
      });
    }
    const parent = parents.get(parentKey);
    if (item.group !== parent.sku) report('Use the exact parent SKU spelling from row ' + parent.row + '.');
    if (item.name !== parent.name) report('Product name must match the same parent in row ' + parent.row + '.');
    if (parents.has(childKey)) report('Variation SKU conflicts with a parent SKU from row ' + parents.get(childKey).row + '.');
    if (childSKUs.has(childKey)) report('Duplicate variation SKU from row ' + childSKUs.get(childKey) + '.');
    else childSKUs.set(childKey, number);

    const combo = JSON.stringify(attrs.map(field => key(item[field])));
    if (parent.combos.has(combo)) report('Duplicate option combination from row ' + parent.combos.get(combo) + '.');
    else parent.combos.set(combo, number);
    for (const attr of attrs) {
      const option = key(item[attr]);
      if (parent[attr].has(option) && parent[attr].get(option) !== item[attr]) {
        report('Use consistent spelling for ' + labels[attr] + ' within this parent.');
      } else {
        parent[attr].set(option, item[attr]);
      }
    }
    children.push(item);
  });
  if (errors.length) return fail();

  const groups = [...parents.values()].map(p => ({
    sku: p.sku, name: p.name, count: p.combos.size,
    colors: [...p.color.values()], sizes: [...p.size.values()]
  }));
  const attrHeader = attrs.flatMap((_, i) =>
    ['name', 'value(s)', 'visible', 'global'].map(part => 'Attribute ' + (i + 1) + ' ' + part));
  const attrCells = getValue => attrs.flatMap(field => [labels[field], getValue(field), 1, 0]);
  const base = ['Type', 'SKU', 'Name', 'Published'];
  const inventory = columns.has('stock');
  return {
    errors,
    groups,
    parents: csv([
      [...base, ...attrHeader],
      ...groups.map(p => ['variable', p.sku, p.name, -1,
        ...attrCells(field => p[field + 's'].join(', '))])
    ]),
    variations: csv([
      [...base, 'Parent', 'Regular price', ...(inventory ? ['Stock', 'In stock?'] : []), ...attrHeader],
      ...children.map(v => ['variation', v.sku, v.name, 1, v.group, v.price,
        ...(inventory ? [v.stock, Number(v.stock) > 0 ? 1 : 0] : []),
        ...attrCells(field => v[field])])
    ])
  };
}
