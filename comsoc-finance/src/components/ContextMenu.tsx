import { useEffect, useRef } from 'react'

export type MenuAt = { x: number; y: number }

// A right-click menu at the pointer. Closes on Escape, scroll, or a click elsewhere.
export function ContextMenu({ at, actions, close }: {
  at: MenuAt; actions: { label: string; danger?: boolean; run: () => void }[]; close: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector('button')?.focus()
    const away = (event: Event) => { if (!ref.current?.contains(event.target as Node)) close() }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', key)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', key)
      window.removeEventListener('scroll', close, true)
    }
  }, [close])
  // Keep the menu inside the window near the right and bottom edges.
  const style = { left: Math.min(at.x, window.innerWidth - 200), top: Math.min(at.y, window.innerHeight - 60 * actions.length) }
  return <div ref={ref} className="demo-context-menu" role="menu" style={style}>
    {actions.map(({ label, danger, run }) => <button key={label} type="button" role="menuitem"
      className={danger ? 'demo-danger' : undefined} onClick={() => { close(); run() }}>{label}</button>)}
  </div>
}
