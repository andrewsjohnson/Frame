// Update and hydration time for Gate, whose buttons turn on and off and whose
// actions edit several fields. The same Frame source is built with and without
// --direct and compared with a hand-written memoized React component. Each
// fresh page rotates the three builds, and every timed step checks what is shown.
import { bundle, median } from "./harness.mjs";
import { launch } from "./browser.mjs";
import { compile } from "../../frame/src/check.mjs";
import { emitReact } from "../../frame/src/web.mjs";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { createElement as h, Fragment } from "react";
import { renderToString } from "react-dom/server";
import assert from "node:assert/strict";

const read = (f) => readFileSync(f, "utf8");
const ir = compile(read("Gate.frame"));
const sources = {
  Direct: emitReact(ir, { direct: true }),
  Current: emitReact(ir),
  Memo: read("GateMemo.tsx"),
};
assert.match(sources.Direct, /function DirectFrame/);
const ids = Object.keys(sources);
const report = {
  frame: JSON.parse(read("../../frame/package.json")).version,
  react: JSON.parse(read("node_modules/react/package.json")).version,
  node: process.version,
  engine: process.env.ENGINE || "chromium",
  rounds: 6,
  batches: 24,
  warmup: 6,
  count: 400,
  copies: 300,
  hydrations: 9,
  units: {
    press: "microseconds per press",
    hydrate: "milliseconds for 300 copies",
  },
  samples: { press: [], hydrate: [] },
};

// Server markup. Direct hydrates the ordinary Frame markup, as it does in use.
const dir = mkdtempSync("./.gate-");
const html = {};
try {
  writeFileSync(dir + "/Current.mjs", sources.Current);
  const memo = await build({
    stdin: { contents: sources.Memo, resolveDir: process.cwd(), loader: "tsx" },
    bundle: true,
    write: false,
    format: "esm",
    jsx: "automatic",
    external: ["react", "react/jsx-runtime"],
  });
  writeFileSync(dir + "/Memo.mjs", memo.outputFiles[0].text);
  const many = (App) =>
    renderToString(
      h(
        Fragment,
        null,
        Array.from({ length: report.copies }, (_, key) =>
          h(App, { key, start: 0 }),
        ),
      ),
    );
  const { default: Current } = await import(
    process.cwd() + "/" + dir + "/Current.mjs"
  );
  const { default: Memo } = await import(
    process.cwd() + "/" + dir + "/Memo.mjs"
  );
  html.Current = html.Direct = many(Current);
  html.Memo = many(Memo);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const script = (
  await bundle(
    sources,
    ids.map((id) => "import " + id + " from 'bench:" + id + "'").join("\n") +
      `
 import {createRoot, hydrateRoot} from 'react-dom/client'
 import {flushSync} from 'react-dom'
 import {useLayoutEffect} from 'react'
 const apps={Direct,Current,Memo}
 window.mountAll=()=>flushSync(()=>Object.entries(apps).forEach(([id,A])=>createRoot(document.getElementById(id)).render(<A/>)))
 window.mismatches=[]
 function Done({done}){ useLayoutEffect(()=>{done()},[]); return null }
 window.hydrate=(id,copies)=>new Promise(done=>{
   const A=apps[id], el=document.getElementById('h'+id), first=el.querySelector('button')
   const start=performance.now()
   hydrateRoot(el,<>{Array.from({length:copies},(_,key)=><A key={key} start={0}/>)}<Done done={()=>done([performance.now()-start, el.querySelector('button')===first])}/></>,
     {onRecoverableError:e=>window.mismatches.push(id+': '+e.message)})
 })`,
  )
).text;

const press = async ({ ids, round, batches, count, warmup }) => {
  window.mountAll();
  const data = {};
  const roots = ids.map((id) => {
    const [sell, restock] = document.querySelectorAll("#" + id + " button");
    data[id] = [];
    return {
      id,
      sell,
      restock,
      title: document.querySelector("#" + id + " h2"),
      sold: 0,
    };
  });
  for (let batch = -warmup; batch < batches; batch++) {
    for (let k = 0; k < 3; k++) {
      const index = (batch + warmup + round + k) % 3;
      const r = roots[round % 2 ? 2 - index : index];
      const start = performance.now();
      for (let j = 0; j < count; j++) {
        // Sell the last one, which closes. Restock, which reopens. Sell one.
        for (const button of [r.sell, r.restock, r.sell]) {
          if (button.disabled) throw Error("closed " + r.id);
          button.click();
          await Promise.resolve();
        }
        r.sold += 2;
        if (
          r.title.textContent !== "1 left, " + r.sold + " sold" ||
          r.restock.disabled !== true
        )
          throw Error("stale " + r.id + " " + r.title.textContent);
      }
      const us = ((performance.now() - start) * 1000) / (count * 3);
      if (batch >= 0) data[r.id].push(us);
    }
  }
  return data;
};

const errors = [];
const browser = await launch();
report.browser = browser.version();
try {
  for (let round = 0; round < report.rounds; round++) {
    const page = await browser.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setContent(
      "<!doctype html>" +
        ids.map((id) => '<section id="' + id + '"></section>').join(""),
    );
    await page.addScriptTag({ content: script });
    report.samples.press.push(
      await page.evaluate(press, { ...report, samples: null, ids, round }),
    );
    await page.close();
    assert.deepEqual(errors, []);
    console.log("Press round", round + 1);
  }
  // One fresh page for each hydration, so no build inherits a warm page.
  for (let round = 0; round < report.hydrations; round++) {
    const sample = {};
    for (let k = 0; k < 3; k++) {
      const id = ids[(round + k) % 3];
      const page = await browser.newPage();
      page.on("pageerror", (e) => errors.push(e.message));
      await page.setContent(
        '<!doctype html><section id="h' + id + '">' + html[id] + "</section>",
      );
      await page.addScriptTag({ content: script });
      const [ms, kept] = await page.evaluate(
        ([id, copies]) => window.hydrate(id, copies),
        [id, report.copies],
      );
      assert.equal(kept, true, id + " replaced its markup");
      assert.deepEqual(await page.evaluate(() => window.mismatches), []);
      // The hydrated copies have to work.
      const shown = await page.evaluate((id) => {
        const el = document.getElementById("h" + id);
        const [sell, restock] = el.querySelectorAll("button");
        if (!sell.disabled || restock.disabled) return "wrong start";
        restock.click();
        return new Promise((done) =>
          setTimeout(() => done(el.querySelector("h2").textContent), 0),
        );
      }, id);
      assert.equal(shown, "2 left, 0 sold", id);
      sample[id] = ms;
      await page.close();
    }
    report.samples.hydrate.push(sample);
    assert.deepEqual(errors, []);
    console.log("Hydration round", round + 1);
  }
} finally {
  await browser.close();
}
report.summary = { press: {}, hydrate: {} };
for (const id of ids) {
  const medians = report.samples.press.map((run) => median(run[id]));
  report.summary.press[id] = { us: median(medians), medians };
  const runs = report.samples.hydrate.map((run) => run[id]);
  report.summary.hydrate[id] = { ms: median(runs), runs };
}
const wins = (kind, a, b, pick) =>
  report.samples[kind].filter((run) => pick(run[a]) < pick(run[b])).length;
report.summary.directFasterThan = {
  press: {
    Current: wins("press", "Direct", "Current", median),
    Memo: wins("press", "Direct", "Memo", median),
  },
  hydrate: {
    Current: wins("hydrate", "Direct", "Current", (x) => x),
    Memo: wins("hydrate", "Direct", "Memo", (x) => x),
  },
};
console.log(JSON.stringify(report.summary, null, 1));
writeFileSync(
  process.argv[2] ?? "direct-gate-results.json",
  JSON.stringify(report, null, 2) + "\n",
);
