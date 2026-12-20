import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ClipboardCheck, Images, LayoutDashboard, Moon, RefreshCw, RotateCcw, ScanLine, SquarePlay, Sun } from 'lucide-react';
import { BrowserRouter, HashRouter, Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { useWorkspace } from './api/workspace.js';
import { jobIsActive } from '../../src/shared/job-state.js';
import { Modal, Notice } from './components/ui.js';
import { Overview } from './pages/Overview.js';
import { Console } from './pages/Console.js';
import { Review } from './pages/Review.js';
import { Cases } from './pages/Cases.js';
import { LiveTest } from './pages/LiveTest.js';

const navigation = [
  { path: '/', label: '质量概览', icon: LayoutDashboard },
  { path: '/console', label: '巡检控制台', icon: SquarePlay },
  { path: '/live-test', label: '现场实测', icon: ScanLine },
  { path: '/batches', label: '批次与复核', icon: ClipboardCheck },
  { path: '/cases', label: '用例与素材', icon: Images },
];

function BrandMark() {
  return <svg className="brand-mark" width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"
      stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <rect x="8.5" y="8.5" width="2.75" height="2.75" rx="0.6" fill="currentColor" opacity="0.82" />
    <rect x="12.75" y="8.5" width="2.75" height="2.75" rx="0.6" fill="var(--accent)" />
    <rect x="8.5" y="12.75" width="2.75" height="2.75" rx="0.6" fill="currentColor" opacity="0.45" />
    <rect x="12.75" y="12.75" width="2.75" height="2.75" rx="0.6" fill="currentColor" opacity="0.82" />
  </svg>;
}

export function WorkspaceRouter({ children }: { children: ReactNode }) {
  return import.meta.env.VITE_ROUTER_MODE === 'hash'
    ? <HashRouter>{children}</HashRouter>
    : <BrowserRouter basename={import.meta.env.BASE_URL}>{children}</BrowserRouter>;
}

export function App() {
  const { api, job, reset, refresh } = useWorkspace();
  const location = useLocation();
  const [theme, setTheme] = useState(() => localStorage.getItem('pixelguard.theme') === 'light' ? 'light' : 'dark');
  const [scrolled, setScrolled] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const active = jobIsActive(job);
  const routeKey = location.pathname === '/batches' || location.pathname.startsWith('/batches/')
    ? '/batches'
    : location.pathname;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('pixelguard.theme', theme);
  }, [theme]);

  useEffect(() => {
    const syncScroll = () => setScrolled(window.scrollY > 8);
    syncScroll();
    window.addEventListener('scroll', syncScroll, { passive: true });
    return () => window.removeEventListener('scroll', syncScroll);
  }, []);

  async function resetDemo() {
    try {
      await reset();
      setError(false);
      setFeedback('已重置体验数据');
    } catch (failure) {
      setError(true);
      setFeedback((failure as Error).message);
    } finally {
      setConfirm(false);
    }
  }

  async function refreshHistory() {
    setRefreshing(true);
    try {
      await api.refreshHistory?.();
      refresh();
      setError(false);
      setFeedback('历史批次已刷新');
    } catch (failure) {
      setError(true);
      setFeedback((failure as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  return <div className="shell">
    <aside className="sidebar">
      <Link to="/" className="brand">
        <BrandMark />
        <span>PixelGuard AI<small>AIGC 商品图质检</small></span>
      </Link>
      <nav aria-label="一级导航">{navigation.map(({ path, label, icon: Icon }) =>
        <NavLink to={path} end={path === '/'} key={path}><Icon size={16} strokeWidth={1.5} aria-hidden="true" /><span>{label}</span></NavLink>)}</nav>
      <div className="sidebar-foot"><span className="status-dot dot-neutral" aria-hidden="true" />v2.0.0</div>
    </aside>
    <div className="workspace">
      <header className="topbar" data-scrolled={scrolled ? 'true' : undefined}>
        <span className="env-label">
          <span className={'status-dot ' + (api.resetDemoData ? 'dot-accent' : 'dot-neutral')} aria-hidden="true" />
          <span>{api.resetDemoData ? '在线体验 · 互动工作台' : '本地服务 · 完整模式'}</span>
        </span>
        <div className="top-actions">
          {active && job && <Link to="/console" className="active-job">
            <span className="status-dot dot-accent pulse-dot" aria-hidden="true" />
            <span>巡检中 <b className="mono">{job.completed}/{job.cases.length}</b></span>
            {job.currentCaseId && <span className="job-case mono">· {job.currentCaseId}</span>}
          </Link>}
          {api.resetDemoData && <button type="button" className="subtle" disabled={active} onClick={() => { setConfirm(true); setFeedback(''); }}>
            <RotateCcw size={14} strokeWidth={1.5} aria-hidden="true" />重置体验数据
          </button>}
          {api.refreshHistory && <button type="button" className="subtle" disabled={refreshing} onClick={() => void refreshHistory()}>
            <RefreshCw size={14} strokeWidth={1.5} aria-hidden="true" />刷新历史
          </button>}
          <button type="button" className="icon-button" aria-label={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
            onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}>
            {theme === 'dark' ? <Sun size={16} strokeWidth={1.5} aria-hidden="true" /> : <Moon size={16} strokeWidth={1.5} aria-hidden="true" />}
          </button>
        </div>
      </header>
      <main>
        {feedback && <div className="row feedback-banner"><Notice error={error}>{feedback}</Notice><button type="button" className="subtle" onClick={() => setFeedback('')}>关闭</button></div>}
        <div key={routeKey} className="route-view">
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/console" element={<Console />} />
            <Route path="/live-test" element={<LiveTest />} />
            <Route path="/batches/:batchId?" element={<Review />} />
            <Route path="/cases" element={<Cases />} />
            <Route path="*" element={<Notice>页面不存在。<Link to="/">返回质量概览</Link></Notice>} />
          </Routes>
        </div>
      </main>
    </div>
    {confirm && <Modal title="重置体验数据" close={() => setConfirm(false)}>
      <p>恢复示例批次，并清除本浏览器中的体验记录和人工复核。</p>
      <div className="row end"><button type="button" onClick={() => setConfirm(false)}>取消</button><button type="button" className="primary" onClick={() => void resetDemo()}>确认重置</button></div>
    </Modal>}
  </div>;
}
