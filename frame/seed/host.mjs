// Frame Seed's whole host ABI. All Wasm arguments and results are i32.
// A String is an interned byte sequence. Equal strings have identical handles.
// Each run starts with fresh tables. No filesystem, network or system calls.
export function bytesOf(text) { return new TextEncoder().encode(text) }
export function textOf(bytes) { return new TextDecoder().decode(bytes) }

function raw(bytes) {
  let s = ''
  for (let p = 0; p < bytes.length; p += 8192)
    s += String.fromCharCode(...bytes.subarray(p, p + 8192))
  return s
}

export function host(input = '') {
  const strings = [], ids = new Map(), arrays = [null], output = []
  let memory, cells = 0, bytesStored = 0
  function intern(s) {
    if (!ids.has(s)) {
      bytesStored += s.length
      if (bytesStored > 16 * 1024 * 1024 || strings.length >= 200000)
        throw Error('String pool exhausted')
      ids.set(s, strings.length)
      strings.push(s)
    }
    return ids.get(s)
  }
  intern('')
  const source = intern(raw(typeof input === 'string' ? bytesOf(input) : input))
  function string(i) {
    if (strings[i] === undefined) throw Error('Invalid String')
    return strings[i]
  }
  function array(i) {
    if (!arrays[i]) throw Error('Use buffer() before reading a Buffer')
    return arrays[i]
  }
  function checked(a, i) {
    if (i < 0 || i >= a.length) throw Error('Buffer index ' + i + ' is out of bounds')
    return i
  }
  function emit(n) {
    if (n < 0 || n > 255) throw Error('Byte outside 0..255')
    if (output.length >= 4 * 1024 * 1024) throw Error('Output limit exceeded')
    output.push(n)
  }
  function writeRaw(s) { for (let i = 0; i < s.length; i++) emit(s.charCodeAt(i)) }
  const frame = {
    literal(p, n) { return intern(raw(new Uint8Array(memory.buffer, p, n))) },
    input() { return source },
    length(s) { return string(s).length },
    byte(s, i) { return i < 0 || i >= string(s).length ? -1 : string(s).charCodeAt(i) },
    slice(s, a, b) {
      if (a < 0 || b < a || b > string(s).length) throw Error('Invalid slice bounds')
      return intern(string(s).slice(a, b))
    },
    symbol(s) { return s },
    buffer() {
      if (arrays.length >= 50000) throw Error('Too many buffers')
      return arrays.push([]) - 1
    },
    count(b) { return array(b).length },
    push(b, v) {
      if (++cells > 4000000) throw Error('Buffer storage exhausted')
      array(b).push(v)
    },
    get(b, i) { const a = array(b); return a[checked(a, i)] },
    set(b, i, v) { const a = array(b); a[checked(a, i)] = v },
    print(n) { writeRaw(n + '\n') },
    write(s) { writeRaw(string(s)) },
    emit,
    fail(line, column, s) {
      const msg = textOf(Uint8Array.from(string(s), c => c.charCodeAt(0)))
      throw Error(line + ':' + column + ': ' + msg)
    }
  }
  return {
    frame, internText(s) { return intern(raw(bytesOf(s))) },
    attach(mem) { memory = mem },
    result(status) { return {status, bytes: Uint8Array.from(output)} }
  }
}

export function runWasm(module, input = '') {
  const h = host(input)
  const mod = module instanceof WebAssembly.Module ? module : new WebAssembly.Module(module)
  const instance = new WebAssembly.Instance(mod, {frame: h.frame})
  h.attach(instance.exports.memory)
  return h.result(instance.exports.main())
}

export function compile(compiler, source) {
  const {status, bytes} = runWasm(compiler, source)
  if (status !== 0) throw Error('Compiler exited with status ' + status)
  if (!WebAssembly.validate(bytes)) throw Error('Compiler produced invalid WebAssembly')
  return bytes
}

export function same(a, b) {
  return a.length === b.length && a.every((x, i) => x === b[i])
}
