# Test WooCommerce variation imports with two known SKUs

Use an **empty, isolated test store**. The fixture uses short SKUs that could collide with real products, and one variation has a zero price. Never import these files into a live catalog.

## Build the two files

Start in the folder containing `cli.mjs`. Use the [two-row fixture](fixture.csv) and its [column mapping](fixture.json). The six-row `example.csv` in the main tutorial is a different dataset.

```sh
node cli.mjs fixture.csv fixture.json staging-out
```

Expect `Parents 1 | Variations 2`. Choose a fresh output folder for each run. Inspect the files in a text editor so the SKUs keep their leading zeros.

## Check the import in two passes

1. Back up the test store. Confirm that SKUs `A`, `0001` and `0002` are unused. Stop on any conflict.
2. In **Products → All Products → Import**, select `staging-out/parents.csv`. Leave **Update existing products** unchecked. Review the column mapping and run the import.
3. Verify one new **draft variable product** named Tee with SKU `A`, local colors Blue and Red, and sizes S and M. Stop on any skipped, failed or updated row.
4. Import `staging-out/variations.csv` with updates still unchecked. Check that SKU and Parent map to separate fields. Keep the parent in draft. Review both variations on the product edit screen.

| Variation SKU | Parent | Color | Size | Regular price | Stock | Availability |
|---|---|---|---|---:|---:|---|
| `0001` | A | Blue | S | 9.90 | 7 | In stock |
| `0002` | A | Red | M | 0 | 0 | Out of stock |

Only Blue/S and Red/M should exist. The file has no Blue/M or Red/S rows.

## What we verified

Two isolated WordPress Playground runs used WordPress 7.2, WooCommerce 11.4.1, PHP 8.3.37 and SQLite. We invoked WooCommerce’s native column mapping and CSV importer in PHP with updates disabled, then queried the saved products in a separate request. Both runs produced one draft parent and two enabled variations with the values above. No records were skipped, updated or failed. The CLI output for this fixture matched both pairs of imported CSVs byte for byte.

The browser upload instructions above are for reproducing the check manually. The automated runs covered the importer and database. Other versions, extensions and existing catalogs may behave differently. See the [official importer guide](https://woocommerce.com/document/product-csv-importer-exporter/) for version-specific details.

When reporting a difference, include your WooCommerce version, which step failed, and a minimal example with invented rows. Keep business data, credentials and original supplier files private.
