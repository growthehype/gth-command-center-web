import { useEffect, useState } from 'react'
import { Eye } from 'lucide-react'
import { useAppStore } from '@/lib/store'
import { useCompanyProfile } from '@/hooks/useCompanyProfile'
import Topbar from './Topbar'
import Sidebar from './Sidebar'
import ToastContainer from '@/components/ui/Toast'
import CommandPalette from '@/components/command-palette/CommandPalette'
import AiPanel from '@/components/ai-panel/AiPanel'
import KeyboardShortcutsModal from '@/components/ui/KeyboardShortcutsModal'
import QuickAddModal from '@/components/ui/QuickAddModal'
import WelcomeModal from '@/components/ui/WelcomeModal'
import OnboardingWizard from '@/components/ui/OnboardingWizard'
import { syncEmailSignatureCache } from '@/lib/email-sig-cache'
import PomodoroTimer from '@/components/ui/PomodoroTimer'
import ErrorBoundary from '@/components/ui/ErrorBoundary'
import CommandStage from './CommandStage'
import BootSequence from './BootSequence'

// Page imports
import DailyBriefing from '@/pages/DailyBriefing'
import Dashboard from '@/pages/Dashboard'
import CalendarPage from '@/pages/Calendar'
import Clients from '@/pages/Clients'
import Contacts from '@/pages/Contacts'
import Projects from '@/pages/Projects'
import Tasks from '@/pages/Tasks'
import Meetings from '@/pages/Meetings'
import Invoices from '@/pages/Invoices'
import Hosting from '@/pages/Hosting'
import HomePage from '@/pages/Home'
import Financials from '@/pages/Financials'
import Profitability from '@/pages/Profitability'
import Jarvis from '@/pages/Jarvis'
import Outreach from '@/pages/Outreach'
import Services from '@/pages/Services'
import Templates from '@/pages/Templates'
import Goals from '@/pages/Goals'
import Credentials from '@/pages/Credentials'
import Documents from '@/pages/Documents'
import SOPs from '@/pages/SOPs'
import Notes from '@/pages/Notes'
import SettingsPage from '@/pages/Settings'
import ClientDetail from '@/pages/ClientDetail'
import EmailTemplatesPage from '@/pages/EmailTemplates'
import IntegrationsPage from '@/pages/Integrations'
import GmailInbox from '@/pages/GmailInbox'
import GoogleDrive from '@/pages/GoogleDrive'
import Agents from '@/pages/Agents'
import TabbedPage from '@/components/ui/TabbedPage'
import { PAGE_ALIASES } from '@/lib/store'

const tabbed = (tabs: React.ComponentProps<typeof TabbedPage>['tabs']) => {
  const Page = () => <TabbedPage tabs={tabs} />
  return Page
}

interface ShellProps {
  onLock?: () => void
}

const pageMap: Record<string, React.ComponentType> = {
  home: HomePage,
  claudia: Jarvis,
  briefing: DailyBriefing,
  dashboard: Dashboard,
  calendar: tabbed([
    { id: 'calendar', label: 'Calendar', component: CalendarPage },
    { id: 'meetings', label: 'Meeting notes', component: Meetings },
  ]),
  clients: tabbed([
    { id: 'clients', label: 'Clients', component: Clients },
    { id: 'contacts', label: 'Contacts', component: Contacts },
  ]),
  projects: Projects,
  tasks: Tasks,
  invoices: Invoices,
  hosting: Hosting,
  financials: tabbed([
    { id: 'overview', label: 'Overview', component: Financials },
    { id: 'profitability', label: 'Time & profit', component: Profitability },
  ]),
  outreach: Outreach,
  services: Services,
  templates: tabbed([
    { id: 'documents', label: 'Proposal & document templates', component: Templates },
    { id: 'email', label: 'Email templates', component: EmailTemplatesPage },
  ]),
  goals: Goals,
  credentials: Credentials,
  notes: tabbed([
    { id: 'notes', label: 'Notes', component: Notes },
    { id: 'sops', label: 'SOPs', component: SOPs },
  ]),
  settings: SettingsPage,
  'client-detail': ClientDetail,
  'integrations-settings': IntegrationsPage,
  'gmail': GmailInbox,
  'drive': tabbed([
    { id: 'drive', label: 'Google Drive', component: GoogleDrive },
    { id: 'documents', label: 'Documents', component: Documents },
  ]),
  'agents': Agents,
}

export default function Shell({ onLock }: ShellProps) {
  const { currentPage, setCommandPaletteOpen, setCurrentPage, setAiPanelOpen, aiPanelOpen, pomodoroOpen, setPomodoroOpen, sidebarOpen, setSidebarOpen, demoMode, exitDemoMode, settings, refreshSettings, focusMode, setFocusMode } = useAppStore()
  const profile = useCompanyProfile()
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [showOnboarding, setShowOnboarding] = useState(false)

  // Sync email signature cache whenever settings change
  useEffect(() => {
    if (Object.keys(settings).length > 0) {
      syncEmailSignatureCache()
    }
  }, [settings])

  // Show onboarding if not completed and not in demo mode
  useEffect(() => {
    if (!demoMode && settings.onboarding_completed !== 'true' && Object.keys(settings).length > 0) {
      // Only show if settings have loaded but onboarding not done
      // Give a small delay so the app doesn't flash
      const timer = setTimeout(() => {
        if (useAppStore.getState().settings.onboarding_completed !== 'true') {
          setShowOnboarding(true)
        }
      }, 800)
      return () => clearTimeout(timer)
    }
  }, [demoMode, settings])

  // Keyboard shortcuts
  useEffect(() => {
    let gPressed = false
    let gTimeout: ReturnType<typeof setTimeout>

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable

      // Ctrl/Cmd shortcuts work always
      if (e.ctrlKey || e.metaKey) {
        if (e.key === 'F' && e.shiftKey) { e.preventDefault(); setFocusMode(!focusMode); return }
        switch (e.key) {
          case 'k': e.preventDefault(); setCommandPaletteOpen(true); return
          case 'j': e.preventDefault(); setAiPanelOpen(!aiPanelOpen); return
          case 'n': e.preventDefault(); setQuickAddOpen(prev => !prev); return
          case 'l': e.preventDefault(); onLock?.(); return
          case ',': e.preventDefault(); setCurrentPage('settings'); return
        }
      }

      if (isInput) return

      // Escape
      if (e.key === 'Escape') {
        setCommandPaletteOpen(false)
        setAiPanelOpen(false)
        return
      }

      // G+key navigation
      if (e.key === 'g' || e.key === 'G') {
        gPressed = true
        clearTimeout(gTimeout)
        gTimeout = setTimeout(() => { gPressed = false }, 500)
        return
      }

      if (gPressed) {
        gPressed = false
        const goMap: Record<string, string> = {
          b: 'briefing', d: 'dashboard', c: 'clients', l: 'contacts',
          p: 'projects', t: 'tasks', i: 'invoices', f: 'financials',
          o: 'outreach', m: 'meetings',
        }
        const page = goMap[e.key.toLowerCase()]
        if (page) { e.preventDefault(); setCurrentPage(page) }
      }

      // ? to show keyboard shortcuts
      if (e.key === '?') {
        e.preventDefault()
        setShortcutsOpen(prev => !prev)
        return
      }

      // / to focus search
      if (e.key === '/') {
        e.preventDefault()
        setCommandPaletteOpen(true)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onLock, setCommandPaletteOpen, setCurrentPage, setAiPanelOpen, aiPanelOpen, focusMode, setFocusMode])

  // Browser back/forward button support + restore page from URL hash
  useEffect(() => {
    // On mount, check if URL hash contains a valid page (e.g. after OAuth redirect)
    const hashPage = window.location.hash?.replace('#', '')
    if (hashPage && (pageMap[hashPage] || PAGE_ALIASES[hashPage]) && hashPage !== currentPage) {
      setCurrentPage(hashPage, false)
      const resolved = PAGE_ALIASES[hashPage]?.[0] ?? hashPage
      window.history.replaceState({ page: resolved }, '', `#${resolved}`)
    } else if (!window.history.state?.page) {
      window.history.replaceState({ page: currentPage }, '', `#${currentPage}`)
    }

    const handlePopState = (e: PopStateEvent) => {
      const page = e.state?.page
      if (page && (pageMap[page] || PAGE_ALIASES[page])) {
        // Use pushHistory=false to avoid pushing again during back navigation
        setCurrentPage(page, false)
      }
    }

    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const PageComponent = pageMap[currentPage] || DailyBriefing

  return (
    <div className="h-screen w-screen flex flex-col bg-obsidian overflow-hidden">
      <Topbar onLock={onLock} onHelpClick={() => setShortcutsOpen(true)} />
      <div className="flex flex-1 overflow-hidden relative">
        {!focusMode && (
          <>
            {/* Mobile sidebar overlay */}
            {sidebarOpen && (
              <div className="fixed inset-0 bg-black/50 z-40 md:hidden" onClick={() => setSidebarOpen(false)} />
            )}
            {/* Sidebar - hidden on mobile unless open */}
            <div className={`
              fixed inset-y-0 left-0 z-50 w-56 transform transition-transform duration-300 ease-[cubic-bezier(0.25,0.1,0.25,1)] md:relative md:translate-x-0 md:w-[var(--sb-w,216px)] md:z-auto md:top-0!
              ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}
            `} style={{ top: 'var(--topbar-h, 44px)' }}>
              <Sidebar onNavigate={() => setSidebarOpen(false)} />
            </div>
          </>
        )}
        <div className="hud-stage flex-1 flex min-w-0">
        <CommandStage />
        <main className={`shell-main flex-1 min-w-0 overflow-y-auto p-3 md:p-6 ${focusMode ? 'focus-vignette' : ''}`}>
          {demoMode && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-border-hard bg-surface px-4 py-2 text-steel" style={{ fontSize: 13 }}>
              <span className="flex items-center gap-2.5 font-medium"><span className="brf-light" data-tone="warn" aria-hidden="true" />Demo mode. You are looking at sample data.</span>
              <button
                onClick={exitDemoMode}
                className="btn-ghost shrink-0"
                style={{ padding: '4px 10px' }}
              >
                Exit Demo
              </button>
            </div>
          )}
          <ErrorBoundary key={currentPage}>
            <div className="page-enter">
              <PageComponent />
            </div>
          </ErrorBoundary>
        </main>
        </div>
      </div>

      {focusMode && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40">
          <button
            onClick={() => setFocusMode(false)}
            className="flex items-center gap-2 px-4 py-2 bg-surface/90 border border-border rounded-full text-dim hover:text-polar transition-colors backdrop-blur-sm shadow-lg"
            style={{ fontSize: '11.5px', fontWeight: 600 }}
          >
            <Eye size={12} />
            Exit Focus Mode
          </button>
        </div>
      )}

      {aiPanelOpen && <AiPanel />}
      {pomodoroOpen && <PomodoroTimer onClose={() => setPomodoroOpen(false)} />}

      <CommandPalette />
      <QuickAddModal open={quickAddOpen} onClose={() => setQuickAddOpen(false)} />
      <KeyboardShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <WelcomeModal />
      <OnboardingWizard
        open={showOnboarding}
        onComplete={async () => {
          setShowOnboarding(false)
          await refreshSettings()
        }}
      />
      <ToastContainer />
      <BootSequence />
    </div>
  )
}
