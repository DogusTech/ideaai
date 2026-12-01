"use client"

import { TuraenLogo } from "@/components/brand/turaen-logo"

type Props = {
  projectName?: string | null
  inspectorOpen: boolean
  onToggleSidebar: () => void
  onToggleInspector: () => void
  /** Opens the shared CommandPalette from the centered ⌘ K pill. */
  onOpenCommandPalette?: () => void
  /** Whether the active account holds a Pro entitlement (renders the badge). */
  isPro?: boolean
}

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)

export function DesktopTitlebar({ projectName, inspectorOpen, onToggleSidebar, onToggleInspector, onOpenCommandPalette, isPro = false }: Props) {
  return <header className="desktop-titlebar flex h-[40px] shrink-0 items-center gap-2 bg-[#fafafa] pl-2 pr-1 text-[12px] text-[#6b7280]">
    <button type="button" onClick={onToggleSidebar} className="titlebar-control" aria-label="Toggle sidebar" title="Toggle sidebar"><svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2.5" y="3" width="15" height="14" rx="3"/><path d="M7 3v14"/></svg></button>
    {/* Back / forward history controls (chrome only — wired to the browser session). */}
    <div className="flex items-center gap-0.5" aria-label="History">
      <button type="button" onClick={() => { if (typeof window !== "undefined") window.history.back() }} className="titlebar-control" aria-label="Back" title="Back"><svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M12 6l-4 4 4 4"/></svg></button>
      <button type="button" onClick={() => { if (typeof window !== "undefined") window.history.forward() }} className="titlebar-control" aria-label="Forward" title="Forward"><svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 6l4 4-4 4"/></svg></button>
    </div>
    <div className="ml-1 flex min-w-0 items-center gap-2">
      <TuraenLogo className="h-4 w-4 shrink-0 text-[#111827]" />
      <span className="shrink-0 text-[12px] font-semibold tracking-tight text-[#111827]">Turaen</span>
      {isPro && <span className="shrink-0 rounded-full border border-[#e5e7eb] bg-[#f1f3f5] px-1.5 py-[1px] text-[9px] font-semibold uppercase tracking-[0.08em] text-[#6b7280]">Pro</span>}
      <span className="min-w-0 truncate text-[11px] text-[#9ca3af]"><span className="mx-1.5 text-[#d1d5db]">/</span>{projectName || "workspace"}</span>
    </div>
    <div className="flex min-w-0 flex-1 justify-center px-2">
      <button type="button" onClick={onOpenCommandPalette} className="desktop-command-pill turaen-hover-pill inline-flex h-[26px] min-w-[200px] max-w-[340px] items-center gap-2 rounded-full border border-[#e5e7eb] bg-[#ffffff] px-3 text-[11px] text-[#9ca3af] transition-colors" aria-label="Open command palette" title="Search and run commands">
        <svg viewBox="0 0 20 20" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="9" cy="9" r="5.5"/><path d="M13.5 13.5 17 17"/></svg>
        <span className="min-w-0 flex-1 truncate text-left">Search or run a command</span>
        <kbd className="shrink-0 rounded-[5px] border border-[#e5e7eb] bg-[#f8f9fa] px-1.5 py-[1px] text-[9px] font-medium text-[#9ca3af]">{IS_MAC ? "⌘ K" : "Ctrl K"}</kbd>
      </button>
    </div>
    {/* Single vertical three-dot menu replaces the avatar, inspector grid, and window controls. */}
    <button type="button" onClick={onToggleInspector} className={`titlebar-control ${inspectorOpen ? "bg-[#f1f3f5]" : ""}`} aria-label="Toggle inspector" title="Toggle inspector">
      <svg viewBox="0 0 20 20" width="15" height="15" fill="currentColor" aria-hidden="true">
        <circle cx="10" cy="4.4" r="1.5" />
        <circle cx="10" cy="10" r="1.5" />
        <circle cx="10" cy="15.6" r="1.5" />
      </svg>
    </button>
  </header>
}
