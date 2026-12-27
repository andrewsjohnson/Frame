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
      need(--remaining >= 0, 'more than 4,096 expression steps')
      need(
        e?.type === 'Int' || e?.type === 'Bool',
        'a value that is not an Int or a Bool' + (e?.type ? ', here ' + e.type : '')
      )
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
      // Direct writes each operator inside the one after it, and a browser
      // reads only so much nesting, so the general renderer takes a long chain.
      if (e.k === 'chain') {
        need(e.links.length <= 128, 'a chain of more than 128 operators')
        // Each operator is a step and has an Int or a Bool, as it does alone.
        need((remaining -= e.links.length - 1) >= 0, 'more than 4,096 expression steps')
        return e.links.reduce(
          (a, link) => {
            need(link.type === 'Int' || link.type === 'Bool')
            return operator(link.op, a, scalar(link.b, initial))
          },
          scalar(e.first, initial)
        )
      }
      need(e.k === 'binary', 'an expression Direct does not write, such as a call')
      return operator(e.op, scalar(e.a, initial), scalar(e.b, initial))
    }
    function operator(op, a, b) {
      need(!['/', '%'].includes(op), 'division, which can fail')
      if (op === '*') return 'Math.imul(' + a + ',' + b + ')'
      if (op === '+' || op === '-') return '((' + a + op + '(' + b + '))|0)'
      need(['<', '<=', '>', '>=', '==', '!=', '&&', '||'].includes(op))
      return '(' + a + (op === '==' || op === '!=' ? op + '=' : op) + b + ')'
    }
    c.params.forEach((p, i) => {
      need(
        (p.type === 'Int' || p.type === 'Bool') &&
          p.init?.k === 'literal' &&
          !['style', 'className', 'frameMode', 'frameTheme', 'partProps'].includes(p.name),
        'the input ' + p.name + ' is not an Int or a Bool with a written default'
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
      need(f.k === 'state' || f.k === 'let', 'the field ' + f.name + ' is not state or let')
      // Prop reads are only valid as state initializers. Capturing a live prop
      // here would make a parent update silently use the first render's value.
      const rhs = scalar(f.value, f.k === 'state')
      const code = 's' + i + '=' + rhs
      init.push('let ' + code)
      if (f.k === 'let') derived.push({ i, code, mask: plan.derived[derived.length] })
      names.set(f.name, 's' + i)
    })
    c.actions.forEach((a, i) => {
      need(
        !a.single && !a.params.length && a.steps.length === 1 && a.steps[0].k === 'edit',
        'the action ' + a.name + ' takes an input or does more than one edit'
      )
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
    // Remember what each field redraws, so an edit of several fields can do
    // each piece of work once.
    const redraws = c.fields.map(() => [])
    function sync(i, code) {
      updates.forEach((list, j) => {
        if (!(plan.views[i] & dirty[j])) return
        list.push(code)
        redraws[j].push(code)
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
      need(!v.key && v.k === 'widget', 'a view that appears or repeats, such as if or for')
      need(!v.part && !v.appearance?.length && !v.mode && !v.skin, 'a styled view')
      const args = Object.fromEntries(v.args.map((a) => [a.name, a.value]))
      const attrs = '"data-frame-node":' + v.at + ',className:' + quote('frame-' + v.name.toLowerCase())
      const n = 'n' + i
      if (v.children) {
        need(
          !v.args.length && ['Column', 'Row', 'Grid'].includes(v.name),
          'the layout ' + v.name + ' or its arguments'
        )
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
      const gated = button && v.args.length === 3 && !!args.enabled
      need(
        (button && (v.args.length === 2 || gated)) ||
          (['Title', 'Text'].includes(v.name) && v.args.length === (v.level ? 2 : 1)),
        'the control ' + v.name + ' or one of its arguments'
      )
      const value = label(button ? args.label : args.text)
      const press = button ? lookup(args.onPress, actions) : ''
      // React decides whether a button can be pressed from the props it first
      // saw, and Direct never draws again. So a button that can change takes its
      // presses from the browser, which reads the live state.
      const off = gated ? '(!' + scalar(args.enabled) + ')' : ''
      const able = gated ? n + '.disabled=' + off + ';' : ''
      const extra = !button
        ? ''
        : gated
          ? ',type:"button",disabled:' + off
          : ',type:"button",onClick:' + press
      const write = n + '.textContent=' + value
      if (gated) sync(i, 'if(' + n + '){' + able + '}')
      // Dynamic labels always contain a scalar, so they cannot go empty.
      // Reuse the text node on every subsequent change. A caption that never
      // changes is left alone when only the button's state does.
      const fixed = (button ? args.label : args.text).parts.every((x) => typeof x === 'string')
      if (!(gated && fixed))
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
      // A script can still send a press to a disabled button, so check again.
      const attach = gated ? able + n + '.onclick=()=>{if(!' + n + '.disabled)' + press + '()};' : ''
      return `h("${button ? 'button' : v.name === 'Title' ? 'h' + (v.level ?? 2) : 'span'}",{${attrs}${extra},ref:${ref(n, attach + 'if(node.textContent!==(' + value + ')){' + write + '}')}},${value})`
    }
    const views = c.views.map(draw)
    const handlers = c.actions.map((a) => {
      const edits = a.steps[0].changes
      need(edits.length >= 1 && edits.length <= 16, 'an edit has more than 16 assignments')
      // Assignments run in order, each reading what the ones before it wrote.
      // None can fail, so the whole edit happens or none of it is reached.
      const changed = []
      const writes = edits.map((edit) => {
        const s = lookup(edit.target)
        need(
          fields.has(edit.target.path[0]) && ['=', '+=', '-=', '*='].includes(edit.op),
          'an assignment other than =, +=, -= or *= to a field'
        )
        const j = c.fields.findIndex((f) => f.name === edit.target.path[0])
        need(c.fields[j].k === 'state')
        if (!changed.includes(j)) changed.push(j)
        const rhs = scalar(edit.value)
        if (edit.op === '*=') return s + '=Math.imul(' + s + ',' + rhs + ')'
        return s + '=' + (edit.op === '=' ? rhs : '(' + s + edit.op[0] + '(' + rhs + '))|0')
      })
      if (changed.length === 1)
        return (
          'function ' + actions.get(a.name) + '(){' + writes.join(';') + ';updates' + changed[0] + '()}'
        )
      // Work out every dependent value first, in the order they are declared,
      // then touch each part of the page once.
      const mask = changed.reduce((all, j) => all | dirty[j], 0)
      const lets = derived.filter((item) => mask & bit(item.i)).map((item) => item.code)
      const draws = [...new Set(changed.flatMap((j) => redraws[j]))]
      return 'function ' + actions.get(a.name) + '(){' + [...writes, ...lets, ...draws].join(';') + '}'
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
