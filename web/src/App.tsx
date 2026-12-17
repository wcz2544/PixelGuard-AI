import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Activity, Boxes, ClipboardCheck, LayoutDashboard, Moon, Play, RefreshCw, RotateCcw, ShieldCheck, Sparkles, Sun } from 'lucide-react';
import { BrowserRouter, HashRouter, Link, NavLink, Route, Routes } from 'react-router-dom';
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
  { path: '/console', label: '巡检控制台', icon: Play },
  { path: '/live-test', label: '现场实测', icon: Sparkles },
  { path: '/batches', label: '批次与复核', icon: ClipboardCheck },
  { path: '/cases', label: '用例与素材', icon: Boxes },
];

export function WorkspaceRouter({ children }: { children: ReactNode }) {
  return import.meta.env.VITE_ROUTER_MODE === 'hash'
    ? <HashRouter>{children}</HashRouter>
    : <BrowserRouter basename={import.meta.env.BASE_URL}>{children}</BrowserRouter>;
}

export function App() {
  const { api, job, reset, refresh } = useWorkspace();
  const [theme, setTheme] = useState(() => localStorage.getItem('pixelguard.theme') === 'light' ? 'light' : 'dark');
  const [confirm, setConfirm] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const active = jobIsActive(job);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('pixelguard.theme', theme);
  }, [theme]);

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
      <Link to="/" className="brand"><span className="brand-icon"><ShieldCheck size={20} /></span>
        <span>PixelGuard AI<small>AIGC 商品图质检</small></span>
      </Link>
      <nav aria-label="一级导航">{navigation.map(({ path, label, icon: Icon }) =>
        <NavLink to={path} end={path === '/'} key={path}><Icon size={17} /><span>{label}</span></NavLink>)}</nav>
      <div className="sidebar-foot"><span className="version-dot" /> v2.0.0</div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <span className="mock-badge"><span />{api.resetDemoData ? '在线体验 · 互动工作台' : '本地服务 · 完整模式'}</span>
        <div className="top-actions">
          {active && job && <Link to="/console" className="active-job"><Activity size={15} /> 巡检中 <b>{job.completed}/{job.cases.length}</b>{job.currentCaseId && <span>· {job.currentCaseId}</span>}</Link>}
          {api.resetDemoData && <button type="button" className="subtle" disabled={active} onClick={() => { setConfirm(true); setFeedback(''); }}><RotateCcw size={14} />重置体验数据</button>}
          {api.refreshHistory && <button type="button" className="subtle" disabled={refreshing} onClick={() => void refreshHistory()}><RefreshCw size={14} />刷新历史</button>}
          <button type="button" className="icon-button" aria-label={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
            onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
        </div>
      </header>
      <main>
        {feedback && <div className="row"><Notice error={error}>{feedback}</Notice><button className="subtle" onClick={() => setFeedback('')}>关闭</button></div>}
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/console" element={<Console />} />
          <Route path="/live-test" element={<LiveTest />} />
          <Route path="/batches/:batchId?" element={<Review />} />
          <Route path="/cases" element={<Cases />} />
          <Route path="*" element={<Notice>页面不存在。<Link to="/">返回质量概览</Link></Notice>} />
        </Routes>
      </main>
    </div>
    {confirm && <Modal title="重置体验数据" close={() => setConfirm(false)}>
      <p>重置初始示例批次，并清除当前浏览器中的体验记录和人工复核。</p>
      <div className="row end"><button onClick={() => setConfirm(false)}>取消</button><button className="primary" onClick={() => void resetDemo()}>确认重置</button></div>
    </Modal>}
  </div>;
}
