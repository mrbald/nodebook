import { useId, type ReactNode } from 'react'
import { useModal } from './useModal'

export function CommandPreview({ title, description, children, actions, onCancel, className }: {
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  actions: ReactNode
  onCancel: () => void
  className?: string
}): React.JSX.Element {
  const modal = useModal(onCancel)
  const titleId = useId()
  const descriptionId = useId()

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div
        ref={modal}
        className={className ? `modal ${className}` : 'modal'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description != null ? descriptionId : undefined}
        onClick={(event) => event.stopPropagation()}
      >
        <h2 className="modal-title" id={titleId}>{title}</h2>
        {description != null && <div className="modal-message" id={descriptionId}>{description}</div>}
        {children}
        <div className="modal-actions">{actions}</div>
      </div>
    </div>
  )
}

export function CommandProgress({ label, plan, action, spinning }: {
  label: ReactNode
  plan?: ReactNode
  action?: { label: string; onClick: () => void; title?: string; disabled?: boolean }
  spinning?: boolean
}): React.JSX.Element {
  return (
    <div className="distill-toast" role="status">
      {spinning && <span className="distill-spinner" aria-hidden="true" />}
      <span className="distill-toast-lines">
        {plan != null && <span className="distill-toast-plan">{plan}</span>}
        <span className="distill-toast-label">{label}</span>
      </span>
      {action && (
        <button className="distill-cancel" type="button" title={action.title}
          disabled={action.disabled} onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  )
}

export function CommandNotice({ children, onDismiss, action, kind = 'result' }: {
  children: ReactNode
  onDismiss: () => void
  action?: { label: string; onClick: () => void }
  kind?: 'result' | 'error'
}): React.JSX.Element {
  const error = kind === 'error'

  return (
    <div className={error ? 'error-banner' : 'distill-coverage-banner'} role={error ? 'alert' : 'status'}>
      <span>{children}</span>
      {action && (
        <button className="command-notice-action" type="button" onClick={action.onClick}>{action.label}</button>
      )}
      <button className={error ? 'error-banner-close' : 'distill-coverage-close'}
        type="button" aria-label="Dismiss" onClick={onDismiss}>
        ✕
      </button>
    </div>
  )
}
