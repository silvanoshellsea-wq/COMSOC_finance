const iconPaths: Record<string, string> = {
  Dashboard: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  'General Ledger': 'M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01',
  'Final Allocation': 'M12 3a9 9 0 1 0 9 9h-9zM15 3.5A9 9 0 0 1 20.5 9H15z',
  'Cash & GCash': 'M3 8h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 8l12-4v4M16 14h1',
  Receipts: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3',
  Reconciliation: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM8 12.5l2.5 2.5L16 9.5',
  Reports: 'M4 20V11M10 20V5M16 20v-6M21 20H3',
  'Usage & Limits': 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  More: 'M5 12h.01M12 12h.01M19 12h.01',
  Add: 'M12 5v14M5 12h14',
}

export function Icon({ name }: { name: string }) {
  return <svg className="demo-icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === 'More' ? 3 : 1.8}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={iconPaths[name]} /></svg>
}
