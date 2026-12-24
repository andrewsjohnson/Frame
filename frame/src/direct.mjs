import { localPlan } from './local-plan.mjs'
import { emitLocalCSS } from './design.mjs'

// Only emit code for a fully recognized tree. Never splice source identifiers
// into JavaScript. Integer operations follow scalarBinary's Int32 rules.
const quote = (x) => JSON.stringify(x).replace(/</g, '\\u003c')
const skip = Symbol()
export function directModule(ir, plan, fallback, allowLists = true) {
  let reason = 'unsupported expression, view or action'
  function need(ok, detail) {
    if (!ok) {
      if (detail) reason = detail
      throw skip
    }
  }
  try {
    need(!ir.design, 'the component uses a design system')
    need(ir.components.length === 1, 'the program has multiple components')
    const c = ir.components[0]
    // A membership edit disqualifies the regular local renderer. Check these
    // actions separately and reuse the planner for the *unchanged* view. The
    // stripped plan never goes to the fallback or replaces the original IR.
    if (!plan && allowLists && c.actions.length && c.fields[0]?.type.startsWith('List<')) {
      const actions = c.actions.map((a) => ({ ...a, steps: [{ k: 'edit', changes: [] }] }))
      const shape = localPlan({ ...ir, components: [{ ...c, actions }] })
      need(shape?.rows, 'the keyed screen needs the general renderer')
      return keyedRows(ir, c, shape, need)
    }
    need(plan, 'the component needs the general renderer')
    need(!plan.writes, 'the component has server writes')
    if (plan.rows) return keyedRows(ir, c, plan, need)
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
      if (e.k === 'call') {
        need(e.target === 'builtin' && ['min', 'max', 'clamp'].includes(e.name))
        const [x, y, z] = e.args.map((arg) => scalar(arg.value, initial))
        if (e.name === 'clamp') return `Math.min(${z},Math.max(${y},${x}))`
        return `Math.${e.name}(${x},${y})`
      }
      need(e.k === 'binary')
      const a = scalar(e.a, initial),
        b = scalar(e.b, initial)
      if (e.op === '*') return 'Math.imul(' + a + ',' + b + ')'
      if (e.op === '/' || e.op === '%') {
        // A zero divisor must report the original Frame site and roll back
        // the whole edit. Leave potentially failing expressions to that path.
        const divisor = e.b.k === 'unary' && e.b.op === '-' ? e.b.a : e.b
        need(divisor.k === 'literal' && divisor.value !== 0, 'the divisor may be zero')
        return '((' + a + e.op + '(' + b + '))|0)'
      }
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
    const patches = []
    const updateNames = new Map()
    const states = new Map(c.fields.map((f, i) => [f.name, f.k === 'state' ? bit(i) : 0]))
    function update(mask) {
      need(mask)
      if (!updateNames.has(mask)) updateNames.set(mask, 'updates' + updateNames.size)
      return updateNames.get(mask) + '()'
    }
    function writeUpdate([mask, name]) {
      const body = []
      for (const item of derived) {
        if (!(item.mask & mask)) continue
        mask |= bit(item.i)
        body.push(item.code)
      }
      for (const [deps, code] of patches) if (deps & mask) body.push(code)
      return 'function ' + name + '(){' + body.join(';') + '}'
    }
    function sync(i, code) {
      if (plan.views[i]) patches.push([plan.views[i], code])
    }
    function ref(name, code) {
      refs.push('let ' + name)
      return 'node=>{' + name + '=node;if(node){' + code + '}}'
    }
    let index = 0,
      branches = false,
      commands = false
    function draw(v) {
      const i = index++
      need(i < 128, 'more than 128 views')
      if (v.k === 'if') {
        need(!v.capture)
        branches = true
        const test = scalar(v.test)
        const slot = 'branch' + i
        refs.push(`const ${slot}=choose(${test})`)
        sync(i, `${slot}.set(${test})`)
        // Give each arm a distinct React identity. Leaves resynchronize
        // their live values on attachment even if edited while hidden.
        const arm = (nodes, key) =>
          nodes.length ? `h(Fragment,{key:"${key}"},${nodes.map(draw).join(',')})` : 'null'
        return `h(Branch,{slot:${slot},yes:${arm(v.yes, 'y')},no:${arm(v.no, 'n')}})`
      }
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
          ref:${ref(n, input)},onChange:e=>{${s}=e.currentTarget.checked;${update(states.get(args.value.ref.path[0]))}}}))`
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
        const change = s + '=e.currentTarget.valueAsNumber;' + update(states.get(args.value.ref.path[0]))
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
        (button && v.args.length === (args.enabled ? 3 : 2)) ||
          (['Title', 'Text', 'ErrorText'].includes(v.name) && v.args.length === 1)
      )
      const value = label(button ? args.label : args.text)
      let extra = v.name === 'ErrorText' ? ',role:"alert"' : ''
      let attach = ''
      if (button) {
        const action = lookup(args.onPress, actions)
        extra = ',type:"button"'
        if (args.enabled) {
          // React filters clicks using the disabled prop at mount. A button
          // initially disabled needs a listener on its stable ancestor.
          const enabled = scalar(args.enabled)
          commands = true
          extra += ',disabled:!(' + enabled + ')'
          attach = `commands.set(node,()=>{if(${enabled})${action}()});node.disabled=!(${enabled});`
          sync(i, `if(${n})${n}.disabled=!(${enabled})`)
        } else extra += ',onClick:' + action
      }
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
      return `h("${button ? 'button' : v.name === 'Title' ? 'h2' : 'span'}",{${attrs}${extra},ref:${ref(n, attach + 'if(node.textContent!==(' + value + ')){' + write + '}')}},${value})`
    }
    const views = c.views.map(draw)
    const handlers = c.actions.map((a) => {
      const edits = a.steps[0].changes
      let mask = 0
      // State assignments are sequential. Recompute derived fields only
      // after all assignments have completed.
      const writes = edits.map((edit) => {
        const s = lookup(edit.target)
        const target = states.get(edit.target.path[0])
        need(target && ['=', '+=', '-=', '*='].includes(edit.op))
        mask |= target
        const rhs = scalar(edit.value)
        const expr =
          edit.op === '='
            ? rhs
            : edit.op === '*='
              ? `Math.imul(${s},${rhs})`
              : '(' + s + edit.op[0] + '(' + rhs + '))|0'
        return s + '=' + expr
      })
      return 'function ' + actions.get(a.name) + '(){' + writes.join(';') + ';' + update(mask) + '}'
    })
    need(updateNames.size <= 128, 'more than 128 distinct edit sets')
    const updates = Array.from(updateNames, writeUpdate).join('\n      ')
    need(updates.length <= 131072, 'expanded updates exceed 131,072 characters')
    return moduleSource(
      ir,
      c,
      checks.join('\n    '),
      `
      ${[...init, ...refs, ...handlers].join('\n      ')}
      ${updates}`,
      views,
      { branches, commands }
    )
  } catch (error) {
    if (error !== skip) throw error
    fallback?.(reason)
  }
}

// Only the conditional node subscribes to React. Its siblings keep their
// original host elements. A dormant arm re-reads the latest slot on mount.
const branchRuntime = `
function choose(value){
  const listeners=new Set()
  return {
    get:()=>value,
    watch(fn){ listeners.add(fn);return ()=>listeners.delete(fn) },
    set(next){
      if(next===value)return
      value=next
      for(const fn of listeners)fn()
    }
  }
}
function Branch({slot,yes,no}){
  return useSyncExternalStore(slot.watch,slot.get,slot.get)?yes:no
}
`

function moduleSource(ir, c, checks, body, views, { branches, commands, rows, changing } = {}) {
  return `import {createElement as h,useState,Fragment${branches || changing ? ',useSyncExternalStore' : ''}} from "react"
${rows ? 'import {jsx,jsxs} from "react/jsx-runtime"' : ''}
${changing ? listRuntime : ''}
${branches ? branchRuntime : ''}
export const cssText=${quote(emitLocalCSS(ir))}
export function configure(options={}) {
  if(options.onProfile) throw TypeError("Build without --direct to enable update profiling")
  return function DirectFrame(props) {
    ${checks}
    const [store]=useState(()=>{
      ${commands ? 'const commands = new WeakMap()' : ''}
      ${body}
      return {
        ${commands ? 'click:e=>{if(!e.target.disabled)commands.get(e.target)?.()},' : ''}
        children:h(Fragment,null,${views.join(',\n        ')})
      }
    })
    return h("div",{className:["frame-component",props.className].filter(Boolean).join(" "),
      "data-frame":${quote(c.name)},style:props.style,${commands ? 'onClick:store.click,' : ''}
      "data-frame-mode":["light","dark","auto"].includes(props.frameMode)?props.frameMode:undefined},
      options.stylesheet===false?null:h("style",{"data-frame-css":${quote(c.name)}},cssText),store.children)
  }
}
export default configure()
`
}

// Snapshot arrays are immutable. A membership edit reconciles the range,
// reusing the same keyed React elements for unchanged records. Checkbox
// edits never notify the range, since only the input and total can change.
const listRuntime = `
function RangeView({read,watch}){
  return useSyncExternalStore(watch,read,read)
}
`

// Generate a bounded validator for this exact primitive record instead of
// shipping the interpreter's recursive value decoder and record schema.
function rowChecks(input, record) {
  const name = quote(input.name)
  const e = (type) => 'throw TypeError(' + quote('Expected a ' + type + ' value') + ')'
  const shape = record.params.map((p) => '!Object.hasOwn(item,' + quote(p.name) + ')').join('||')
  const checks = record.params.map(({ name, type }, i) => {
    const id = 'v' + i
    const bad =
      type === 'String'
        ? `typeof ${id}!=="string"||${id}.length>65536`
        : type === 'Int'
          ? `!Number.isInteger(${id})||${id}!==(${id}|0)`
          : `typeof ${id}!=="boolean"`
    return `const ${id}=item[${quote(name)}]
      if(${bad})${e(type)}`
  })
  const fields = record.params.map(({ name }, i) => quote(name) + ':v' + i)
  return `const input=Object.hasOwn(props,${name})?props[${name}]:undefined
    if(input===undefined)throw new FrameError("R0002",${quote('Missing input ' + input.name)},${input.at},"Supply props or give the parameter a default.")
    if(!Array.isArray(input)||input.length>2048)${e(input.type)}
    const rows=Array.from(input,item=>{
      if(!item||typeof item!=="object"||Array.isArray(item)||Object.keys(item).length!==${record.params.length}||${shape})${e(record.name)}
      ${checks.join('\n      ')}
      return {${fields.join(',')}}
    })`
}

function listEdits(c, state, serial, record, need) {
  need(c.actions.length <= 32)
  function atom(e) {
    if (e.k === 'literal' && ['Bool', 'Int'].includes(e.type)) return quote(e.value)
    if (e.k === 'ref' && serial && e.path.length === 1 && e.path[0] === serial.name) return 'serial'
    need(
      e.k === 'format' &&
        e.parts.length <= 128 &&
        e.parts.every((p) => typeof p === 'string' || p.k === 'ref')
    )
    return (
      'text(""' +
      e.parts.map((p) => '+' + (typeof p === 'string' ? quote(p) : atom(p))).join('') +
      ',' +
      e.at +
      ')'
    )
  }
  const output = new Map()
  for (const a of c.actions) {
    need(!a.params?.length && !a.single && !a.latest && a.steps.length === 1 && a.steps[0].k === 'edit')
    const [change, increment, ...rest] = a.steps[0].changes
    need(
      change &&
        !rest.length &&
        change.op === '=' &&
        change.target.path.length === 1 &&
        change.target.path[0] === state.name &&
        change.target.origin === 'state'
    )
    const op = change.value
    need(
      op.target === 'builtin' &&
        op.args[0]?.value.k === 'ref' &&
        op.args[0].value.path.length === 1 &&
        op.args[0].value.path[0] === state.name
    )
    const arg = op.args[1]?.value
    let next
    switch (op.name) {
      case 'reverse':
        next = 'items.slice().reverse()'
        break
      case 'rotate':
        next = 'items.length?[...items.slice(1),items[0]]:items'
        break
      case 'filter': {
        need(arg.k === 'lambda' && arg.params.length === 1)
        const negative = arg.body.k === 'unary' && arg.body.op === '!'
        const test = negative ? arg.body.a : arg.body
        need(test.k === 'ref' && test.path.length === 2 && test.path[0] === arg.params[0].name)
        next = `items.filter(s=>${negative ? '!' : ''}s.value[${quote(test.path[1])}])`
        break
      }
      case 'append': {
        need(
          arg.target === 'record' && arg.type === record.name && arg.args.length === record.params.length
        )
        const fields = arg.args.map((p) => quote(p.name) + ':' + atom(p.value))
        next = `[...items,{value:{${fields.join(',')}}}]`
        break
      }
      default:
        need(false, 'unsupported keyed list edit')
    }
    let advance = ''
    if (increment) {
      need(
        serial &&
          increment.target.path.length === 1 &&
          increment.target.origin === 'state' &&
          increment.target.path[0] === serial.name &&
          increment.op === '+=' &&
          increment.value.k === 'literal'
      )
      advance = 'serial=(serial+' + quote(increment.value.value) + ')|0'
    }
    output.set(
      a.name,
      `()=>{try{replace(${next},${op.at});${advance}}catch(e){(options.onError??console.error)(e)}}`
    )
  }
  return output
}

function keyedRows(ir, c, plan, need) {
  const [input] = c.params
  const [state] = c.fields
  const changing = !!c.actions.length
  const derived = c.fields.filter((f) => f.k === 'let')
  const [tally] = derived
  const [serial] = c.fields.slice(1).filter((f) => f.k === 'state')
  need(
    c.params.length === 1 &&
      c.fields.length === 1 + Number(!!tally) + Number(!!serial) &&
      (!serial || (changing && serial.type === 'Int' && serial.value.k === 'literal')) &&
      !['style', 'className', 'frameMode', 'frameTheme', 'partProps'].includes(input.name) &&
      state?.k === 'state' &&
      state.value.origin === 'param' &&
      state.value.path[0] === input.name &&
      input.type.startsWith('List<') &&
      !input.init &&
      Object.keys(plan.rows.ends).length === 1 &&
      plan.views.length <= 128,
    'the keyed screen needs one collection input'
  )
  const record = ir.records.find((r) => r.name === input.type.slice(5, -1))
  need(
    record &&
      record.params.length > 0 &&
      record.params.length <= 128 &&
      record.params.every((p) => ['Int', 'String', 'Bool'].includes(p.type))
  )
  const actions = listEdits(c, state, serial, record, need)
  let sign = 0,
    predicate
  if (tally) {
    need(tally.k === 'let' && plan.rows.counts.includes(0))
    const items = tally.value.args[0].value
    if (items.target === 'builtin' && items.name === 'filter') {
      const lambda = items.args[1].value
      const negative = lambda.body.k === 'unary' && lambda.body.op === '!'
      const test = negative ? lambda.body.a : lambda.body
      need(test.k === 'ref' && test.path.length === 2 && test.path[0] === lambda.params[0].name)
      predicate = test.path[1]
      sign = negative ? -1 : 1
    }
  }
  const [start] = Object.keys(plan.rows.ends)
  const width = plan.rows.ends[start] - Number(start) - 1
  const fixed = plan.views.length - width
  const refs = [],
    updates = []
  let loop,
    binding,
    field,
    view,
    rowReads = 0,
    index = 0
  function caption(e, inRow) {
    need(e?.k === 'format')
    if (!inRow) need(e.parts.reduce((n, p) => n + (typeof p === 'string' ? p.length : 4), 0) <= 65536)
    const parts = e.parts.map((part) => {
      if (typeof part === 'string') return quote(part)
      need(part.k === 'ref')
      if (!inRow) {
        need(tally && part.path.length === 1 && part.path[0] === tally.name)
        return 'total'
      }
      need(part.path.length === 2 && part.path[0] === loop.item && ++rowReads <= 64)
      return 'row[' + quote(part.path[1]) + ']'
    })
    return `text(""${parts.map((p) => '+' + p).join('')},${e.at})`
  }
  function draw(v, inRow = false, withKey = false) {
    const i = index++
    if (v.k === 'for') {
      need(!loop && v.list.path[0] === state.name && v.children.length > 0)
      loop = v
      const children = v.children.map((child) => draw(child, true, v.children.length === 1))
      view =
        children.length === 1 ? children[0] : `jsxs(Fragment,{children:[${children.join(',')}]},key)`
      return changing ? 'jsx(RangeView,{read,watch})' : 'jsx(Fragment,{children:elements})'
    }
    need(v.k === 'widget' && !v.part && !v.appearance?.length && !v.mode && !v.skin)
    const attrs = `className:${quote('frame-' + v.name.toLowerCase())},"data-frame-node":${v.at}`
    const keyArg = withKey ? ',key' : ''
    if (v.children) {
      need(['Row', 'Column', 'Grid'].includes(v.name) && !v.args.length)
      const children = v.children.map((child) => draw(child, inRow))
      return `jsxs("div",{${attrs},children:[${children.join(',')}]}${keyArg})`
    }
    if (v.name === 'Button') {
      const args = Object.fromEntries(v.args.map((a) => [a.name, a.value]))
      const run = actions.get(args.onPress?.path?.[0])
      need(!inRow && v.args.length === 2 && run && args.label?.parts.every((p) => typeof p === 'string'))
      return `jsx("button",{type:"button",${attrs},onClick:${run},children:${caption(args.label, false)}})`
    }
    if (v.name === 'Toggle') {
      const args = Object.fromEntries(v.args.map((a) => [a.name, a.value]))
      need(
        !binding && inRow && plan.direct?.includes(i) && args.value?.row && v.args.length === 2,
        'Direct rows support one fixed-caption checkbox per record'
      )
      binding = args.value
      field = binding.ref.path[1]
      need(!predicate || predicate === field)
      return `jsxs("label",{${attrs},children:[${caption(args.label, true)},
        jsx("input",{type:"checkbox",defaultChecked:row[bound],
          ref:node=>{if(node && node.checked!==row[bound])node.checked=row[bound]},
          onChange:event=>{
            ${changing ? 'if(!slot.active)return' : ''}
            const input=event.currentTarget, next=input.checked
            if(row[bound]===next)return
            row[bound]=next
            input.defaultChecked=next
            ${sign ? 'total+=next?' + sign + ':' + -sign + ';publish()' : ''}
          }
        })]}${keyArg})`
    }
    need(['Title', 'Text', 'ErrorText'].includes(v.name) && v.args.length === 1)
    need(!inRow || !plan.views[i], 'a row caption depends on mutable data')
    const title = caption(v.args[0].value, inRow)
    let extra = v.name === 'ErrorText' ? ',role:"alert"' : ''
    if (!inRow && plan.views[i]) {
      const n = 'n' + i
      refs.push('let ' + n)
      extra += `,ref:node=>{${n}=node;if(node&&node.textContent!==${title})node.textContent=${title}}`
      updates.push(`if(${n})${n}.firstChild.data=${title}`)
    }
    return `jsx("${v.name === 'Title' ? 'h2' : 'span'}",{${attrs}${extra},children:${title}}${keyArg})`
  }
  const views = c.views.map((v) => draw(v))
  need(loop && binding && view)
  const key = quote(loop.key.path[1])
  const checks = rowChecks(input, record)
  const body = `
      const bound=${quote(field)}
      function text(value,at){
        if(value.length>65536)throw new FrameError("R0001","Text exceeds 65536 characters",at)
        return value
      }
      ${refs.join('\n      ')}
      function publish(){${updates.join(';')}}
      let total
      function prepare(list) {
        const seen=new Set()
        let count=${sign ? '0' : 'list.length'}
        const result=list.map(${changing ? 'slot' : 'row'}=>{
          ${changing ? 'const row=slot.value' : ''}
          if(${fixed}+(seen.size+1)*${width}>4096)throw new FrameError("R0601","View exceeds 4096 nodes",${loop.at})
          const key=row[${key}]
          if(seen.has(key))throw new FrameError("R0602","Duplicate list key "+JSON.stringify(key)+" in writable source",${loop.key.at},"Choose a unique, stable key for each item.")
          seen.add(key)
          ${sign ? 'if(' + (sign < 0 ? '!' : '') + 'row[bound])count++' : ''}
          return ${changing ? 'slot.node??=' : ''}${view}
        })
        total=count
        return result
      }
      ${
        changing
          ? `
      ${serial ? 'let serial=' + quote(serial.value.value) : ''}
      let items=rows.map(value=>({value,active:true}))
      let elements=prepare(items)
      const listeners=new Set()
      const read=()=>elements
      const watch=fn=>{listeners.add(fn);return ()=>listeners.delete(fn)}
      function replace(next,at){
        if(next.length>2048)throw new FrameError("R0001","List exceeds 2048 items",at)
        const output=prepare(next)
        for(const s of items)s.active=false
        for(const s of next)s.active=true
        items=next
        elements=output
        publish()
        for(const fn of listeners)fn()
      }`
          : 'const elements=prepare(rows)'
      }`
  return moduleSource(ir, c, checks, body, views, { rows: true, changing })
}
