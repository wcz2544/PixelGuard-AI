import { useEffect, useRef, useState } from 'react';
import { ClipboardCopy, Images, Play, SlidersHorizontal } from 'lucide-react';
import { formatBugReport } from '../../../src/shared/bug-report.js';
import { defaultBaseUrl, defaultModel, evaluateImages, toImageDataUrl } from '../api/live-judge.js';
import type { LiveImages } from '../api/live-judge.js';
import { Assessment } from '../components/Assessment.js';
import { copyMarkdown } from '../components/clipboard.js';
import { Comparison } from '../components/comparison/Comparison.js';
import { Modal, Notice } from '../components/ui.js';
import { caseFixtures } from '../fixtures/mock-data.js';

const redCup = caseFixtures.find(({ caseId }) => caseId === 'LAB-03')!;
const samples = [
  { ...redCup, name: '红杯双柄变形', outputUrl: redCup.inputUrl.replace(/input\.png$/, 'bad-anatomy.png') },
  ...caseFixtures.flatMap((item) => item.outputUrl ? [{ ...item, outputUrl: item.outputUrl }] : []),
];

const imageFields = [
  { key: 'inputUrl', label: '商品原图', requirement: '必填' },
  { key: 'outputUrl', label: 'AI 生成图', requirement: '必填' },
  { key: 'referenceUrl', label: '参考场景图', requirement: '可选' },
] as const;

type Result = Awaited<ReturnType<typeof evaluateImages>> & {
  images: LiveImages; includeMarketing: boolean; durationMs: number; caseId: string;
};

async function loadSampleImage(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error();
  return toImageDataUrl(await response.blob());
}

export function LiveTest() {
  const [images, setImages] = useState<Partial<LiveImages>>({});
  const [prompt, setPrompt] = useState('');
  const [sampleId, setSampleId] = useState('');
  const [includeMarketing, setIncludeMarketing] = useState(false);
  const [baseUrl, setBaseUrl] = useState(defaultBaseUrl);
  const [model, setModel] = useState(defaultModel);
  const [apiKey, setApiKey] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result>();
  const [copyFeedback, setCopyFeedback] = useState('');
  const [bugPreview, setBugPreview] = useState('');
  const activeRequest = useRef<AbortController>(null);
  const busy = running || preparing;

  useEffect(() => () => activeRequest.current?.abort(), []);

  async function chooseSample(sample: typeof samples[number]) {
    setPreparing(true);
    setError('');
    try {
      const [inputUrl, outputUrl] = await Promise.all([
        loadSampleImage(sample.inputUrl), loadSampleImage(sample.outputUrl),
      ]);
      setImages({ inputUrl, outputUrl });
      setPrompt(sample.prompt);
      setSampleId(sample.caseId);
      setResult(undefined);
    } catch {
      setError('示例图片加载失败，请重试或选择本地图片。');
    } finally {
      setPreparing(false);
    }
  }

  async function chooseFile(key: keyof LiveImages, file: File) {
    setPreparing(true);
    setError('');
    try {
      const url = await toImageDataUrl(file);
      setImages((current) => ({ ...current, [key]: url }));
      setSampleId('');
      setResult(undefined);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setPreparing(false);
    }
  }

  async function run() {
    if (busy || activeRequest.current) return;
    const { inputUrl, outputUrl, referenceUrl } = images;
    if (!inputUrl || !outputUrl) {
      setError('请选择商品原图和 AI 生成图，或载入一组示例。');
      return;
    }
    const controller = new AbortController();
    activeRequest.current = controller;
    const submitted = { inputUrl, outputUrl, referenceUrl };
    const start = performance.now();
    setRunning(true);
    setError('');
    setResult(undefined);
    setCopyFeedback('');
    try {
      const response = await evaluateImages({
        baseUrl, model, apiKey, images: submitted, prompt, includeMarketing, signal: controller.signal,
      });
      setResult({
        ...response, images: submitted, includeMarketing,
        durationMs: Math.round(performance.now() - start), caseId: sampleId || '自定义商品图',
      });
    } catch (failure) {
      if (!controller.signal.aborted) setError((failure as Error).message);
    } finally {
      activeRequest.current = null;
      if (!controller.signal.aborted) setRunning(false);
    }
  }

  async function copyReport(current: Result) {
    const markdown = formatBugReport('现场实测', {
      record: {
        caseId: current.caseId, input: { prompt: current.reportPrompt },
        judge: current.judge, durationMs: current.durationMs,
      },
    });
    if (await copyMarkdown(markdown)) setCopyFeedback('已复制标准 Bug 单');
    else setBugPreview(markdown);
  }

  return <>
    <div className="page-heading">
      <div><h1>现场实测</h1><p>选择示例或上传图片，使用自己的视觉模型评测。</p></div>
    </div>
    <form className="live-form" autoComplete="off" onSubmit={(event) => { event.preventDefault(); void run(); }}>
      <div className="live-test-grid">
        <fieldset className="panel live-test-panel span-7" disabled={busy} aria-labelledby="live-images-heading">
          <header className="section-head"><h2 id="live-images-heading"><Images size={16} strokeWidth={1.5} aria-hidden="true" />图片输入</h2></header>
          <div className="live-test-body">
            <div className="row live-examples" aria-label="一键载入示例">
              {samples.map((sample) => <button type="button" key={sample.caseId} className="accent-button"
                onClick={() => void chooseSample(sample)}>{sample.name}</button>)}
            </div>
            <div className="live-upload-grid">{imageFields.map(({ key, label, requirement }) =>
              <div className="live-upload" key={key}>
                <label htmlFor={'live-' + key}>{label} <small>{requirement}</small></label>
                <div className={'live-thumbnail' + (images[key] ? ' has-image' : '')}>{images[key] ? <img alt={label + '预览'} src={images[key]} /> :
                  <span className="muted">未选择图片</span>}</div>
                <input id={'live-' + key} type="file" accept="image/*" onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = '';
                  if (file) void chooseFile(key, file);
                }} />
                {key === 'referenceUrl' && images[key] && <button className="subtle" type="button" onClick={() => {
                  setImages(({ inputUrl, outputUrl }) => ({ inputUrl, outputUrl }));
                  setResult(undefined);
                }}>移除参考图</button>}
              </div>)}</div>
            <p className="muted">每张最多 25 MB，浏览器会将长边缩至 1024 像素以内。</p>
          </div>
        </fieldset>
        <fieldset className="panel live-test-panel span-5" disabled={busy} aria-labelledby="live-config-heading">
          <header className="section-head"><h2 id="live-config-heading"><SlidersHorizontal size={16} strokeWidth={1.5} aria-hidden="true" />评测配置</h2></header>
          <div className="live-test-body">
            <label className="live-field">提示词<textarea rows={3} value={prompt} placeholder="输入生成商品图时使用的提示词"
              onChange={(event) => setPrompt(event.target.value)} /></label>
            <label className="switch-row"><input type="checkbox" role="switch" checked={includeMarketing}
              onChange={(event) => setIncludeMarketing(event.target.checked)} />
              <span>开启营销表现辅助评分<small>不改变五维客观画质判定</small></span></label>
            <section className="live-model" aria-labelledby="live-model-heading">
              <h3 id="live-model-heading">模型接口配置</h3>
              <label className="live-field">接口地址（Base URL）
                <input type="text" inputMode="url" spellCheck={false} value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} /></label>
              <label className="live-field">模型名称
                <input type="text" spellCheck={false} value={model} onChange={(event) => setModel(event.target.value)} /></label>
              <div className="live-key-row">
                <label className="live-field">API Key
                  <input type="password" autoComplete="off" aria-describedby="live-key-hint" value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)} /></label>
                <button type="button" disabled={!apiKey} onClick={() => setApiKey('')}>清除密钥</button>
              </div>
              <p className="muted" id="live-key-hint">密钥仅保留在当前页面内存中，由浏览器直发所填模型接口，刷新后清除。</p>
            </section>
            <button className="primary live-submit" type="submit"><Play size={16} strokeWidth={1.5} aria-hidden="true" />{running ? '正在评测…' : '开始评测'}</button>
            <p className="muted">评测会将图片和提示词发送至该接口，可能消耗模型额度。</p>
          </div>
        </fieldset>
      </div>
    </form>
    {preparing && <Notice>正在读取图片…</Notice>}
    {running && <Notice>正在评测…</Notice>}
    {error && <Notice error>{error}</Notice>}
    {result && <div className="live-test-grid live-test-results">
      <div className="span-7"><Comparison assets={result.images} initialMode="wipe" /></div>
      <div className="live-result-detail span-5">
        <Assessment judge={result.judge} marketing={result.marketing} marketingRequested={result.includeMarketing} />
        <div className="row"><button type="button" onClick={() => void copyReport(result)}><ClipboardCopy size={16} strokeWidth={1.5} aria-hidden="true" />复制标准 Bug 单</button>
          {copyFeedback && <span role="status" className="muted">{copyFeedback}</span>}</div>
      </div>
    </div>}
    {bugPreview && <Modal title="标准 Bug 单" close={() => setBugPreview('')}>
      <p>选中下方内容后复制。</p><textarea className="bug-preview" aria-label="Bug 单 Markdown" readOnly rows={10} value={bugPreview} />
    </Modal>}
  </>;
}
