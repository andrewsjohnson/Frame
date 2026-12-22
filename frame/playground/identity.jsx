import React from 'react'

// The same outlines are available for print in brand/Frame.svg.
export default function Identity() {
  return (
    <div className="brand" role="img" aria-label="Frame">
      <svg className="frame-mark" viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
        <path d="M0 0H32V8H0ZM0 12H20V20H8V32H0ZM24 12H32V32H12V24H24Z" />
      </svg>
      <svg
        className="frame-wordmark"
        viewBox="0 0 418 108"
        fill="currentColor"
        fillRule="evenodd"
        aria-hidden="true"
      >
        <path
          transform="translate(0 0)"
          d="M1 4H82V33H77C73 16 68 10 52 10H36V49H43C57 49 60 45 62 31H67V75H62C60 60 57 56 43 56H36V89C36 97 39 98 53 99V104H1V99C12 98 14 97 14 89V19C14 11 12 10 1 9Z"
        />
        <path
          transform="translate(74 0)"
          d="M2 104V99C10 98 12 96 12 90V52C12 45 10 44 2 43V39L29 31H32V49C37 38 44 30 53 30C61 30 65 35 65 42C65 49 61 53 55 53C48 53 46 47 43 47C39 47 35 52 32 58V90C32 96 34 98 45 99V104Z"
        />
        <path
          transform="translate(140 0)"
          d="M44 96C39 102 31 106 21 106C9 106 2 99 2 88C2 73 16 66 43 58V49C43 40 39 36 32 36C26 36 21 39 21 42C21 44 24 46 24 50C24 56 20 60 14 60C8 60 4 56 4 50C4 40 17 30 36 30C55 30 63 37 63 53V90C63 96 66 98 72 95L74 99C69 104 63 106 56 106C49 106 45 102 44 96ZM43 64C27 70 22 76 22 84C22 91 26 95 32 95C37 95 40 93 43 90Z"
        />
        <path
          transform="translate(217 0)"
          d="M1 104V99C9 98 11 96 11 90V52C11 45 9 44 1 43V39L28 31H31V44C38 36 46 30 56 30C66 30 72 34 75 44C83 35 91 30 101 30C115 30 121 39 121 55V90C121 96 123 98 131 99V104H93V99C99 98 101 96 101 90V56C101 46 98 42 91 42C86 42 81 45 76 50V90C76 96 78 98 84 99V104H48V99C54 98 56 96 56 90V56C56 46 53 42 46 42C41 42 36 45 31 50V90C31 96 33 98 39 99V104Z"
        />
        <path
          transform="translate(349 0)"
          d="M66 65H23C23 83 32 93 45 93C53 93 59 89 64 82L68 85C62 98 53 106 37 106C16 106 2 91 2 69C2 45 17 30 37 30C56 30 66 43 66 65ZM23 59H45C45 42 42 36 36 36C29 36 24 44 23 59Z"
        />
      </svg>
    </div>
  )
}
