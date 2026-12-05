import { useEffect, useId, useRef, type ReactNode } from 'react'

interface Props {
  title: string
  children: ReactNode
  confirmLabel: string
  onConfirm: () => void
  onClose: () => void
}

/** A small modal question. Mount it to open it; it calls onClose once it has closed. */
export function ConfirmDialog({ title, children, confirmLabel, onConfirm, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  return (
    <dialog
      ref={ref}
      className="sheet lib-confirm"
      aria-labelledby={titleId}
      closedby="any"
      onClose={(event) => {
        const confirmed = event.currentTarget.returnValue === 'confirm'
        event.currentTarget.returnValue = ''
        if (confirmed) onConfirm()
        onClose()
      }}
    >
      <h1 id={titleId}>{title}</h1>
      <p className="lib-confirm-body">{children}</p>
      <form method="dialog" className="lib-confirm-actions">
        <button className="btn" value="cancel" autoFocus>
          Cancel
        </button>
        <button className="btn btn-tape" value="confirm">
          {confirmLabel}
        </button>
      </form>
    </dialog>
  )
}
