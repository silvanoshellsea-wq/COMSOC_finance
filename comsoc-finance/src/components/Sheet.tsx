import type { MenuAt } from './ContextMenu'
import type { ReactNode } from 'react'

// Peso amounts and plain numbers line up on the right; numeric names other columns that hold them.
const isNumber = (cell: ReactNode) => typeof cell === 'number' || (typeof cell === 'string' && /^[-−+]?₱/.test(cell))

// open makes the whole row clickable. Keyboard users still reach it through a button inside the row.
// menu, when given, opens a right-click menu for the row.
// phone, when given, lists the only columns shown on phones.
export function Sheet({ title, columns, rows, numeric = [], phone }: {
  title: string; columns: string[]; rows: { id: string; cells: ReactNode[]; open?: () => void; menu?: (at: MenuAt) => void }[]; numeric?: string[]; phone?: string[]
}) {
  const right = columns.map((column, index) => numeric.includes(column) || (rows.length > 0 && isNumber(rows[0].cells[index])))
  const cellClass = (index: number) => [right[index] && 'num', phone && !phone.includes(columns[index]) && 'demo-phone-hide']
    .filter(Boolean).join(' ') || undefined
  return <div className="demo-sheet" tabIndex={0} role="region" aria-label={title}>
    <table><caption className="sr-only">{title}</caption>
      <thead><tr>{columns.map((column, index) => <th key={column} scope="col" className={cellClass(index)}>{column}</th>)}</tr></thead>
      <tbody>{rows.length ? rows.map(({ id, cells, open, menu }) => <tr key={id} className={open ? 'demo-row-link' : undefined}
        onContextMenu={menu && ((event) => { event.preventDefault(); menu({ x: event.clientX, y: event.clientY }) })}
        onClick={open && ((event) => {
          // Buttons and links inside the row keep their own action.
          if (!(event.target as HTMLElement).closest('button, a, input, select, label, summary')) open()
        })}>{cells.map((cell, index) => <td key={columns[index]} data-label={columns[index]} className={cellClass(index)}>{cell}</td>)}</tr>)
        : <tr><td colSpan={columns.length}>No matching records.</td></tr>}</tbody>
    </table>
  </div>
}
