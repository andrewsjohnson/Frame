import { chromium, firefox, webkit } from 'playwright-core'

export const engine = process.env.ENGINE || 'chromium'
export function launch() {
  const browsers = { chromium, firefox, webkit }
  if (!Object.hasOwn(browsers, engine)) throw Error('Use chromium, firefox or webkit')
  return browsers[engine].launch({
    executablePath: engine === 'chromium' ? process.env.CHROME || undefined : undefined
  })
}
