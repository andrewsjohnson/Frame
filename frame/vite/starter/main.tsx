import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Counter from './App.frame'
import './style.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <header>
      <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
        <path fill="#bd351a" d="M0 0H32V8H0ZM0 12H20V20H8V32H0ZM24 12H32V32H12V24H24Z" />
      </svg>
      Frame
    </header>
    <Counter initial={0} />
    <footer>
      Edit <code>App.frame</code> and save to see your changes.
    </footer>
  </StrictMode>
)
