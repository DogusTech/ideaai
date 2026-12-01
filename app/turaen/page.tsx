import './turaen.css';
import { TuraenLogo } from '@/components/brand/turaen-logo';

const STORE_URL =
  'https://apps.microsoft.com/store/detail/9P9SFWQGBSK7?cid=DevShareMCLPCS';

/* Lightweight inline icons (no icon library dependency on this route). */
type IconProps = { className?: string };

const MicrosoftIcon = ({ className }: IconProps) => (
  <svg className={className} width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M11.4 11.4H2.6V2.6h8.8v8.8Zm10 0h-8.8V2.6h8.8v8.8Zm-10 10H2.6v-8.8h8.8v8.8Zm10 0h-8.8v-8.8h8.8v8.8Z" />
  </svg>
);

const ArrowRight = ({ className }: IconProps) => (
  <svg className={className} width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 10h12M11 5l5 5-5 5" />
  </svg>
);

const Check = ({ className }: IconProps) => (
  <svg className={className} width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4.5 10.5 8 14l7.5-8" />
  </svg>
);

const Plus = ({ className }: IconProps) => (
  <svg className={className} width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d="M10 4.5v11M4.5 10h11" />
  </svg>
);

const SearchIcon = ({ className }: IconProps) => (
  <svg className={className} width="12" height="12" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    <circle cx="9" cy="9" r="5.5" />
    <path d="M13.5 13.5 17 17" strokeLinecap="round" />
  </svg>
);

const MoreDots = ({ className }: IconProps) => (
  <svg className={className} width="14" height="14" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
    <circle cx="10" cy="4.4" r="1.5" />
    <circle cx="10" cy="10" r="1.5" />
    <circle cx="10" cy="15.6" r="1.5" />
  </svg>
);

const FolderIcon = ({ className }: IconProps) => (
  <svg className={className} width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 5.5A1.5 1.5 0 0 1 4.5 4h3l1.5 1.8h6A1.5 1.5 0 0 1 16.5 7v7A1.5 1.5 0 0 1 15 15.5H4.5A1.5 1.5 0 0 1 3 14z" />
  </svg>
);

const MoonIcon = ({ className }: IconProps) => (
  <svg className={className} width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M15 11.5A5.5 5.5 0 0 1 8.5 5a5.5 5.5 0 1 0 6.5 6.5Z" />
  </svg>
);

const SparkleIcon = ({ className }: IconProps) => (
  <svg className={className} width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 3.5 11 7l3.5 1L11 9l-1 3.5L9 9 5.5 8 9 7z" />
    <path d="M15.5 12.5l.5 1.5 1.5.5-1.5.5-.5 1.5-.5-1.5-1.5-.5 1.5-.5z" />
  </svg>
);

const BriefcaseIcon = ({ className }: IconProps) => (
  <svg className={className} width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="6" width="14" height="9.5" rx="1.6" />
    <path d="M7 6V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1" />
  </svg>
);

const TerminalIcon = ({ className }: IconProps) => (
  <svg className={className} width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 7l3 3-3 3M11 13h4" />
  </svg>
);

const ArrowUpIcon = ({ className }: IconProps) => (
  <svg className={className} width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 16V4M5 9l5-5 5 5" />
  </svg>
);

export default function TuraenLandingPage() {
  return (
    <div>
      {/* ===================================================== Top navigation */}
      <header className="tl-nav">
        <div className="turaen-landing__wrap tl-nav__inner">
          <a className="tl-brand" href="#top" aria-label="Turaen home">
            <TuraenLogo className="tl-brand__mark" />
            <span className="tl-brand__word">Turaen</span>
          </a>
          <nav className="tl-nav__links" aria-label="Primary">
            <a className="tl-nav__link" href="#features">Features</a>
            <a className="tl-nav__link" href="#architecture">Architecture</a>
            <a className="tl-nav__link" href="#plans">Plans</a>
          </nav>
          <a className="tl-btn tl-btn--sm tl-btn--primary" href={STORE_URL} target="_blank" rel="noopener noreferrer">
            <MicrosoftIcon className="tl-btn__icon" />
            Download on Microsoft Store
          </a>
        </div>
      </header>

      <main id="top">
        {/* ============================================================= Hero */}
        <section className="turaen-landing__wrap tl-hero">
          <span className="tl-eyebrow">
            <span className="tl-eyebrow__dot" aria-hidden="true" />
            Local-first · Zero egress · Windows desktop
          </span>
          <h1 className="tl-hero__title">
            The autonomous engineering workspace that runs on your machine.
          </h1>
          <p className="tl-hero__lead">
            Turaen is a local-first autonomous engineering workspace. It edits real files,
            runs real terminal commands, and keeps working overnight on your own hardware —
            nothing leaves your machine unless you say so.
          </p>
          <div className="tl-hero__actions">
            <a className="tl-btn tl-btn--lg tl-btn--primary" href={STORE_URL} target="_blank" rel="noopener noreferrer">
              <MicrosoftIcon className="tl-btn__icon" />
              Get Turaen on Microsoft Store
            </a>
            <a className="tl-btn tl-btn--lg tl-btn--ghost" href="#features">
              Explore capabilities
              <ArrowRight className="tl-btn__icon" />
            </a>
          </div>
          <p className="tl-hero__note">Free to start · Runs on local models via Ollama</p>
        </section>

        {/* =============================================== Interactive preview */}
        <section className="turaen-landing__wrap" aria-label="Turaen workspace preview">
          <div className="tl-preview">
            <span className="tl-preview__glow" aria-hidden="true" />
            <div className="tl-window" role="img" aria-label="Preview of the Turaen desktop workspace">
              {/* Titlebar */}
              <div className="tl-titlebar">
                <div className="tl-traffic" aria-hidden="true"><i /><i /><i /></div>
                <span className="tl-titlebar__brand">
                  <TuraenLogo />
                  <span className="tl-titlebar__name">Turaen</span>
                </span>
                <span className="tl-titlebar__path"><b>/</b>workspace</span>
                <span className="tl-command">
                  <SearchIcon />
                  <span>Search or run a command</span>
                  <kbd>Ctrl K</kbd>
                </span>
                <span className="tl-titlebar__menu" aria-hidden="true"><MoreDots /></span>
              </div>

              {/* Body */}
              <div className="tl-window__body">
                {/* Sidebar */}
                <aside className="tl-side">
                  <div className="tl-side__brand">
                    <TuraenLogo />
                    <span>Turaen</span>
                  </div>

                  <div className="tl-side__actions">
                    <div className="tl-new-session"><Plus /><span>New Session</span></div>
                    <div className="tl-nav-item">
                      <BriefcaseIcon />
                      <span className="tl-nav-item__label">Plans</span>
                      <span className="tl-badge">Pro</span>
                    </div>
                    <div className="tl-nav-item">
                      <MoonIcon />
                      <span className="tl-nav-item__label">Night Shift</span>
                      <span className="tl-badge">Local</span>
                    </div>
                    <div className="tl-nav-item">
                      <SparkleIcon />
                      <span className="tl-nav-item__label">Skills</span>
                      <span className="tl-badge">Zero-Egress</span>
                    </div>
                  </div>

                  <div>
                    <div className="tl-side__label"><span>Projects</span><span>+</span></div>
                    <div className="tl-side__tree">
                      <div className="tl-tree-row is-active"><FolderIcon /><span>turaen</span></div>
                      <div className="tl-tree-row"><FolderIcon /><span>core-engine</span></div>
                      <div className="tl-tree-row"><FolderIcon /><span>integrations</span></div>
                    </div>
                  </div>
                </aside>

                {/* Canvas */}
                <div className="tl-canvas">
                  <div className="tl-welcome">
                    <div className="tl-welcome__mark"><TuraenLogo /></div>
                    <p className="tl-welcome__h">Welcome back. Where should we pick up?</p>
                  </div>

                  <div className="tl-composer">
                    <div className="tl-composer__input">
                      Ask anything, <b>@</b> to mention, <b>/</b> for actions
                      <span className="tl-composer__cursor" aria-hidden="true" />
                    </div>
                    <div className="tl-composer__hints">
                      <span className="tl-chip"><b>@</b> mentions</span>
                      <span className="tl-chip"><b>/</b> actions</span>
                    </div>
                    <div className="tl-composer__toolbar">
                      <span className="tl-tool"><SparkleIcon /> Local (Ollama)</span>
                      <span className="tl-tool tl-tool--muted">
                        <span className="tl-toggle">
                          <span className="tl-toggle__track" aria-hidden="true"><span /></span>
                          Full Autonomy
                        </span>
                      </span>
                      <span className="tl-tool tl-tool--muted"><TerminalIcon /> Terminal</span>
                      <span className="tl-composer__send" aria-hidden="true"><ArrowUpIcon /></span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ======================================================== Capabilities */}
        <section id="features" className="tl-section">
          <div className="turaen-landing__wrap">
            <div className="tl-section__head">
              <span className="tl-kicker">Capabilities</span>
              <h2 className="tl-h2">Everything the Turaen workspace can do</h2>
              <p className="tl-sub">
                A single, quiet surface for a full engineering loop: start a session,
                point it at a project, and let it plan, edit, run, and verify — locally.
              </p>
            </div>

            <div className="tl-grid">
              <article className="tl-card">
                <span className="tl-card__icon"><Plus /></span>
                <h3 className="tl-card__title">New Session & Multi-Project Workspace</h3>
                <span className="tl-card__tag">Instant</span>
                <p className="tl-card__text">
                  Spin up a fresh session in one click and switch between project folders
                  without losing context. Every workspace keeps its own history and rules.
                </p>
              </article>

              <article className="tl-card">
                <span className="tl-card__icon"><TerminalIcon /></span>
                <h3 className="tl-card__title">Integrated Terminal</h3>
                <span className="tl-card__tag">PowerShell</span>
                <p className="tl-card__text">
                  A real embedded terminal the agent drives directly. It runs commands,
                  reads stdout and stderr, and reacts to failures instead of guessing.
                </p>
              </article>

              <article className="tl-card">
                <span className="tl-card__icon"><FolderIcon /></span>
                <h3 className="tl-card__title">Workspace-Scoped File Ops</h3>
                <span className="tl-card__tag">@ mentions</span>
                <p className="tl-card__text">
                  Read, create, and patch files with <b>@</b> mentions and SEARCH/REPLACE
                  edits. Scoped strictly to the folders you open — nothing outside the workspace.
                </p>
              </article>

              <article className="tl-card">
                <span className="tl-card__icon"><SparkleIcon /></span>
                <h3 className="tl-card__title">Skills</h3>
                <span className="tl-card__tag">Zero-Egress</span>
                <p className="tl-card__text">
                  Reusable skills for testing, migrations, and refactors. Skills run against
                  local models with zero egress, so sensitive code never leaves the machine.
                </p>
              </article>

              <article className="tl-card">
                <span className="tl-card__icon"><MoonIcon /></span>
                <h3 className="tl-card__title">Night Shift</h3>
                <span className="tl-card__tag">Local</span>
                <p className="tl-card__text">
                  Queue long-running work and let Turaen keep going overnight on your own
                  hardware — safe, self-healing execution while you are away.
                </p>
              </article>

              <article className="tl-card">
                <span className="tl-card__icon"><Check /></span>
                <h3 className="tl-card__title">Plan & Verification Loop</h3>
                <span className="tl-card__tag">Inspectable</span>
                <p className="tl-card__text">
                  Watch the agent plan each step, land file changes, and verify its own work.
                  An inspector surfaces every plan step and diff as it happens.
                </p>
              </article>
            </div>
          </div>
        </section>


        {/* ======================================================== Architecture */}
        <section id="architecture" className="tl-section">
          <div className="turaen-landing__wrap">
            <div className="tl-section__head">
              <span className="tl-kicker">Architecture</span>
              <h2 className="tl-h2">A hybrid engine: local by default, cloud only on request</h2>
              <p className="tl-sub">
                Turaen is honest about where compute happens. Daytime work stays on your
                machine; heavier, opt-in work can reach cloud models or CI — always under
                your control.
              </p>
            </div>

            <div className="tl-arch">
              <div className="tl-arch__panel">
                <span className="tl-arch__tag tl-arch__tag--local"><i />Local engine</span>
                <h3 className="tl-arch__title">Your machine, your code</h3>
                <ul className="tl-arch__list">
                  <li><Check /><span><b>Local models</b> via Ollama — no API keys required to start.</span></li>
                  <li><Check /><span><b>Real terminal & filesystem</b> access, strictly workspace-scoped.</span></li>
                  <li><Check /><span><b>Zero egress</b> for Skills and Night Shift runs.</span></li>
                  <li><Check /><span><b>Fast, private</b> iterations that never leave the device.</span></li>
                </ul>
              </div>

              <div className="tl-arch__panel">
                <span className="tl-arch__tag"><i />Cloud engine</span>
                <h3 className="tl-arch__title">Opt-in reach when you need it</h3>
                <ul className="tl-arch__list">
                  <li><Check /><span><b>Cloud models</b> for heavier reasoning, chosen per session.</span></li>
                  <li><Check /><span><b>Deterministic execution</b> wired to the same terminal loop.</span></li>
                  <li><Check /><span><b>Explicit approval</b> gates before any high-impact action.</span></li>
                  <li><Check /><span><b>Full autonomy</b> available when you want to step away.</span></li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* ============================================================= Plans */}
        <section id="plans" className="tl-section">
          <div className="turaen-landing__wrap">
            <div className="tl-section__head">
              <span className="tl-kicker">Plans</span>
              <h2 className="tl-h2">Start free. Go further with Pro.</h2>
              <p className="tl-sub">
                The desktop app is free to download and use with local models. Upgrade in-app
                for larger models, unlimited Night Shift queues, and cloud reach.
              </p>
            </div>

            <div className="tl-plans">
              <div className="tl-plan">
                <span className="tl-plan__name">Free</span>
                <div className="tl-plan__price">$0 <small>/ forever</small></div>
                <ul className="tl-plan__list">
                  <li><Check /><span>Local models up to 3B parameters</span></li>
                  <li><Check /><span>One manual Night Shift task</span></li>
                  <li><Check /><span>Terminal, file ops & Skills</span></li>
                  <li><Check /><span>Zero-egress local runs</span></li>
                </ul>
                <a className="tl-btn tl-btn--lg tl-btn--ghost" href={STORE_URL} target="_blank" rel="noopener noreferrer">
                  <MicrosoftIcon className="tl-btn__icon" />
                  Download on Microsoft Store
                </a>
              </div>

              <div className="tl-plan tl-plan--featured">
                <span className="tl-plan__name">Pro</span>
                <div className="tl-plan__price">In-app <small>/ upgrade</small></div>
                <ul className="tl-plan__list">
                  <li><Check /><span>Larger local models (above 3B)</span></li>
                  <li><Check /><span>Unlimited Night Shift queue</span></li>
                  <li><Check /><span>Cloud models for heavier reasoning</span></li>
                  <li><Check /><span>Priority on new Skills & integrations</span></li>
                </ul>
                <a className="tl-btn tl-btn--lg tl-btn--primary" href={STORE_URL} target="_blank" rel="noopener noreferrer">
                  <MicrosoftIcon className="tl-btn__icon" />
                  Get Turaen on Microsoft Store
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* ========================================================= Final CTA */}
        <section className="turaen-landing__wrap">
          <div className="tl-cta">
            <h2 className="tl-cta__title">Bring an autonomous engineer to your desktop.</h2>
            <p className="tl-cta__text">
              Download Turaen from the Microsoft Store and start your first local session
              in under a minute.
            </p>
            <div className="tl-cta__actions">
              <a className="tl-btn tl-btn--lg tl-btn--primary" href={STORE_URL} target="_blank" rel="noopener noreferrer">
                <MicrosoftIcon className="tl-btn__icon" />
                Get Turaen on Microsoft Store
              </a>
            </div>
          </div>
        </section>
      </main>

      {/* ============================================================== Footer */}
      <footer className="tl-footer">
        <div className="turaen-landing__wrap tl-footer__inner">
          <span className="tl-footer__brand">
            <TuraenLogo />
            Turaen
          </span>
          <div className="tl-footer__links">
            <a href="#features">Features</a>
            <a href="#architecture">Architecture</a>
            <a href="#plans">Plans</a>
            <a href={STORE_URL} target="_blank" rel="noopener noreferrer">Microsoft Store</a>
          </div>
          <span className="tl-footer__meta">Local-first engineering workspace · Aeternexus, Inc.</span>
        </div>
      </footer>
    </div>
  );
}
