// What it costs a page to carry one copy of Frame's runtime for each module.
// A module built alone with the CLI holds its own copy. The Vite plugin shares
// one. Both are built here from the same sources, and each is loaded and
// mounted for the first time on a page that already has React warm, so the
// difference is the repeated runtime and nothing else.
import { gzipSync } from "node:zlib";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { launch } from "./browser.mjs";
import { median } from "./harness.mjs";
import { compile } from "../../frame/src/check.mjs";
import { emitReact, runtimePrefix } from "../../frame/src/web.mjs";

const names = [
  "Counter",
  "Score",
  "Gate",
  "Quote",
  "ChildCounter",
  "ConditionalCounter",
];
const smoke = process.argv.includes("--smoke");
const pages = smoke ? 1 : 8;
const samples = smoke ? 2 : 6;
const counts = smoke ? [2] : [1, 2, 4, 6];
const rates = smoke ? [1] : [1, 4];
const runtime = fileURLToPath(new URL("../../frame/src/", import.meta.url));

// React is loaded once as a global, so a sample times Frame's code alone.
const globals = {
  name: "react-globals",
  setup(b) {
    b.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, (a) => ({
      path: a.path,
      namespace: "global",
    }));
    b.onLoad({ filter: /.*/, namespace: "global" }, (a) => ({
      contents:
        "module.exports = window.__react[" + JSON.stringify(a.path) + "]",
    }));
  },
};
const pack = async (contents, plugins) =>
  (
    await build({
      stdin: { contents, resolveDir: process.cwd(), loader: "tsx" },
      bundle: true,
      write: false,
      minify: true,
      format: "iife",
      jsx: "automatic",
      legalComments: "none",
      define: { "process.env.NODE_ENV": '"production"' },
      plugins,
    })
  ).outputFiles[0].text;

const react = await pack(
  `import * as a from 'react'
import * as b from 'react-dom'
import * as c from 'react-dom/client'
import * as d from 'react/jsx-runtime'
window.__react = { react: a, 'react-dom': b, 'react-dom/client': c, 'react/jsx-runtime': d }`,
  [],
);

const programs = names.map((name) =>
  compile(readFileSync(name + ".frame", "utf8")),
);
async function page(count, shared) {
  const designs = new Map();
  const registerDesign = (design) => {
    const name = "design/" + designs.size + ".mjs";
    designs.set(name, "export default " + JSON.stringify(design));
    return runtimePrefix + name;
  };
  const builds = programs
    .slice(0, count)
    .map((ir) =>
      emitReact(
        ir,
        shared ? { vite: { dev: false, registerDesign } } : undefined,
      ),
    );
  for (const text of builds)
    if (text.includes(runtimePrefix) !== shared)
      throw Error("A module did not build as asked");
  const frame = {
    name: "frame",
    setup(b) {
      b.onResolve({ filter: /^bench:/ }, (a) => ({
        path: a.path.slice(6),
        namespace: "fixture",
      }));
      b.onLoad({ filter: /.*/, namespace: "fixture" }, (a) => ({
        contents: builds[a.path],
        loader: "js",
        resolveDir: process.cwd(),
      }));
      // The same two rules the Vite plugin applies to the shared runtime.
      b.onResolve({ filter: /^virtual:frame-language\/runtime\// }, (a) => {
        const name = a.path.slice(runtimePrefix.length);
        return designs.has(name)
          ? { path: name, namespace: "design" }
          : { path: runtime + name, sideEffects: false };
      });
      b.onLoad({ filter: /.*/, namespace: "design" }, (a) => ({
        contents: designs.get(a.path),
      }));
    },
  };
  const imports = builds
    .map((_, i) => `import P${i} from 'bench:${i}'`)
    .join("\n");
  const list = builds.map((_, i) => "P" + i).join(",");
  return pack(
    `${imports}
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
window.__mount = () => {
  const roots = [${list}].map((P) => {
    const node = document.body.appendChild(document.createElement('div'))
    const root = createRoot(node)
    flushSync(() => root.render(<P />))
    if (!node.querySelector('button')) throw Error('A component did not render')
    return () => (root.unmount(), node.remove())
  })
  return () => roots.forEach((stop) => stop())
}`,
    [globals, frame],
  );
}

const size = (text) => ({
  min: Buffer.byteLength(text),
  gzip: gzipSync(text, { level: 9 }).length,
});
const report = {
  frame: JSON.parse(readFileSync("../../frame/package.json", "utf8")).version,
  react: JSON.parse(readFileSync("node_modules/react/package.json", "utf8"))
    .version,
  node: process.version,
  engine: process.env.ENGINE || "chromium",
  components: names,
  pages,
  samples,
  units: { size: "bytes of Frame code, without React", time: "milliseconds" },
  rows: [],
};
const browser = await launch();
report.browser = browser.version();
try {
  for (const count of counts) {
    const code = {
      apart: await page(count, false),
      shared: await page(count, true),
    };
    const row = {
      modules: count,
      apart: size(code.apart),
      shared: size(code.shared),
      cpu: {},
    };
    for (const rate of rates) {
      const times = {
        apart: { load: [], mount: [] },
        shared: { load: [], mount: [] },
      };
      for (let p = 0; p < pages; p++) {
        const tab = await browser.newPage();
        const errors = [];
        tab.on("pageerror", (error) => errors.push(error.message));
        await tab.setContent("<body></body>");
        await tab.addScriptTag({ content: react });
        await tab.evaluate((source) => {
          window.__code = source;
          // Warm React itself, which both builds share.
          const { createRoot } = window.__react["react-dom/client"];
          const { flushSync } = window.__react["react-dom"];
          const { jsx } = window.__react["react/jsx-runtime"];
          for (let i = 0; i < 50; i++) {
            const root = createRoot(document.createElement("div"));
            flushSync(() => root.render(jsx("button", { children: i })));
            root.unmount();
          }
          let serial = 0;
          // A new comment makes the text new, so nothing compiled earlier is reused.
          window.__sample = (kind) => {
            const text = window.__code[kind] + "\n//" + ++serial;
            const start = performance.now();
            (0, eval)(text);
            const loaded = performance.now();
            const stop = window.__mount();
            const mounted = performance.now();
            stop();
            return [loaded - start, mounted - loaded];
          };
        }, code);
        if (engine() === "chromium" && rate > 1) {
          const session = await tab.context().newCDPSession(tab);
          await session.send("Emulation.setCPUThrottlingRate", { rate });
        }
        for (let s = 0; s < samples; s++)
          for (const kind of (p + s) % 2
            ? ["apart", "shared"]
            : ["shared", "apart"]) {
            const [load, mount] = await tab.evaluate(
              (k) => window.__sample(k),
              kind,
            );
            times[kind].load.push(load);
            times[kind].mount.push(mount);
          }
        if (errors.length) throw Error(errors[0]);
        await tab.close();
      }
      const mid = (kind) => ({
        load: +median(times[kind].load).toFixed(3),
        mount: +median(times[kind].mount).toFixed(3),
      });
      row.cpu[rate + "x"] = { apart: mid("apart"), shared: mid("shared") };
    }
    report.rows.push(row);
  }
} finally {
  await browser.close();
}
function engine() {
  return process.env.ENGINE || "chromium";
}
if (!smoke)
  writeFileSync(
    process.argv[2] ?? "runtime-repeat.json",
    JSON.stringify(report, null, 2) + "\n",
  );
for (const row of report.rows) {
  console.log(
    String(row.modules).padStart(2),
    "modules · min",
    row.apart.min,
    "apart",
    row.shared.min,
    "shared · gzip",
    row.apart.gzip,
    row.shared.gzip,
  );
  for (const [rate, t] of Object.entries(row.cpu)) {
    const total = (x) => +(x.load + x.mount).toFixed(3);
    console.log(
      "   cpu",
      rate.padEnd(3),
      "load",
      t.apart.load,
      t.shared.load,
      "· first mount",
      t.apart.mount,
      t.shared.mount,
      "· total",
      total(t.apart),
      total(t.shared),
      "· extra",
      +(total(t.apart) - total(t.shared)).toFixed(3),
    );
  }
}
