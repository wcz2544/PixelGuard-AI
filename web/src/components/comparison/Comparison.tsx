import { useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react';
import { Columns3, Maximize2, ScanLine, ZoomIn } from 'lucide-react';
import type { WebRunDetail } from '../../../../src/shared/web-contracts.js';
import { Empty, executionLabels, Modal } from '../ui.js';

type Figure = { label: string; url: string };
type Mode = 'side' | 'wipe' | 'zoom';
const clamp = (value: number, max: number, min = 0) => Math.min(max, Math.max(min, value));
const modes = [
  { id: 'side', label: '并排对比', icon: Columns3 },
  { id: 'wipe', label: '卷帘对比', icon: ScanLine },
  { id: 'zoom', label: '放大查细节', icon: ZoomIn },
] as const;

export function Comparison({ assets, execution, initialMode = 'side' }: {
  assets: WebRunDetail['assets']; execution?: WebRunDetail['record']['execution']; initialMode?: Mode;
}) {
  const { inputUrl, referenceUrl, outputUrl } = assets;
  const [mode, setMode] = useState<Mode>(initialMode === 'wipe' && (!inputUrl || !outputUrl) ? 'side' : initialMode);
  const [wipe, setWipe] = useState(50);
  const [zoom, setZoom] = useState(100);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef({ x: 0, y: 0 });
  const [lightbox, setLightbox] = useState(false);
  const figures = [
    { label: '商品原图', url: inputUrl }, { label: '参考场景图', url: referenceUrl }, { label: '生成图', url: outputUrl },
  ].filter((item): item is Figure => !!item.url);

  function moveWipe(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    setWipe(clamp(Math.round(100 * (event.clientX - bounds.left) / bounds.width), 100));
  }

  function nudge(event: KeyboardEvent<HTMLDivElement>) {
    const offsets = { ArrowLeft: -2, ArrowDown: -2, ArrowRight: 2, ArrowUp: 2 };
    if (event.key === 'Home' || event.key === 'End' || event.key in offsets) {
      event.preventDefault();
      event.stopPropagation();
      setWipe((value) => event.key === 'Home' ? 0 : event.key === 'End' ? 100 :
        clamp(value + offsets[event.key as keyof typeof offsets], 100));
    }
  }

  function changeZoom(value: number) {
    setZoom(value);
    setPan({ x: 0, y: 0 });
  }

  function renderFigures(magnified = false) {
    return <div className="image-grid" style={{ '--columns': Math.max(1, figures.length) } as CSSProperties}>
      {figures.map(({ label, url }) => <figure key={label}>
        <div className={'image-stage' + (magnified ? ' pan-stage' : '')}
          onPointerDown={magnified ? (event) => {
            if (zoom > 100 && event.button === 0) {
              drag.current = { x: event.clientX, y: event.clientY };
              event.currentTarget.setPointerCapture(event.pointerId);
            }
          } : undefined}
          onPointerMove={magnified ? (event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            const limit = (zoom / 100 - 1) / 2;
            const changeX = (event.clientX - drag.current.x) / bounds.width;
            const changeY = (event.clientY - drag.current.y) / bounds.height;
            drag.current = { x: event.clientX, y: event.clientY };
            setPan((position) => ({
              x: clamp(position.x + changeX, limit, -limit),
              y: clamp(position.y + changeY, limit, -limit),
            }));
          } : undefined}
          onDoubleClick={magnified ? () => changeZoom(100) : undefined}>
          <img src={url} alt={label} draggable={false} style={magnified ?
            { transform: 'translate(' + pan.x * 100 + '%, ' + pan.y * 100 + '%) scale(' + zoom / 100 + ')' } : undefined} />
        </div><figcaption>{label}</figcaption>
      </figure>)}
    </div>;
  }

  function zoomControls() {
    return <div className="row comparison-tools"><div className="segmented" aria-label="同步缩放">
      {[100, 150, 200].map((value) => <button key={value} type="button" aria-pressed={zoom === value} onClick={() => changeZoom(value)}>{value}%</button>)}
    </div><small className="muted">拖拽平移 · 双击复位</small>
      {!lightbox && <button type="button" className="subtle" onClick={() => setLightbox(true)}><Maximize2 size={14} strokeWidth={1.5} aria-hidden="true" />全屏灯箱</button>}
    </div>;
  }

  return <section className="panel comparison">
    <header className="section-head"><h2>成图对比</h2></header>
    {outputUrl && <div className="comparison-modes" role="group" aria-label="成图对比模式">
      {modes.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-pressed={mode === id} aria-label={label}
        aria-describedby={id === 'wipe' ? 'wipe-mode-help' : undefined} disabled={id === 'wipe' && !inputUrl}
        className={id === 'wipe' ? 'comparison-mode-wipe' : undefined} onClick={() => setMode(id)}>
        <Icon size={18} strokeWidth={1.5} aria-hidden="true" />
        <span><strong>{label}</strong>{id === 'wipe' && <>
          <span className="badge comparison-recommended">推荐</span>
          <small id="wipe-mode-help">左右拖动，对比原图与生成图</small>
        </>}</span>
      </button>)}
    </div>}
    <div className="comparison-content">
      {!outputUrl && <>
        <Empty><strong>{execution ? executionLabels[execution.status] + ' · ' : ''}无生成图</strong>
          <span>{execution?.errorCode ?? '暂无成图'}{execution?.message && ' · ' + execution.message}</span></Empty>
        {figures.length > 0 && renderFigures()}
      </>}
      {outputUrl && mode === 'side' && renderFigures()}
      {outputUrl && mode === 'wipe' && inputUrl && <>
        <div className="row comparison-tools"><span className="muted">商品原图 / 生成图</span>
          <div className="segmented">{[0, 50, 100].map((value) => <button key={value} type="button" onClick={() => setWipe(value)}>{value}%</button>)}</div>
        </div>
        <div className="image-stage wipe-stage" role="slider" tabIndex={0} aria-label="卷帘裁剪比例" aria-valuemin={0} aria-valuemax={100} aria-valuenow={wipe}
          onKeyDown={nudge} onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            moveWipe(event);
          }} onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) moveWipe(event); }}>
          <img src={outputUrl} alt="生成图" draggable={false} />
          <div className="wipe-layer" style={{ clipPath: 'inset(0 ' + (100 - wipe) + '% 0 0)' }}>
            <img src={inputUrl} alt="商品原图" draggable={false} />
          </div>
          <div className="wipe-line" style={{ left: wipe + '%' }}><span aria-hidden="true">‹ ›</span></div>
        </div>
      </>}
      {outputUrl && mode === 'zoom' && <>{zoomControls()}{renderFigures(true)}</>}
    </div>
    {lightbox && <Modal title="放大查细节" wide close={() => setLightbox(false)}>{zoomControls()}{renderFigures(true)}</Modal>}
  </section>;
}
