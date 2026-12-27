// How compile time grows with the size of a program. Each case is built at
// four sizes, each double the last. Time that doubles with the size is in
// step with it. Time that quadruples is not, and names an algorithm to fix.
// Run: node benchmarks/react/compiler-scale.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compile, compileProject } from "../../frame/src/index.mjs";
import { formatFrame } from "../../frame/src/format.mjs";
import { scan } from "../../frame/src/parser.mjs";
import { emitReact } from "../../frame/src/web.mjs";

const seq = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const card = (i) =>
  `component Card${i}(n: Int) {\n    state taps = 0\n    action tap() { edit { taps += 1 } }\n    view { Column { Text("{n + taps}") Button("Tap", onPress: tap) } }\n}\n`;
const nest = (open, middle, close) => (n) =>
  '"' + open.repeat(n) + middle + close.repeat(n) + '"';

// One source file that grows in one way.
const sources = {
  "components in one file": (n) =>
    seq(n, card).join("") + "component App() { view { Card0(n: 1) } }\n",
  "components that use the one before": (n) =>
    'component C0(n: Int) { view { Text("{n}") } }\n' +
    seq(
      n,
      (i) => `component C${i + 1}(n: Int) { view { C${i}(n: n) } }\n`,
    ).join(""),
  "functions that call the one before": (n) =>
    "fn f0(n: Int) -> Int = n\n" +
    seq(n, (i) => `fn f${i + 1}(n: Int) -> Int = f${i}(n) + ${i}\n`).join("") +
    `component App() { view { Text("{f${n}(1)}") } }\n`,
  "state fields in one component": (n) =>
    `component App() {\n${seq(n, (i) => `    state s${i} = ${i}\n`).join("")}    view { Text("{s0 + s${n - 1}}") }\n}\n`,
  "actions in one component": (n) =>
    `component App() {\n    state s = 0\n${seq(n, (i) => `    action a${i}() { edit { s += ${i} } }\n`).join("")}    view { Button("b", onPress: a0) }\n}\n`,
  "controls in one view": (n) =>
    `component App(n: Int) { view { ${seq(n, (i) => `Text("row ${i} {n}")`).join("\n ")} } }\n`,
  records: (n) =>
    seq(n, (i) => `record R${i} { id: Int, name: String }\n`).join("") +
    `component App(r: R${n - 1}) { view { Text(r.name) } }\n`,
  "fields in one record": (n) =>
    `record R { ${seq(n, (i) => `f${i}: Int`).join(", ")} }\ncomponent App(r: R) { view { Text("{r.f0}") } }\n`,
  "derived fields, each from the last": (n) =>
    `component App(n: Int) {\n    let d0 = n\n${seq(n, (i) => `    let d${i + 1} = d${i} + 1\n`).join("")}    view { Text("{d${n}}") }\n}\n`,
  "items in a list written in source": (n) =>
    `component App() { let xs = [${seq(n, (i) => i).join(",")}]\n view { Text("{count(xs)}") } }\n`,
  "statements in one action": (n) =>
    `component App() { state s = 0\n action go() { edit { ${seq(n, () => "s += 1").join("\n ")} } }\n view { Button("go", onPress: go) } }\n`,
  "interpolations in one string": (n) =>
    `component App(n: Int) { view { Text("${seq(n, (i) => `{n + ${i}} `).join("")}") } }\n`,
  "styled controls": (n) =>
    `component App(n: Int) { view { ${seq(n, (i) => `Text("a", padding: ${1 + (i % 97)}px, opacity: 0.${10 + (i % 80)})`).join("\n ")} } }\n`,
};
// One line of text that is hostile to the string reader.
const strings = {
  "unclosed quotes": (n) => '"' + '{a"'.repeat(n) + '"',
  "calls nested in strings": nest('{a("', "x", '")}'),
  "braces round a string": nest("{", '"x"', "}"),
  "ifs that each fail late": nest("{if a ", '{ "s" }', " else }"),
  "parentheses round a string": (n) =>
    '"{' + "(".repeat(n) + '"s"' + ")".repeat(n) + '}"',
  "a pasted JSON document": (n) =>
    JSON.stringify(
      JSON.stringify(
        seq(n, (i) => ({ id: i, tags: ["a", "b"], more: { x: 1 } })),
      ),
    ),
};
const project = (n) => {
  const files = {};
  for (let i = 0; i < n; i++) files[`Card${i}.frame`] = "export " + card(i);
  files["App.frame"] =
    seq(n, (i) => `import { Card${i} } from "./Card${i}"`).join("\n") +
    "\ncomponent App() { view { Card0(n: 1) } }\n";
  return files;
};

const time = (work) => {
  const runs = [];
  for (let run = 0; run < 3; run++) {
    const start = performance.now();
    work();
    runs.push(performance.now() - start);
  }
  return Math.round(Math.min(...runs));
};
const sizes = [2000, 4000, 8000, 16000];
const rows = [];
const add = (kind, name, stage, work) => {
  const ms = sizes.map((n) => time(() => work(n)));
  rows.push({
    kind,
    case: name,
    stage,
    sizes,
    ms,
    lastDoubling: +(ms[3] / Math.max(1, ms[2])).toFixed(1),
  });
};
for (const [name, make] of Object.entries(sources)) {
  add("source", name, "compile and emit", (n) => emitReact(compile(make(n))));
  add("source", name, "format", (n) => formatFrame(make(n)));
}
add("project", "files, one component each", "compile", (n) =>
  compileProject(project(n), "App.frame", { wasm: false }),
);
for (const [name, make] of Object.entries(strings))
  add("string", name, "read", (n) => {
    try {
      scan(make(n));
    } catch {}
  });
// How far code can chain and nest. A run of operators and a text match for a
// value are held as lists, so they have no ceiling: the search stops at
// 262,144 and reports that. Code that is truly nested is followed on the
// host's call stack by each pass, and stops where that stack gives out.
const wrap = (expression) =>
  `component A(n: Int, s: String, on: Bool) { view { Text("{${expression}}") } }`;
const view = (body) =>
  `component A(n: Int, s: String, on: Bool) { view { ${body} } }`;
const nests = {
  "terms in a + b + c": (k) => wrap(Array(k).fill("n").join(" + ")),
  "terms in a && b && c": (k) =>
    view(`if ${Array(k).fill("on").join(" && ")} { Text("y") }`),
  "terms in s + s + s": (k) => view(`Text(${Array(k).fill("s").join(" + ")})`),
  "calls in s.trim().trim()": (k) => view(`Text(s${".trim()".repeat(k)})`),
  "calls in f(f(f(n)))": (k) =>
    "fn f(n: Int) -> Int = n + 1\n" +
    wrap("f(".repeat(k) + "n" + ")".repeat(k)),
  parentheses: (k) => wrap("(".repeat(k) + "n" + ")".repeat(k)),
  "parentheses round a sum": (k) =>
    wrap("(".repeat(k) + "n" + " + 1)".repeat(k)),
  "arms in if, else if": (k) =>
    view(
      'if n == 0 { Text("0") }' +
        seq(k, (i) => ` else if n == ${i + 1} { Text("${i}") }`).join("") +
        ' else { Text("x") }',
    ),
  "arms in a match on text, for a value": (k) =>
    wrap(`match s { ${seq(k, (i) => `"${i}" => ${i}`).join(" ")} else => 0 }`),
  "arms in a match on text, in a view": (k) =>
    view(
      `match s { ${seq(k, (i) => `"${i}" => Text("${i}")`).join(" ")} else => Text("x") }`,
    ),
  "arms in an if value": (k) =>
    wrap(seq(k, (i) => `if n == ${i} { ${i} } else `).join("") + "{ 0 }"),
  "containers inside containers": (k) =>
    view("Column { ".repeat(k) + 'Text("x")' + " }".repeat(k)),
};
const deepest = (make) => {
  const works = (k) => {
    try {
      emitReact(compile(make(k)));
      return true;
    } catch (error) {
      if (error.code === "E0102" || error instanceof RangeError) return false;
      throw error;
    }
  };
  let low = 16;
  let high = 262144;
  if (works(high)) return high;
  while (high - low > Math.max(8, low >> 5)) {
    const middle = (low + high) >> 1;
    if (works(middle)) low = middle;
    else high = middle;
  }
  return low;
};
const depth = Object.entries(nests).map(([name, make]) => ({
  nesting: name,
  compiles: deepest(make),
}));
console.table(depth);
writeFileSync(
  fileURLToPath(
    new URL("./measurements/compiler-scale/depth.json", import.meta.url),
  ),
  JSON.stringify({ node: process.version, depth }, null, 2) + "\n",
);
console.table(
  rows.map((row) => ({
    case: row.case,
    stage: row.stage,
    ms: row.ms.join(" / "),
    last: row.lastDoubling,
  })),
);
writeFileSync(
  fileURLToPath(
    new URL("./measurements/compiler-scale/scale.json", import.meta.url),
  ),
  JSON.stringify({ node: process.version, rows }, null, 2) + "\n",
);
