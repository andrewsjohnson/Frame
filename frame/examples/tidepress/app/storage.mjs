import { cookies } from 'next/headers'
import { readEdition, firstEdition } from '../collection.mjs'
export const cookieName = 'tidepress-v1'
export async function readPrints() {
  const raw = (await cookies()).get(cookieName)?.value
  try {
    return readEdition(raw ? Buffer.from(raw, 'base64url').toString('utf8') : null)
  } catch {
    return firstEdition
  }
}
