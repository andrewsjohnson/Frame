// Both React paths use the same controlled input, composition guard and
// deferred draft semantics. The adapter supplies a checked Frame binding.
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
    return h(p.commitOnBlur ? 'textarea' : 'input', {
      ref: field,
      ...(p.commitOnBlur ? { rows: 1, 'aria-multiline': false } : { type: 'text' }),
      ...attrs,
      'data-commit': p.commitOnBlur ? 'blur' : 'input',
      'aria-label': p.label,
      placeholder: p.placeholder ?? p.label,
      value: shown,
      autoComplete: 'off',
      maxLength: 65536,
      required: p.required ?? false,
      onChange: (e) => {
        if (p.commitOnBlur) setDraft(e.currentTarget.value.replace(/[\r\n]+/g, ' '))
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
        if (e.key === 'Enter') {
          e.preventDefault()
          const value = e.currentTarget.value
          finish(value)
          if (p.onSubmit && p.submitEnabled !== false && (!p.required || value.trim())) submit()
        }
      }
    })
  }
}
