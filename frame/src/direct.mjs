import { emitLocalCSS } from './design.mjs'

// Only emit code for a fully recognized tree. Never splice source identifiers
// into JavaScript. Integer operations follow scalarBinary's Int32 rules.
const quote = (x) => JSON.stringify(x).replace(/</g, '\\u003c')
const skip = Symbol()
export function directModule(ir, plan, fallback) {
  let reason = 'unsupported expression, view or action'
  function need(ok, detail) {
    if (!ok) {
      if (detail) reason = detail
      throw skip
    }
  }
  try {
    need(plan, 'the component needs the general renderer')
    need(!ir.design, 'the component uses a design system')
    need(!plan.rows, 'the component has keyed rows')
    need(!plan.writes, 'the component has server writes')
    need(ir.components.length === 1, 'the program has multiple components')
    const c = ir.components[0]
    const names = new Map(),
      actions = new Map(),
      init = [],
      checks = [],
      refs = []
    const fields = new Set(c.fields.map((f) => f.name))
    const lookup = (e, table = names) => {
      need(e?.k === 'ref' && e.path.length === 1 && table.has(e.path[0]))
      return table.get(e.path[0])
    }
    // Count the whole eligible tree conservatively, including initialization.
    // No accepted expression can fail partway through a transaction.
    let remaining = 4096
    function scalar(e, initial = false) {
      need(--remaining >= 0 && (e?.type === 'Int' || e?.type === 'Bool'))
      if (e.k === 'literal') return quote(e.value)
      if (e.k === 'ref') {
        if (!initial) need(fields.has(e.path[0]), 'a live binding reads a prop')
        return lookup(e)
      }
      if (e.k === 'unary') {
        const a = scalar(e.a, initial)
        need(e.op === '!' || e.op === '-')
        return e.op === '!' ? '(!' + a + ')' : '(-(' + a + ')|0)'
      }
      if (e.k === 'choose')
        return (
          '(' +
          scalar(e.test, initial) +
          '?' +
          scalar(e.yes, initial) +
          ':' +
          scalar(e.no, initial) +
          ')'
        )
      need(e.k === 'binary')
      const a = scalar(e.a, initial),
        b = scalar(e.b, initial)
      if (e.op === '*') return 'Math.imul(' + a + ',' + b + ')'
      if (e.op === '+' || e.op === '-') return '((' + a + e.op + '(' + b + '))|0)'
      need(['<', '<=', '>', '>=', '==', '!=', '&&', '||'].includes(e.op))
      const op = e.op === '==' || e.op === '!=' ? e.op + '=' : e.op
      return '(' + a + op + b + ')'
    }
    c.params.forEach((p, i) => {
      need(
        (p.type === 'Int' || p.type === 'Bool') &&
          p.init?.k === 'literal' &&
          !['style', 'className', 'frameMode', 'frameTheme', 'partProps'].includes(p.name)
      )
      const param = 'p' + i
      names.set(p.name, param)
      const name = quote(p.name)
      const bad = p.type === 'Int' ? param + '!==(' + param + '|0)' : 'typeof ' + param + '!=="boolean"'
      checks.push(
        'const ' +
          param +
          '=Object.hasOwn(props,' +
          name +
          ') && props[' +
          name +
          ']!==undefined?props[' +
          name +
          ']:' +
          scalar(p.init),
        'if(' + bad + ') throw TypeError("Expected a ' + p.type + ' value")'
      )
    })
    const derived = []
    c.fields.forEach((f, i) => {
      need(f.k === 'state' || f.k === 'let')
      // Prop reads are only valid as state initializers. Capturing a live prop
      // here would make a parent update silently use the first render's value.
      const rhs = scalar(f.value, f.k === 'state')
      const code = 's' + i + '=' + rhs
      init.push('let ' + code)
      if (f.k === 'let') derived.push({ i, code, mask: plan.derived[derived.length] })
      names.set(f.name, 's' + i)
    })
    c.actions.forEach((a, i) => {
      need(!a.single && !a.params.length && a.steps.length === 1 && a.steps[0].k === 'edit')
      actions.set(a.name, 'a' + i)
    })
    function label(e) {
      need(e?.k === 'format')
      let length = 0
      const parts = e.parts.map((x) => {
        length += typeof x === 'string' ? x.length : 11
        return typeof x === 'string' ? quote(x) : scalar(x)
      })
      need(length <= 65536)
      return ['""', ...parts].join('+')
    }
    // Expand transitive let dependencies once, in declaration order. Each
    // handler computes all dependent fields before writing any DOM node.
    const bit = (i) => 1 << (c.params.length + i)
    const updates = c.fields.map(() => [])
    const dirty = c.fields.map((field, j) => {
      if (field.k !== 'state') return 0
      let mask = bit(j)
      for (const item of derived) {
        if (!(item.mask & mask)) continue
        mask |= bit(item.i)
        updates[j].push(item.code)
      }
      return mask
    })
    function sync(i, code) {
      updates.forEach((list, j) => {
        if (plan.views[i] & dirty[j]) list.push(code)
      })
    }
    function ref(name, code) {
      refs.push('let ' + name)
      return 'node=>{' + name + '=node;if(node){' + code + '}}'
    }
    let index = 0
    function draw(v) {
      const i = index++
      need(i < 128, 'more than 128 views')
      need(!v.key)
      need(v.k === 'widget' && !v.part && !v.appearance?.length && !v.mode && !v.skin)
      const args = Object.fromEntries(v.args.map((a) => [a.name, a.value]))
      const attrs = '"data-frame-node":' + v.at + ',className:' + quote('frame-' + v.name.toLowerCase())
      const n = 'n' + i
      if (v.children) {
        need(!v.args.length && ['Column', 'Row', 'Grid'].includes(v.name))
        return `h("div",{${attrs}},${v.children.map(draw).join(',')})`
      }
      if (v.name === 'Toggle') {
        need(
          v.args.length === 2 &&
            args.value?.k === 'bind' &&
            args.label?.k === 'format' &&
            args.label.parts.every((x) => typeof x === 'string')
        )
        const s = lookup(args.value.ref)
        const input = `if(${n}.checked!==${s})${n}.checked=${s};${n}.defaultChecked=${s}`
        sync(i, `if(${n}){${input}}`)
        return `h("label",{${attrs}},${label(args.label)},h("input",{type:"checkbox",defaultChecked:${s},
          ref:${ref(n, input)},onChange:e=>{${s}=e.currentTarget.checked;update${s}()}}))`
      }
      if (v.name === 'Slider') {
        need(plan.direct?.includes(i) && v.args.length === 3 && args.value.k === 'bind')
        // The ordinary evaluator rejects a descending range when it is read.
        // Let it retain that error and source location instead of relying on
        // the browser to reconcile incompatible min and max attributes.
        need(
          args.range?.op === '..' && args.range.a.value <= args.range.b.value,
          'the slider range must ascend'
        )
        const s = scalar(args.value.ref),
          l = label(args.label),
          o = 'o' + i
        const change = s + '=e.currentTarget.valueAsNumber;update' + s + '()'
        const input =
          'if(' +
          n +
          '.valueAsNumber!==' +
          s +
          ')' +
          n +
          '.value=String(' +
          s +
          ');' +
          n +
          '.defaultValue=String(' +
          s +
          ')'
        const output = o + '.textContent=String(' + s + ')'
        sync(i, 'if(' + n + '){' + input + '}if(' + o + '){' + output + '}')
        return `h("label",{${attrs}},h("span",{},${l}),h("input",{type:"range","aria-label":${l},
          min:${scalar(args.range.a)},max:${scalar(args.range.b)},step:1,defaultValue:${s},
          ref:${ref(n, input)},onChange:e=>{${change}}}),h("output",{ref:${ref(o, output)}},${s}))`
      }
      const button = v.name === 'Button'
      need(
        (button && v.args.length === 2) || (['Title', 'Text'].includes(v.name) && v.args.length === 1)
      )
      const value = label(button ? args.label : args.text)
      const extra = button ? ',type:"button",onClick:' + lookup(args.onPress, actions) : ''
      const write = n + '.textContent=' + value
      // Dynamic labels always contain a scalar, so they cannot go empty.
      // Reuse the text node on every subsequent change.
      sync(
        i,
        'if(' +
          n +
          '?.firstChild){' +
          n +
          '.firstChild.data=' +
          value +
          '}else if(' +
          n +
          '){' +
          write +
          '}'
      )
      return `h("${button ? 'button' : v.name === 'Title' ? 'h2' : 'span'}",{${attrs}${extra},ref:${ref(n, 'if(node.textContent!==(' + value + ')){' + write + '}')}},${value})`
    }
    const views = c.views.map(draw)
    const handlers = c.actions.map((a) => {
      const edits = a.steps[0].changes
      need(edits.length === 1, 'an edit has more than one assignment')
      const edit = edits[0],
        s = lookup(edit.target)
      need(fields.has(edit.target.path[0]) && ['=', '+=', '-='].includes(edit.op))
      const rhs = scalar(edit.value)
      const expr = edit.op === '=' ? rhs : '(' + s + edit.op[0] + '(' + rhs + '))|0'
      return 'function ' + actions.get(a.name) + '(){' + s + '=' + expr + ';update' + s + '()}'
    })
    return `import {createElement as h,useState,Fragment} from "react"
export const cssText=${quote(emitLocalCSS(ir))}
export function configure(options={}) {
  if(options.onProfile) throw TypeError("Build without --direct to enable update profiling")
  return function DirectFrame(props) {
    ${checks.join('\n    ')}
    const [children]=useState(()=>{
      ${[...init, ...refs, ...handlers].join('\n      ')}
      ${updates.map((u, j) => (dirty[j] ? 'function updates' + j + '(){' + u.join(';') + '}' : '')).join('\n      ')}
      return h(Fragment,null,${views.join(',\n        ')})
    })
    return h("div",{className:["frame-component",props.className].filter(Boolean).join(" "),
      "data-frame":${quote(c.name)},style:props.style,
      "data-frame-mode":["light","dark","auto"].includes(props.frameMode)?props.frameMode:undefined},
      options.stylesheet===false?null:h("style",{"data-frame-css":${quote(c.name)}},cssText),children)
  }
}
export default configure()
`
  } catch (error) {
    if (error !== skip) throw error
    fallback?.(reason)
  }
}
