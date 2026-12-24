import { useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router";
import { BarChart3, CalendarDays, Home, Monitor, Moon, Plus, Sun, UserRound, UsersRound } from "lucide-react";
import {
  ACCENT_INK, ACTION, ACTION_EDGE, BODY_FONT, COURT_LINE, DANGER, HERO, INK, INK_2, INK_3, LINE, ON_ACTION, ON_HERO, ON_STRONG, PAGE_BG, STRONG, SURFACE, SURFACE_2,
  applyAppearance, readAppearance, type Appearance,
} from "../theme";
import { PickleballPlus } from "./PickleballPlus";
import { PickleProLogo, PickleProMark, pressable } from "./primitives";
import { PhoneViewToggle } from "./PhoneView";

const TEXT_SIZE_KEY = "picklepro.largeText";

function readLargeText(): boolean {
  try {
    return window.localStorage.getItem(TEXT_SIZE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Scales every rem-based size on the page, remembered on this device. */
export function LargeTextToggle({ tone = "light" }: { tone?: "light" | "dark" }) {
  const [large, setLarge] = useState(readLargeText);
  useEffect(() => {
    document.documentElement.style.fontSize = large ? "118.75%" : "";
    try {
      window.localStorage.setItem(TEXT_SIZE_KEY, large ? "1" : "0");
    } catch {
      // Storage can be blocked; the setting then lasts for this visit only.
    }
  }, [large]);
  const dark = tone === "dark";
  return (
    <button type="button" aria-pressed={large} onClick={() => setLarge((v) => !v)}
      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] px-3 py-2 text-sm font-semibold ${pressable}`}
      style={{ color: dark ? "#eef3ee" : INK, border: `1px solid ${dark ? "rgba(255,255,255,0.3)" : large ? STRONG : LINE}`,
        background: large ? (dark ? "rgba(255,255,255,0.12)" : SURFACE_2) : "transparent" }}>
      <span aria-hidden="true" style={{ fontSize: "0.8em" }}>A</span><span aria-hidden="true" style={{ fontSize: "1.2em" }}>A</span>
      {large ? "Normal text" : "Larger text"}
    </button>
  );
}

const APPEARANCE_ORDER: Appearance[] = ["system", "light", "dark"];
const APPEARANCE_LABEL: Record<Appearance, string> = { system: "Match device", light: "Light", dark: "Dark" };

/** Cycles light, dark and "match device". Settings has the same choice as a list. */
export function AppearanceToggle() {
  const [value, setValue] = useState<Appearance>(readAppearance);
  const next = APPEARANCE_ORDER[(APPEARANCE_ORDER.indexOf(value) + 1) % APPEARANCE_ORDER.length];
  const Icon = value === "light" ? Sun : value === "dark" ? Moon : Monitor;
  return (
    <button type="button" onClick={() => { applyAppearance(next); setValue(next); }}
      aria-label={`Appearance: ${APPEARANCE_LABEL[value]}. Switch to ${APPEARANCE_LABEL[next]}`} title={`Appearance: ${APPEARANCE_LABEL[value]}`}
      className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${pressable}`} style={{ color: INK_2 }}>
      <Icon size={20} aria-hidden="true" />
    </button>
  );
}

/** A count on a tab (for example buddy requests waiting for an answer); hidden at zero. */
function Badge({ count, label }: { count?: number; label: string }) {
  if (!count) return null;
  return <>
    <span aria-hidden="true" className="absolute -right-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-bold leading-none"
      style={{ background: DANGER, color: PAGE_BG }}>{count > 9 ? "9+" : count}</span>
    <span className="sr-only">, {count} {label}</span>
  </>;
}

export type TabBadges = Partial<Record<string, number>>;

const TABS = [
  { href: "#/", label: "Home", icon: Home, match: (p: string) => p === "/" },
  { href: "#/sessions", label: "Sessions", icon: CalendarDays, match: (p: string) => p.startsWith("/sessions") || p.startsWith("/shared-game/") },
  { href: "#/new", label: "Log", icon: Plus, match: (p: string) => p === "/new", primary: true },
  { href: "#/progress", label: "Progress", icon: BarChart3, match: (p: string) => p === "/progress" || p === "/tests" },
  // Clubs and the queue first, then My partners, Find and Shared.
  { href: "#/players", label: "Community", icon: UsersRound,
    match: (p: string) => p === "/players" || p.startsWith("/clubs/") || p.startsWith("/play/") || p.startsWith("/competition/") || p === "/buddy" || p === "/partners" || p.startsWith("/shared/") },
  { href: "#/profile", label: "Profile", icon: UserRound, match: (p: string) => p.startsWith("/profile") },
] as const;

/**
 * Phone tab bar (Design B): a floating dark bar with four tabs and the raised yellow
 * "+" for logging a game in the middle. Profile is the avatar in the top bar.
 */
function BottomTabs({ badges }: { badges?: TabBadges }) {
  const { pathname } = useLocation();
  const tabs = TABS.filter((t) => t.href !== "#/profile");
  return (<>
    {/* The page fades out behind the floating bar, so no half lines of text show around it. */}
    <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 bottom-0 z-20 desktop:hidden"
      style={{ height: "calc(84px + env(safe-area-inset-bottom))", background: `linear-gradient(to top, ${PAGE_BG} 45%, transparent)` }} />
    <nav aria-label="Main" className="fixed z-30 desktop:hidden"
      style={{ left: "max(14px, env(safe-area-inset-left))", right: "max(14px, env(safe-area-inset-right))",
        bottom: "calc(14px + env(safe-area-inset-bottom))" }}>
      <ul className="mx-auto grid h-[66px] max-w-lg items-center rounded-[24px]"
        style={{ background: HERO, gridTemplateColumns: "1fr 1fr 70px 1fr 1fr", paddingInline: 6, boxShadow: "0 10px 28px rgba(11,26,19,.35)" }}>
        {tabs.map((tab) => {
          const active = tab.match(pathname);
          const Icon = tab.icon;
          const count = badges?.[tab.href] ?? 0;
          if ("primary" in tab) return (
            <li key={tab.href} className="justify-self-center">
              <a href={tab.href} aria-label="Log a game" aria-current={active ? "page" : undefined}
                className="-mt-[34px] grid h-[62px] w-[62px] place-items-center rounded-full transition-transform duration-150 active:scale-[0.94] motion-reduce:transition-none"
                style={{ boxShadow: `0 0 0 6px ${PAGE_BG}, 0 8px 18px rgba(240,173,0,.45)` }}>
                <PickleballPlus size={62} />
              </a>
            </li>
          );
          return (
            <li key={tab.href}>
              <a href={tab.href} aria-label={count ? `${tab.label}, ${count} waiting` : tab.label}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-[58px] flex-col items-center justify-center gap-[3px] text-[11px] tracking-[-0.01em] ${active ? "font-bold" : "font-semibold"} transition-[color,scale] duration-150 ease-out active:scale-[0.94] motion-reduce:transition-none`}
                style={{ color: active ? ACTION : "#9fb3a6" }}>
                <span className="relative"><Icon size={24} strokeWidth={active ? 2.4 : 1.9} aria-hidden="true" />
                  <Badge count={count} label="waiting" /></span>
                <span aria-hidden="true" style={{ fontSize: 11 }}>{tab.label}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  </>);
}

/**
 * Computer navigation: a left sidebar instead of the bottom tab bar. It narrows to an icon
 * rail when the browser window is small, so the bottom bar never appears on a computer.
 */
function SideNav({ account, badges }: { account?: ReactNode; badges?: TabBadges }) {
  const { pathname } = useLocation();
  const items = TABS.filter((t) => !("primary" in t));
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-20 flex-col items-center border-r px-3 py-6 desktop:flex lg:w-64 lg:items-stretch lg:px-4" style={{ background: SURFACE, borderColor: LINE }}>
      <a href="#/" aria-label="PicklePro home" className="lg:px-2">
        <span className="lg:hidden"><PickleProMark size={44} /></span>
        <span className="hidden lg:block"><PickleProLogo size="sm" tone="light" /></span>
      </a>
      <a href="#/new" aria-label="Log a game" title="Log a game" className={`mt-6 flex h-12 w-12 items-center justify-center gap-2 rounded-full text-[0.95rem] font-bold lg:w-auto ${pressable}`}
        style={{ background: ACTION, color: ON_ACTION, border: `1px solid ${ACTION_EDGE}` }}><PickleballPlus size={30} /><span className="hidden lg:inline">Log a game</span></a>
      <nav aria-label="Sidebar" className="mt-6 w-full">
        <ul className="space-y-1">
          {items.map((tab) => {
            const active = tab.match(pathname);
            const Icon = tab.icon;
            return (
              <li key={tab.href}>
                <a href={tab.href} aria-current={active ? "page" : undefined} title={tab.label}
                  className="flex min-h-[44px] items-center justify-center gap-3 rounded-full px-3 text-sm font-semibold transition-colors hover:bg-sunken lg:justify-start"
                  style={active ? { background: SURFACE_2, color: INK } : { color: INK_2 }}>
                  <span className="relative"><Icon size={19} strokeWidth={active ? 2.4 : 1.9} aria-hidden="true" style={active ? { color: ACCENT_INK } : undefined} />
                    <Badge count={badges?.[tab.href]} label="waiting" /></span><span className="sr-only lg:not-sr-only">{tab.label}</span>
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="mt-auto hidden w-full items-center gap-2 lg:flex lg:justify-start"><AppearanceToggle /><PhoneViewToggle /></div>
      <div className="mt-auto flex flex-col items-center gap-2 lg:hidden"><AppearanceToggle /><PhoneViewToggle compact /></div>
      <div className="mt-3 hidden space-y-3 px-2 lg:block">
        {account}
        <p className="text-xs leading-relaxed" style={{ color: INK_3 }}>PicklePro research prototype. Video findings have not yet been validated on real footage.</p>
      </div>
    </aside>
  );
}

/** Faint pickleball court lines behind the screen, like the court the player stands on. */
function CourtBackdrop() {
  return (
    <svg aria-hidden="true" viewBox="0 0 340 740" preserveAspectRatio="xMidYMin slice"
      className="pointer-events-none fixed inset-x-0 top-0 z-0 mx-auto h-[100dvh] w-full max-w-xl desktop:hidden">
      <g fill="none" stroke={COURT_LINE} strokeWidth="2">
        <rect x="34" y="40" width="272" height="660" />
        <line x1="34" y1="370" x2="306" y2="370" strokeWidth="5" />
        <line x1="34" y1="265" x2="306" y2="265" /><line x1="34" y1="475" x2="306" y2="475" />
        <line x1="170" y1="40" x2="170" y2="265" /><line x1="170" y1="475" x2="170" y2="700" />
      </g>
    </svg>
  );
}

/**
 * Mobile-first frame. `tabs` shows the app's navigation (signed-in screens):
 * bottom tabs on phones, a sidebar and wider content on desktop. `wide` lets
 * research tools use more of a desktop screen.
 */
export function AppShell({ children, right, nav, tabs = false, wide = false, avatar, badges }: {
  children: ReactNode; right?: ReactNode; nav?: ReactNode; tabs?: boolean; wide?: boolean;
  /** The player's photo for the Profile button in the phone tab bar. */ avatar?: ReactNode;
  /** Counts shown on tabs, keyed by the tab's link (e.g. "#/players"). */ badges?: TabBadges;
}) {
  // Phones: one column. Tablets: the same layout, wider and with larger type.
  // Desktop: the signed-in app uses the whole screen beside the sidebar.
  const width = wide ? "max-w-6xl" : tabs ? "max-w-xl md:max-w-none" : "max-w-xl md:max-w-3xl";
  return (
    <div style={{ background: PAGE_BG, minHeight: "100vh", color: INK, fontFamily: BODY_FONT }}>
      {/* A button rather than a "#" link, because the hash holds the app's route. */}
      <button type="button" onClick={() => document.getElementById("main-content")?.focus()}
        className="sr-only z-50 rounded-xl px-4 py-2 text-sm font-bold focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
        style={{ background: STRONG, color: ON_STRONG }}>Skip to main content</button>
      <CourtBackdrop />
      {tabs && <SideNav account={right} badges={badges} />}
      <div className={`relative z-[1] ${tabs ? "desktop:pl-20 desktop:lg:pl-64" : ""}`}>
        {/* Signed in on a phone, the top bar is the start of each screen's dark band (Design B). */}
        <header className={`sticky top-0 z-20 ${tabs ? "desktop:hidden" : "border-b"}`} style={{ background: tabs ? HERO : PAGE_BG,
          color: tabs ? ON_HERO : INK, borderColor: LINE, paddingTop: "env(safe-area-inset-top)" }}>
          <div className={`${width} mx-auto flex min-h-[60px] items-center justify-between gap-3 px-4 md:px-6`}>
            <a href="#/" aria-label="PicklePro home"><PickleProLogo size="sm" tone={tabs ? "dark" : "light"} /></a>
            {tabs
              ? <a href="#/profile" aria-label="Your profile" className={`grid h-11 w-11 place-items-center rounded-full ${pressable}`}>
                  <span className="rounded-full" style={{ boxShadow: `0 0 0 2px ${ACTION}` }}>{avatar}</span></a>
              : <div className="flex min-w-0 items-center gap-1">{right}</div>}
          </div>
          {nav && <nav className={`${width} mx-auto flex flex-wrap gap-x-4 gap-y-1 px-4 pb-2 text-sm font-semibold`}>{nav}</nav>}
        </header>
        <main id="main-content" tabIndex={-1} className={`${width} mx-auto px-4 pt-5 outline-none ${tabs ? "pb-32 md:px-6 md:pt-6 lg:px-10 lg:pt-8 desktop:pb-12" : "pb-10 md:px-6"}`}>{children}</main>
        {!tabs && <footer className="px-4 pb-6 text-center text-xs" style={{ color: INK_3 }}>
          PicklePro research prototype. Video findings depend on visibility and have not yet been validated on real footage.
        </footer>}
      </div>
      {tabs && <BottomTabs badges={badges} />}
    </div>
  );
}
