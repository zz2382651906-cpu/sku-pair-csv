#!/usr/bin/env node
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { convert, parseTable } from './core.mjs';

const help = `SKU Pair · offline supplier CSV conversion

  node cli.mjs INPUT MAPPING.json [NEW_DIRECTORY]

Omit NEW_DIRECTORY to validate without writing any files.
Pass a new directory name to write parents.csv and variations.csv.

  node cli.mjs example.csv mapping.json
  node cli.mjs example.csv mapping.json sample-out`;

function readText(path, label, maxBytes) {
  const info = statSync(path);
  if (!info.isFile()) throw new Error(label + ' must be a regular file.');
  if (info.size > maxBytes) throw new Error(label + ' exceeds ' + maxBytes + ' bytes.');
  const bytes = readFileSync(path);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error(label + ' must be saved as UTF-8.');
  }
}

function mapHeaders(path, headers) {
  const raw = readText(path, 'Mapping file', 64 * 1024);
  let settings;
  try {
    settings = JSON.parse(raw);
  } catch {
    throw new Error('Invalid mapping JSON. Start with mapping.json and edit the header names.');
  }
  if (!settings || Array.isArray(settings) || typeof settings !== 'object') {
    throw new Error('The mapping must be a JSON object of field names and source headers.');
  }
  const allowed = ['group', 'name', 'sku', 'price', 'stock', 'color', 'size'];
  const result = Object.create(null);
  for (const [field, header] of Object.entries(settings)) {
    if (!allowed.includes(field)) throw new Error('Unknown mapping key. Allowed keys are ' + allowed.join(', ') + '.');
    if (typeof header !== 'string' || !header.trim()) {
      throw new Error('Supply a header name for ' + field + ' or remove the optional field.');
    }
    const index = headers.indexOf(header.trim());
    if (index < 0) throw new Error('Missing source header for ' + field + '. Check its spelling and case.');
    result[field] = index;
  }
  return result;
}

function savePair(dir, result) {
  // A new directory is a guard against merging results from different runs.
  try {
    mkdirSync(dir, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('Output path already exists. Choose a new directory.');
    throw error;
  }
  try {
    for (const key of ['parents', 'variations']) {
      writeFileSync(join(dir, key + '.csv'), result[key], { flag: 'wx', mode: 0o600 });
    }
  } catch (error) {
    throw new Error('Incomplete output. Do not import either file. Retry in a new directory. ' + error.message);
  }
}

function main(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log(help);
    return 0;
  }
  if (args.length < 2 || args.length > 3 || args.some(value => !value || value.startsWith('-'))) {
    console.error(help);
    return 2;
  }
  const [input, config, output] = args;
  const table = parseTable(readText(input, 'Supplier file', 2 * 1024 * 1024));
  const result = convert(table, mapHeaders(config, table.headers));
  if (result.errors.length) {
    for (const { row, message } of result.errors.slice(0, 20)) {
      console.error('Row ' + row + ' — ' + message);
    }
    if (result.errors.length > 20) console.error('Omitted ' + (result.errors.length - 20) + ' more issues.');
    return 1;
  }
  if (output) savePair(output, result);
  console.log('Parents ' + result.groups.length + ' | Variations ' + table.rows.length);
  console.log(output ? 'Wrote parents.csv and variations.csv. Review on staging before use.'
    : 'Validation only. No files written.');
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
