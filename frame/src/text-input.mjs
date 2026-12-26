// Both React paths use the same controlled input, composition guard and
// deferred draft semantics. The adapter supplies a checked Frame binding.
// Let password managers and browsers fill the kinds that they recognize.
const autofill = { email: 'email', password: 'current-password', tel: 'tel', url: 'url' }
// A date, a time, or both come from the browser's own picker, which gives
// text that toDate, toTimeOfDay and toDateTime read, or nothing until it is
// complete. A number is typed as text with the number keys of a phone.
const types = { datetime: 'datetime-local', number: 'text', decimal: 'text' }
const keys = { number: 'numeric', decimal: 'decimal' }
export function createTextInput(React) {
  const { createElement: h, useState, useRef } = React
  const layout = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect
  return function TextInput({ p, bind, submit, attrs }) {
    const [draft, setDraft] = useState(null)
    const session = useRef(null)
    const field = useRef(null)
    const shown = p.commitOnBlur && draft !== null ? draft : p.value.value
    // Wrap editable labels on narrow screens without changing their single-line
    // data or Enter behavior. Limit oversized inputs to a scrollable area.
    layout(() => {
      const el = field.current
      if (!el || !p.commitOnBlur || globalThis.CSS?.supports?.('field-sizing', 'content')) return
      let previousWidth
      const measure = () => {
        if (el.clientWidth === previousWidth) return
        previousWidth = el.clientWidth
        el.style.height = 'auto'
        el.style.height = el.scrollHeight + 2 + 'px'
      }
      measure()
      if (typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver(measure)
      observer.observe(el)
      return () => observer.disconnect()
    }, [shown, p.commitOnBlur])
    const start = () => (session.current ??= Symbol())
    function finish(value) {
      if (p.commitOnBlur && draft !== null && (!p.required || value.trim())) bind(value, start())
      setDraft(null)
      session.current = null
    }
    // A deferred field is a one-line textarea. lines asks for real paragraphs.
    const paragraphs = p.lines != null
    // A field's own error is read out with the field, and marks it invalid.
    const errorId = React.useId()
    const invalid = !!p.error
    const input = h(p.commitOnBlur || paragraphs ? 'textarea' : 'input', {
      ref: field,
      ...(paragraphs
        ? { rows: Math.min(50, Math.max(1, p.lines)) }
        : p.commitOnBlur
          ? { rows: 1, 'aria-multiline': false }
          : { type: types[p.kind] ?? p.kind ?? 'text', inputMode: keys[p.kind] }),
      ...attrs,
      'data-commit': p.commitOnBlur ? 'blur' : 'input',
      'data-lines': paragraphs || undefined,
      'aria-label': p.showLabel ? undefined : p.label,
      placeholder: p.placeholder ?? (p.showLabel ? undefined : p.label),
      value: shown,
      autoComplete: p.autofill ?? autofill[p.kind] ?? 'off',
      maxLength: p.maxLength ?? 65536,
      required: p.required ?? false,
      disabled: p.enabled === false,
      'aria-invalid': invalid || undefined,
      'aria-describedby': invalid ? errorId : undefined,
      onChange: (e) => {
        if (p.commitOnBlur)
          setDraft(paragraphs ? e.currentTarget.value : e.currentTarget.value.replace(/[\r\n]+/g, ' '))
        else bind(e.currentTarget.value, start())
      },
      onBlur: (e) => finish(e.currentTarget.value),
      onKeyDown: (e) => {
        // Some input methods clear isComposing just before the acceptance key.
        // The legacy Process code still marks that Enter as belonging to the IME.
        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
        if (e.key === 'Escape' && p.commitOnBlur) {
          e.preventDefault()
          setDraft(null)
        }
        // Enter starts a new line in a paragraph field. Add Ctrl or Cmd to submit.
        if (e.key === 'Enter' && (!paragraphs || e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          const value = e.currentTarget.value
          finish(value)
          if (p.onSubmit && p.submitEnabled !== false && (!p.required || value.trim())) submit()
        }
      }
    })
    const control = p.showLabel
      ? h('label', { className: 'frame-field' }, h('span', {}, p.label), input)
      : input
    // The field keeps its place whether or not there is a message, so typing
    // is never interrupted when one comes or goes.
    return h(
      React.Fragment,
      null,
      control,
      invalid && h('span', { id: errorId, className: 'frame-errortext frame-field-error' }, p.error)
    )
  }
}
