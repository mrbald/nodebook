import { useEffect, useEffectEvent, useRef } from 'react'

/**
 * Accessibility plumbing shared by every modal dialog: move focus into the
 * dialog on open, trap Tab/Shift+Tab inside it, and restore focus to whatever
 * was focused before when it closes. Attach the returned ref to the dialog
 * container (the element with role="dialog"). A dialog can supply its Escape
 * action even when focus temporarily moves to the body.
 */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function useModal(onEscape?: () => void): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null)
  const escape = useEffectEvent((event: KeyboardEvent) => {
    if (!onEscape) return
    event.preventDefault()
    event.stopPropagation()
    onEscape()
  })
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const previouslyFocused = document.activeElement as HTMLElement | null
    const focusables = (): HTMLElement[] => Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE))

    focusables()[0]?.focus()

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab' && e.key !== 'Escape') return
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]')
      if (dialogs[dialogs.length - 1] !== node) return
      if (e.key === 'Escape') {
        escape(e)
        return
      }
      const items = focusables()
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      if (!node.contains(document.activeElement)) {
        e.preventDefault()
        const target = e.shiftKey ? last : first
        target.focus()
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }

    // Clicking disclosure text or disabling the focused action can leave body
    // focused. Listen there too so the next Tab stays in the active dialog.
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      previouslyFocused?.focus?.()
    }
  }, [])
  return ref
}
