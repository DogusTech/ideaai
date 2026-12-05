// Turaen Sans is the sole UI/display/mono font for the entire app. It is
// declared once as a global @font-face in app/inter.css (loading
// /fonts/TuraenSans/Web-TT/TuraenSans.woff2 with format('woff2') and
// /fonts/TuraenSans/Web-TT/TuraenSans.woff with format('woff') as the ordered
// fallback) and referenced through the --font-sans / --font-display /
// --font-heading / --font-mono tokens; no next/font loader is required here.
//
// The @font-face declares `font-weight: 400` -- the single static weight the
// shipped face actually carries (it has no fvar/`wght` axis) -- together with
// `font-synthesis-weight: none`, so the browser never synthesizes a heavier
// stroke for a weight the face does not have. Earlier ranges (`400 500` and
// before that `100 900`) advertised a variable range that does not exist and
// made some glyph runs of a heading render bolder than others.
//
// Only 'Turaen Sans' is declared anywhere: no 'Inter', 'SFMono-Regular',
// system-ui, -apple-system, sans-serif or monospace fallbacks remain in any
// CSS variable, @font-face stack or font utility class. Use the
// --font-unnamed-regular token or the Tailwind `font-unnamed` utility to opt
// into the family explicitly per element. The superseded assets (the root-level
// Unnamed-Regular.ttf / Unnamed-Regular-SVG.ttf and the
// TuraenSansRegular/OpenType-TT + OpenType-PS variants) are left on disk but
// unreferenced.
export {};
