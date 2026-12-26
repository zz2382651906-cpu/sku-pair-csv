# SKU Pair

Split a supplier spreadsheet into two CSV files for the WooCommerce product importer. Each source row describes one sellable variation. The first output groups those variations under draft parent products. The second links each variation to its parent by SKU.

The command line tool runs offline with Node.js 22 or later. It reads local files and uses only built-in Node modules. It has no store access, telemetry or dependency installation step. An optional [browser version](https://sku-pair.dustypine512.chatgpt.site/?src=github) is also available.

## Try the six-row sample

From this folder, run the first command to validate the input and the second to create a new output folder.

```sh
node cli.mjs example.csv mapping.json
node cli.mjs example.csv mapping.json sample-out
```

Expect `Parents 2 | Variations 6`. The exporter refuses to write into an existing folder. Choose a fresh destination for each run.

| File | Example SKU | Parent | Published | Result |
| --- | --- | --- | --- | --- |
| `sample-out/parents.csv` | LN100 | — | -1 | Draft Linen Shirt, with local Color and Size options |
| `sample-out/variations.csv` | LN100-SAND-M | LN100 | 1 | Enabled Sand / M shirt, price 49.00, stock 12 |

## Map your headers

Copy [mapping.json](mapping.json) to a private location. Keep the keys and change the values to your supplier's exact header names. Matching is case sensitive and ignores surrounding spaces. Column order can change. Extra columns are ignored.

| Key | Sample header | What to supply |
| --- | --- | --- |
| `group` | Parent SKU | One SKU shared by every variation of the same product |
| `name` | Product name | The same product name on every row of a group |
| `sku` | Variation SKU | A distinct SKU for each variation, separate from all parent SKUs |
| `price` | Price | Nonnegative decimal, such as `49.00`, without currency symbols or thousands separators |
| `stock` | Stock | Optional whole number of units, including zero |
| `color` | Color | One color per row |
| `size` | Size | One size per row |

Map at least one of `color` or `size`. Remove any unused optional keys. All mapped columns need a value on every row. Each color and size combination must be unique within a parent. Only combinations in your file are exported.

Use a UTF-8 text file with comma, tab or semicolon separators, one header row and up to 5,000 data rows. The limit is 2 MiB per supplier file and 64 KiB per mapping file. Keep SKUs as text to preserve leading zeros. Keep real supplier data and generated files outside this repository.

```sh
node cli.mjs "../supplier.csv" "../mapping.local.json" "../batch-001"
```

The CLI exits with status 0 on success, 1 on validation or file errors and 2 on incorrect arguments. Validation issues show the first 20 errors. Row 1 is the header. Empty records do not count. A validation failure writes no output. If a write fails partway through, discard the incomplete pair and retry in a fresh directory.

## Test on a staging store

For a small check with known results, follow the [two-variation import walkthrough](STAGING.md). It covers leading-zero SKUs, draft visibility, parent links, stock and a zero price. The walkthrough uses a separate two-row fixture.

This workflow is for **new SKUs**. Validation only checks the input file. It cannot detect conflicts with your existing catalog or site-specific importer settings.

1. Back up the store and use a staging copy. Check every parent and variation SKU against the catalog. Stop if any already exists.
2. In **Products → All Products → Import**, choose `parents.csv`. Leave **Update existing products** unchecked. Review the column mapping and confirm all parent products were created as drafts with the expected attributes.
3. Import `variations.csv` with updates still unchecked. Check the **SKU** and **Parent** mappings carefully. The variations are enabled. Keep their parents in draft during verification.
4. Check the import log, expected counts, options, prices and stock before publishing anything. If an import partially succeeds, inspect the existing products before retrying.

See the [WooCommerce CSV guide](https://woocommerce.com/document/product-csv-importer-exporter/) and [column schema](https://github.com/woocommerce/woocommerce/wiki/Product-CSV-Import-Schema) for importer behavior. This independent tool is unaffiliated with WooCommerce.

## Run the tests

```sh
node --test core.test.mjs cli.test.mjs
```

Tests exercise parsing, validation, SKU grouping, CSV fields, CLI errors and overwrite protection. They run locally and do not import products into a store.

## License

No license is included. This repository does not grant an open-source license.
