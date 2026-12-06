import type { ReactNode } from 'react'

function Icon({ children, filled }: { children: ReactNode; filled?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 0 : 1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export const PlayIcon = () => (
  <Icon filled>
    <path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z" />
  </Icon>
)
export const PauseIcon = () => (
  <Icon filled>
    <rect x="6" y="4" width="4" height="16" rx="1" />
    <rect x="14" y="4" width="4" height="16" rx="1" />
  </Icon>
)
export const BackIcon = () => (
  <Icon>
    <path d="M15 5l-7 7 7 7" />
  </Icon>
)
export const RestartIcon = () => (
  <Icon>
    <path d="M5 4v16" />
    <path d="M19 5.5v13L9 12z" fill="currentColor" />
  </Icon>
)
export const RewindIcon = () => (
  <Icon>
    <path d="M3 12a9 9 0 1 0 3-6.7" />
    <path d="M3 4v5h5" />
    <text x="12" y="15.5" fontSize="8" textAnchor="middle" fill="currentColor" stroke="none" fontWeight="600">
      5
    </text>
  </Icon>
)
export const ForwardIcon = () => (
  <Icon>
    <path d="M21 12a9 9 0 1 1-3-6.7" />
    <path d="M21 4v5h-5" />
  </Icon>
)
export const LoopStartIcon = () => (
  <Icon>
    <path d="M10 4H6v16h4" />
    <path d="M13 9l5 3-5 3z" fill="currentColor" />
  </Icon>
)
export const LoopEndIcon = () => (
  <Icon>
    <path d="M14 4h4v16h-4" />
    <path d="M11 9l-5 3 5 3z" fill="currentColor" />
  </Icon>
)
export const MirrorIcon = () => (
  <Icon>
    <path d="M12 3v18" />
    <path d="M9 7 3 17h6z" />
    <path d="M15 7l6 10h-6z" />
  </Icon>
)
export const CameraIcon = () => (
  <Icon>
    <rect x="2" y="6" width="14" height="12" rx="2" />
    <path d="M16 10l6-3v10l-6-3" />
  </Icon>
)
export const LoopIcon = () => (
  <Icon>
    <path d="M17 2l3 3-3 3" />
    <path d="M4 11V9a4 4 0 0 1 4-4h12" />
    <path d="M7 22l-3-3 3-3" />
    <path d="M20 13v2a4 4 0 0 1-4 4H4" />
  </Icon>
)
export const FullscreenIcon = () => (
  <Icon>
    <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
  </Icon>
)
export const ExpandIcon = () => (
  <Icon>
    <path d="M14 4h6v6" />
    <path d="M20 4l-6.5 6.5" />
    <path d="M10 20H4v-6" />
    <path d="M4 20l6.5-6.5" />
  </Icon>
)
export const ShowControlsIcon = () => (
  <Icon>
    <rect x="3" y="14" width="18" height="7" rx="2" />
    <path d="M8 9l4-4 4 4" />
    <path d="M7.5 17.5h.01M12 17.5h.01M16.5 17.5h.01" strokeWidth="2.5" />
  </Icon>
)
export const MoreIcon = () => (
  <Icon>
    <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />
  </Icon>
)
export const PhoneIcon = () => (
  <Icon>
    <rect x="6" y="2" width="12" height="20" rx="2.5" />
    <path d="M11 18h2" />
  </Icon>
)
export const ListIcon = () => (
  <Icon>
    <path d="M8 6h12M8 12h12M8 18h12" />
    <path d="M4 6h.01M4 12h.01M4 18h.01" />
  </Icon>
)
export const SoundIcon = () => (
  <Icon>
    <path d="M4 9.5v5h3.5L12 19V5L7.5 9.5z" />
    <path d="M16 9a4.5 4.5 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" />
  </Icon>
)
export const MutedIcon = () => (
  <Icon>
    <path d="M4 9.5v5h3.5L12 19V5L7.5 9.5z" />
    <path d="M16.5 9.5l5 5M21.5 9.5l-5 5" />
  </Icon>
)
export const MinusIcon = () => (
  <Icon>
    <path d="M5 12h14" />
  </Icon>
)
export const PlusIcon = () => (
  <Icon>
    <path d="M12 5v14M5 12h14" />
  </Icon>
)
export const CloseIcon = () => (
  <Icon>
    <path d="M6 6l12 12M18 6 6 18" />
  </Icon>
)
export const KeyboardIcon = () => (
  <Icon>
    <rect x="2" y="6" width="20" height="12" rx="2" />
    <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" />
  </Icon>
)
export const ZoomResetIcon = () => (
  <Icon>
    <circle cx="11" cy="11" r="7" />
    <path d="M21 21l-4.5-4.5M8 11h6" />
  </Icon>
)
export const TrashIcon = () => (
  <Icon>
    <path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13" />
  </Icon>
)
export const GripIcon = () => (
  <Icon>
    <path d="M12 3v18M3 12h18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5" />
  </Icon>
)
export const StarIcon = ({ on }: { on: boolean }) => (
  <Icon>
    <path
      d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z"
      fill={on ? 'currentColor' : 'none'}
    />
  </Icon>
)
export const SavedIcon = () => (
  <Icon>
    <path d="M12 3v11M7 9l5 5 5-5" />
    <path d="M4 17v3h16v-3" />
  </Icon>
)
