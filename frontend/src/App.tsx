import Chatbot from './components/Chatbot'
import Layout from './components/Layout'
import { AppProvider, useApp } from './lib/store'
import type { TabId } from './lib/types'
import AnalysisPage from './pages/Analysis'
import AuditPage from './pages/Audit'
import DiscoveryPage from './pages/Discovery'
import EvidencePage from './pages/Evidence'
import GapsPage from './pages/Gaps'
import HomePage from './pages/Home'
import IntelPage from './pages/Intel'
import JournalPage from './pages/Journal'
import ProtocolsPage from './pages/Protocols'
import ReviewPage from './pages/Review'
import TasksPage from './pages/Tasks'
import WritingPage from './pages/Writing'

const PAGES: Record<TabId, React.ComponentType> = {
  home: HomePage,
  discovery: DiscoveryPage,
  evidence: EvidencePage,
  tasks: TasksPage,
  gaps: GapsPage,
  protocols: ProtocolsPage,
  audit: AuditPage,
  analysis: AnalysisPage,
  writing: WritingPage,
  review: ReviewPage,
  journal: JournalPage,
  intel: IntelPage,
}

function ActiveTab() {
  const { activeTab } = useApp()
  const Page = PAGES[activeTab]
  return <Page />
}

export default function App() {
  return (
    <AppProvider>
      <Layout>
        <ActiveTab />
      </Layout>
      <Chatbot />
    </AppProvider>
  )
}
