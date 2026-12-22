import { palettes } from './collection.mjs'
import { draw, printPNG } from './print.mjs'

// Shared host controls for the portable React build and the Next.js island.
export function makePrintControls(React, storage = 'session') {
  const { createElement: h, useEffect, useRef, useState } = React
  function plate(n) {
    return String(n).padStart(2, '0')
  }
  function Picture({ item, mini = false }) {
    const ref = useRef(null)
    useEffect(() => {
      draw(ref.current, item, mini ? 412 : 1600)
    }, [item.palette, item.seed, item.density, item.swell, mini])
    return h('canvas', {
      ref,
      width: 1000,
      height: 540,
      'aria-hidden': mini || undefined,
      role: mini ? undefined : 'img',
      'aria-label': mini
        ? undefined
        : (item.title || 'Untitled') +
          ', layered waves in ' +
          item.palette +
          ' ink, ' +
          item.density +
          ' lines, height ' +
          item.swell
    })
  }
  function PrintPreview({ item }) {
    return h(
      'figure',
      { 'aria-label': 'Live print', tabIndex: -1 },
      h(Picture, { item }),
      h(
        'figcaption',
        null,
        h('span', { className: 'printno' }, 'Nº ' + plate(item.id)),
        h('strong', null, item.title.trim() || 'Untitled'),
        h(
          'span',
          { className: 'proof', 'aria-hidden': true },
          ...[1, 3, 4, 5, 6].map((i) =>
            h('i', { key: i, style: { backgroundColor: palettes[item.palette][i] } })
          )
        )
      )
    )
  }
  function InkSet({ palette, choose }) {
    return h(
      'div',
      { className: 'inks', role: 'group', 'aria-label': 'Ink palette' },
      h('div', null, h('span', null, 'Palette'), h('span', null, palette)),
      h(
        'div',
        null,
        ...Object.entries(palettes).map(([name, colors]) =>
          h(
            'button',
            {
              key: name,
              'aria-label': name,
              title: name,
              type: 'button',
              'aria-pressed': palette === name,
              onClick: () => {
                if (palette !== name) choose(name)
              }
            },
            h('i', {
              'aria-hidden': true,
              style: {
                background:
                  'linear-gradient(120deg,' +
                  colors[1] +
                  ' 33%,' +
                  colors[3] +
                  ' 33% 65%,' +
                  colors[6] +
                  ' 65%)'
              }
            })
          )
        )
      )
    )
  }
  function PrintShelf({ items, current, dirty, busy, choose }) {
    function select(p, button) {
      const host = button.ownerDocument.defaultView
      if (busy || p.id === current) return
      if (dirty && !host.confirm('Discard unsaved changes and open “' + p.title + '”?')) return
      choose(p)
      if (host.matchMedia('(max-width: 760px)').matches) {
        const preview = button.closest('main')?.querySelector('figure')
        preview?.focus({ preventScroll: true })
        preview?.scrollIntoView({ block: 'start' })
      }
    }
    return h(
      'section',
      { 'aria-label': 'Saved prints', className: 'shelf' },
      h('span', { className: 'assist', role: 'status' }, items.length + ' matching prints'),
      ...items.map((p) =>
        h(
          'button',
          {
            type: 'button',
            key: p.id,
            'aria-label': 'Open ' + p.title,
            'aria-pressed': current === p.id,
            disabled: busy,
            onClick: (event) => select(p, event.currentTarget)
          },
          h(Picture, { item: p, mini: true }),
          h('span', null, p.title)
        )
      )
    )
  }
  function ExportPrint({ item, changed, busy }) {
    const [phase, report] = useState('idle'),
      active = useRef(null),
      dialog = useRef(null)
    useEffect(() => () => active.current?.abort(), [])
    useEffect(() => {
      if (!changed && !busy) return
      function warn(e) {
        e.preventDefault()
        e.returnValue = true
      }
      window.addEventListener('beforeunload', warn)
      return () => window.removeEventListener('beforeunload', warn)
    }, [changed, busy])
    async function download() {
      if (active.current) return
      const job = new AbortController()
      active.current = job
      report('running')
      try {
        const file = await printPNG(item, job.signal)
        if (job.signal.aborted) return
        if (!file) throw Error()
        const a = document.createElement('a')
        const url = URL.createObjectURL(file)
        setTimeout(() => URL.revokeObjectURL(url), 10000)
        a.href = url
        a.download = (item.title.trim().replace(/[^a-z0-9_-]+/gi, '-') || 'Tidepress') + '.png'
        a.click()
        report('done')
      } catch {
        if (!job.signal.aborted) report('failed')
      } finally {
        active.current = null
      }
    }
    const exporting = phase === 'running'
    const message = {
      idle: '',
      running: 'Exporting PNG…',
      done: 'PNG ready',
      failed: 'Export failed. Please try again.'
    }[phase]
    const mark = h(
      'svg',
      { viewBox: '0 0 40 38', fill: 'none', width: 40, height: 38, 'aria-hidden': true },
      h('circle', { cx: 26, cy: 10, r: 8, fill: '#d85630' }),
      ...[15, 21, 27, 33].map((y) =>
        h('path', { key: y, d: 'M2 ' + y + 'q7 -7 17 0t19 0', stroke: 'currentColor', strokeWidth: 2.7 })
      )
    )
    const arrow = h(
      'svg',
      {
        viewBox: '0 0 20 20',
        width: 18,
        height: 18,
        'aria-hidden': true,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round'
      },
      h('path', { d: 'M10 2v11m-5-5 5 5 5-5M3 13v4h14v-4' })
    )
    return h(
      'header',
      null,
      h('h1', null, mark, 'Tidepress'),
      h(
        'span',
        { className: 'status', role: 'status' },
        busy ? 'Saving…' : changed ? 'Unsaved changes' : 'Saved'
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'about',
          'aria-label': 'About this studio',
          onClick: () => dialog.current.showModal()
        },
        '?'
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'export',
          onClick: download,
          'aria-disabled': exporting,
          'aria-busy': exporting
        },
        arrow,
        exporting ? 'Exporting…' : phase === 'failed' ? 'Retry PNG' : 'Export PNG'
      ),
      h('span', { className: 'assist', role: 'status' }, message),
      h(
        'dialog',
        { ref: dialog, 'aria-labelledby': 'about-title' },
        h('h2', { id: 'about-title' }, 'About Tidepress'),
        h(
          'p',
          null,
          'Select a print, change the inks and sliders, or remix the landscape. Undo returns to the last palette, remix or reset checkpoint. Reset restores the saved print.'
        ),
        h(
          'p',
          null,
          (storage === 'memory'
            ? 'Prints stay in memory until you leave this playground.'
            : storage === 'local'
              ? 'Prints are saved in local browser storage when available.'
              : 'Prints are saved for this browser session.') +
            ' Export PNG downloads the current artwork at 4,000 × 2,160 pixels, even before saving.'
        ),
        h(
          'p',
          null,
          'Frame handles the draft, search, undo and saving. React draws the print and supplies the palette and gallery controls. Try a one-letter title to test a rejected save.'
        ),
        h('form', { method: 'dialog' }, h('button', { type: 'submit', className: 'export' }, 'Close'))
      )
    )
  }
  return { PrintPreview, InkSet, PrintShelf, ExportPrint }
}
