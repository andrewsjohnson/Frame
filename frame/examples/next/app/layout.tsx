import * as React from 'react'
import './archive.css'
export const metadata = {
  title: 'Trail archive · Frame',
  description: 'Try server rendering and resource hydration in Frame.'
}
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
