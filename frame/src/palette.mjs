// A normal controlled React component supplied by the demo host. It receives
// plain data and an event handler through the same contract as a user control.
export function createPaletteTabs(React) {
  const { createElement: h, useRef } = React
  const colors = { Ocean: '#68d8ed', Ember: '#ffae72', Iris: '#ceabff' }
  return function PaletteTabs({ label, options, value, onChange }) {
    const buttons = useRef([])
    const selected = options.indexOf(value)
    function choose(index) {
      if (index !== selected) return onChange(options[index])
    }
    function navigate(event, index) {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      const n = options.length
      const next = {
        ArrowLeft: (index + n - 1) % n,
        ArrowUp: (index + n - 1) % n,
        ArrowRight: (index + 1) % n,
        ArrowDown: (index + 1) % n,
        Home: 0,
        End: n - 1
      }
      if (!Object.hasOwn(next, event.key)) return
      event.preventDefault()
      const target = next[event.key]
      buttons.current[target]?.focus()
      choose(target)
    }
    return h(
      'div',
      { role: 'radiogroup', 'aria-label': label, className: 'frame-palette-tabs' },
      options.map((option, index) =>
        h(
          'button',
          {
            key: index,
            type: 'button',
            role: 'radio',
            'aria-checked': selected === index,
            ref: (node) => {
              buttons.current[index] = node
            },
            tabIndex: index === Math.max(0, selected) ? 0 : -1,
            onKeyDown: (e) => navigate(e, index),
            onClick: () => choose(index),
            style: { '--frame-swatch': Object.hasOwn(colors, option) ? colors[option] : '#91efcf' }
          },
          h('span', { 'aria-hidden': true }),
          option
        )
      )
    )
  }
}
