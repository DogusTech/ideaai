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

/**
 * Thin wrapper over the Electron window channels. In the browser there is no
 * native window to drive, so each action degrades to a safe, quiet fallback
 * (best-effort History navigation for minimize/close) instead of throwing.
 */
function electronWindowApi() {
  if (typeof window === "undefined") return null
  return (window as Window & {
    electronAPI?: { invoke: (channel: string, ...args: unknown[]) => Promise<unknown> }
  }).electronAPI || null
}

async function invokeWindowControl(channel: "window:minimize" | "window:toggle-maximize" | "window:close") {
  const api = electronWindowApi()
  if (api?.invoke) {
    try { await api.invoke(channel); return } catch { /* fall through to browser fallback */ }
  }
  // Browser fallback: no native controls exist, so minimize/close fall back to
  // the closest web equivalent (history). Maximize is a no-op in the browser.
  if (typeof window !== "undefined" && channel !== "window:toggle-maximize") window.history.back()
}

/** Native-style window action glyphs: − minimize, □ maximize, × close. */
function WindowActionButtons() {
  return (
    <div className="titlebar-window-controls flex items-center gap-0.5" aria-label="Window controls">
      <button
        type="button"
        onClick={() => void invokeWindowControl("window:minimize")}
        className="titlebar-control titlebar-window-control"
        aria-label="Minimize window"
        title="Minimize"
      >
        <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M5 10h10" /></svg>
      </button>
      <button
        type="button"
        onClick={() => void invokeWindowControl("window:toggle-maximize")}
        className="titlebar-control titlebar-window-control"
        aria-label="Maximize or restore window"
        title="Maximize / Restore"
      >
        <svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="5" width="10" height="10" rx="1.5" /></svg>
      </button>
      <button
        type="button"
        onClick={() => void invokeWindowControl("window:close")}
        className="titlebar-control titlebar-window-control titlebar-window-control--close"
        aria-label="Close window"
        title="Close"
      >
        <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l8 8M14 6l-8 8" /></svg>
      </button>
    </div>
  )
}

export function DesktopTitlebar({ projectName, inspectorOpen, onToggleSidebar, onToggleInspector, onOpenCommandPalette, isPro = false }: Props) {
  return <header className="desktop-titlebar flex h-[40px] shrink-0 items-center gap-2 border-b border-[var(--turaen-hairline)] bg-[var(--turaen-frame)] pl-2 pr-1 text-[12px] text-[var(--turaen-sidebar-ink-muted)]">
    <button type="button" onClick={onToggleSidebar} className="titlebar-control" aria-label="Toggle sidebar" title="Toggle sidebar"><svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2.5" y="3" width="15" height="14" rx="3"/><path d="M7 3v14"/></svg></button>
    {/* Vertical hairline aligned with the sidebar toggle's right edge: the left
        sidebar is crisply separated from the main workspace canvas. */}
    <span aria-hidden="true" className="turaen-titlebar-divider -my-2" />
    {/* Back / forward history controls (chrome only — wired to the browser session). */}
    <div className="flex items-center gap-0.5" aria-label="History">
      <button type="button" onClick={() => { if (typeof window !== "undefined") window.history.back() }} className="titlebar-control" aria-label="Back" title="Back"><svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M12 6l-4 4 4 4"/></svg></button>
      <button type="button" onClick={() => { if (typeof window !== "undefined") window.history.forward() }} className="titlebar-control" aria-label="Forward" title="Forward"><svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 6l4 4-4 4"/></svg></button>
    </div>
    <div className="ml-1 flex min-w-0 items-center gap-2">
      <TuraenLogo className="h-4 w-4 shrink-0 text-[var(--turaen-sidebar-ink-strong)]" />
      <span className="shrink-0 text-[12px] font-semibold tracking-tight text-[var(--turaen-sidebar-ink-strong)]">Turaen</span>
      {isPro && <span className="turaen-sidebar-badge shrink-0 rounded-full px-1.5 py-[1px] text-[9px] font-semibold uppercase tracking-[0.08em]">Pro</span>}
      <span className="min-w-0 truncate text-[11px] text-[var(--turaen-sidebar-ink-subtle)]"><span className="mx-1.5 text-[var(--turaen-hairline)]">/</span>{projectName || "workspace"}</span>
    </div>
    <div className="flex min-w-0 flex-1 justify-center px-2">
      <button type="button" onClick={onOpenCommandPalette} className="desktop-command-pill turaen-hover-pill inline-flex h-9 w-[400px] min-w-[320px] max-w-[480px] flex-1 items-center gap-2.5 rounded-lg border border-[var(--turaen-hairline)] bg-[var(--turaen-surface)] px-3.5 text-[12.5px] text-[var(--turaen-ink-muted)] transition-colors" aria-label="Open command palette" title="Search and run commands">
        <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="9" cy="9" r="5.5"/><path d="M13.5 13.5 17 17"/></svg>
        <span className="min-w-0 flex-1 truncate text-left">Search or run a command</span>
        <kbd className="turaen-kbd shrink-0">{IS_MAC ? "⌘ K" : "Ctrl K"}</kbd>
      </button>
    </div>
    {/* Single vertical three-dot menu replaces the avatar, inspector grid, and window controls. */}
    <button type="button" onClick={onToggleInspector} className={`titlebar-control ${inspectorOpen ? "bg-[var(--turaen-hover)]" : ""}`} aria-label="Toggle inspector" title="Toggle inspector">
      <svg viewBox="0 0 20 20" width="15" height="15" fill="currentColor" aria-hidden="true">
        <circle cx="10" cy="4.4" r="1.5" />
        <circle cx="10" cy="10" r="1.5" />
        <circle cx="10" cy="15.6" r="1.5" />
      </svg>
    </button>
    {/* Native top-right window actions: − minimize, □ maximize/restore, × close. */}
    <WindowActionButtons />
  </header>
}
