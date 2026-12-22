import './studio.css'
export const metadata = {
  title: 'Tidepress · Print studio',
  description: 'Design and collect landscape prints with Frame.'
}
export default function Layout({ children }) {
  return (
    <html lang="en">
      <body>
        <main>{children}</main>
      </body>
    </html>
  )
}
