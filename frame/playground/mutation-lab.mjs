// A local host for the playground. Only this adapter owns the demo catalog.
// The Frame runtime decides which pending edits are still visible.
export function mutationLab(ir, createServerActions, update, initial = 'Tidal glass') {
  let closed = false,
    latest = 0,
    scripted = false
  const execute = createServerActions(ir, {
    authorize: ({ args }, context) => !context.readOnly && args.id === 2,
    actions: {
      'catalog.rename': ({ title }, { context, reject }) => {
        if (!context.accept) reject('Rename declined. Try another title.')
        const value = title.trim().replace(/\s+/g, ' ')
        if (value.length < 2 || value.length > 40) reject('Use 2 to 40 characters.')
        if (context.signal.aborted || closed || context.id < latest)
          reject('A newer title is already saved.')
        latest = context.id
        lab.title = value
        return value
      }
    }
  })
  const lab = {
    title: initial,
    hold: false,
    readOnly: false,
    running: false,
    rows: [],
    message: '',
    change(name, value) {
      lab[name] = value
      if (name === 'hold' && !value) for (const row of [...lab.rows].reverse()) row.finish?.(true)
      update()
    },
    track(event) {
      const row = lab.rows.find((r) => r.id === event.id)
      if (!row || closed) return
      row.phase = event.phase
      row.ok = event.ok
      row.error = event.error
      update()
    },
    rename(args, ctx) {
      return new Promise((resolve) => {
        const row = { id: ctx.id, title: args.title, phase: 'optimistic', readOnly: lab.readOnly }
        const cancel = () => {
          clearTimeout(row.timer)
          row.finish = null
          row.phase = 'cancelled'
          resolve({ ok: false, error: 'Cancelled' })
        }
        if (closed || ctx.signal.aborted) return cancel()
        const finish = async (accept) => {
          if (!row.finish) return
          clearTimeout(row.timer)
          row.finish = null
          ctx.signal.removeEventListener('abort', cancel)
          const reply = await execute(ctx.name, args, {
            accept,
            id: ctx.id,
            signal: ctx.signal,
            readOnly: row.readOnly
          })
          resolve(reply)
        }
        row.finish = finish
        lab.rows.unshift(row)
        lab.rows = lab.rows.filter((r, i) => r.finish || i < 18)
        if (!lab.hold && !scripted) row.timer = setTimeout(() => finish(true), 760)
        ctx.signal.addEventListener('abort', cancel, { once: true })
        if (!lab.running) lab.message = ''
        update()
      })
    },
    async race(owner, delay = (ms) => new Promise((done) => setTimeout(done, ms))) {
      if (closed || !owner || lab.running || lab.readOnly || lab.rows.some((r) => r.finish)) return
      lab.running = true
      lab.message = 'Sending two renames for the same preset…'
      function submit(title) {
        owner.bind('draft', title)
        const prior = lab.rows[0]
        scripted = true
        const task = owner.dispatch('save')
        scripted = false
        const row = lab.rows[0]
        if (row === prior || !row?.finish) {
          task.catch(() => {})
          throw Error('Restore the Rename example to run this sequence.')
        }
        return { task, row }
      }
      let first, second
      try {
        const alternate = lab.title === 'Moonlit bay'
        first = submit('Harbor lights')
        await delay(480)
        if (closed) return
        second = submit(alternate ? 'Tidal glass' : 'Moonlit bay')
        await delay(500)
        if (closed) return
        await second.row.finish(true)
        const accepted = await second.task
        lab.message = 'The second title was accepted. Returning the older failure…'
        update()
        await delay(560)
        if (closed) return
        await first.row.finish(false)
        await first.task
        const kept =
          accepted && first.row.phase === 'ignored' && owner.getSnapshot().state.title === lab.title
        lab.message = kept
          ? 'The older failure was ignored. “' + lab.title + '” stayed on screen.'
          : 'Inspect History to see how your edits handled each reply.'
      } catch (err) {
        first?.row.finish?.(false)
        second?.row.finish?.(false)
        lab.message = err.message
      } finally {
        lab.running = false
        if (!closed) update()
      }
    },
    close() {
      closed = true
      for (const row of lab.rows) row.finish?.(false)
    }
  }
  return lab
}
