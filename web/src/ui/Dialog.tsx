import { useEffect, useRef, type ReactNode } from 'react'

/** A centred modal dialog on every screen size. Never a bottom sheet. */
export function Dialog({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const el = ref.current
    if (el && !el.open) el.showModal()
    return () => {
      if (el?.open) el.close()
    }
  }, [])

  return (
    <dialog
      ref={ref}
      className={`dialog${wide ? ' dialog--wide' : ''}`}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      <div className="dialog__head">
        <h2>{title}</h2>
        <button type="button" className="btn btn--quiet dialog__close" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="dialog__body">{children}</div>
    </dialog>
  )
}
