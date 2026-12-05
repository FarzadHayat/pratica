import type { ReactNode } from 'react'

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

const solid = { fill: 'currentColor', stroke: 'none' } as const

export const PlayIcon = () => (
  <Icon>
    <path {...solid} d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z" />
  </Icon>
)

export const PauseIcon = () => (
  <Icon>
    <rect {...solid} x="5" y="4" width="5" height="16" rx="1.2" />
    <rect {...solid} x="14" y="4" width="5" height="16" rx="1.2" />
  </Icon>
)

export const ChevronLeftIcon = () => (
  <Icon>
    <path d="M15 5l-7 7 7 7" />
  </Icon>
)

export const BackIcon = () => (
  <Icon>
    <path d="M11 6l-6 6 6 6" />
    <path d="M19 6l-6 6 6 6" />
  </Icon>
)

export const ForwardIcon = () => (
  <Icon>
    <path d="M13 6l6 6-6 6" />
    <path d="M5 6l6 6-6 6" />
  </Icon>
)

/** Jump to the start of the loop: a bar and a triangle pointing back at it. */
export const RestartIcon = () => (
  <Icon>
    <path d="M5 4v16" />
    <path d="M19 5.5v13L9 12z" fill="currentColor" />
  </Icon>
)

export const LoopIcon = () => (
  <Icon>
    <path d="M17 3l3 3-3 3" />
    <path d="M20 6H8a4 4 0 0 0-4 4v1" />
    <path d="M7 21l-3-3 3-3" />
    <path d="M4 18h12a4 4 0 0 0 4-4v-1" />
  </Icon>
)

export const MirrorIcon = () => (
  <Icon>
    <path d="M12 3v18" strokeDasharray="2 3" />
    <path d="M8.5 7 3 17h5.5z" />
    <path d="M15.5 7 21 17h-5.5z" fill="currentColor" />
  </Icon>
)

export const MinusIcon = () => (
  <Icon>
    <path d="M5 12h14" />
  </Icon>
)

export const PlusIcon = () => (
  <Icon>
    <path d="M5 12h14M12 5v14" />
  </Icon>
)

export const PrevIcon = () => (
  <Icon>
    <path d="M6 5v14" />
    <path d="M18 5.5v13L9 12z" />
  </Icon>
)

export const NextIcon = () => (
  <Icon>
    <path d="M18 5v14" />
    <path d="M6 5.5v13L15 12z" />
  </Icon>
)
