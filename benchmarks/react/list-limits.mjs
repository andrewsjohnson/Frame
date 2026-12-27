// What one update costs as a list grows, and whether it fits the work budget.
// Run: node benchmarks/react/list-limits.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compile, mount } from "../../frame/src/index.mjs";
import { maxList } from "../../frame/src/values.mjs";

const program = (shown) =>
  compile(`record Order { id: Int, drug: String, qty: Int, price: Float }
component Orders(items: List<Order>) {
    state query = "a"
    state least = 10
    let shown = ${shown}
    view { for o in shown.pageOf(1, 25) key o.id { Text(o.drug) } }
}`);
const orders = (n) =>
  Array.from({ length: n }, (_, i) => ({
    id: i,
    drug: "Drug " + ((i * 7919) % n).toString(36),
    qty: i % 90,
    price: ((i * 37) % 1000) / 4,
  }));
const cases = {
  "page only": "items",
  "sort by a number": "items.sortBy(o => o.price)",
  "sort by text": "items.sortBy(o => o.drug)",
  "filter on a number": "items.filter(o => o.qty > least)",
  "filter on a number, then sort":
    "items.filter(o => o.qty > least).sortBy(o => o.price)",
  "filter on text": "items.filter(o => contains(lower(o.drug), lower(query)))",
};
const median = (xs) => xs.toSorted((a, b) => a - b)[xs.length >> 1];
const rows = [];
for (const [name, shown] of Object.entries(cases)) {
  const ir = program(shown);
  for (const size of [2048, 10000, maxList]) {
    const items = orders(size);
    const times = [];
    let fits = true;
    for (let run = 0; run < 7 && fits; run++) {
      const start = performance.now();
      try {
        mount(ir, { props: { items } }).dispose();
        times.push(performance.now() - start);
      } catch (error) {
        if (!/Work limit/.test(error.message)) throw error;
        fits = false;
      }
    }
    rows.push({
      case: name,
      items: size,
      fits,
      ms: fits ? +median(times).toFixed(1) : null,
    });
  }
}
console.table(rows);
writeFileSync(
  fileURLToPath(new URL("./measurements/limits/lists.json", import.meta.url)),
  JSON.stringify({ node: process.version, maxList, rows }, null, 2) + "\n",
);
