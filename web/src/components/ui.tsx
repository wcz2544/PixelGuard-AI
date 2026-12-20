import { useEffect, useRef } from 'react';
import type { ReactNode, SelectHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Mode, QualityVerdict } from '../../../src/contracts.js';
import type { PublicRunRecord } from '../../../src/shared/web-contracts.js';

export const modeLabels = { demo: 'Demo', lab: 'Lab', real: 'Real' } as const;
export const executionLabels: Record<PublicRunRecord['execution']['status'], string> = {
  SUCCESS: '生成成功', FAILED: '执行失败', TIMEOUT: '生成超时', BLOCKED: '内容拦截', SKIPPED: '已跳过',
};
export const verdictLabels: Record<QualityVerdict, string> = {
  PASS: '通过', BAD: '画质坏例', REVIEW: '待复核', UNJUDGED: '未评分',
};
export const percent = (rate: number | null) => rate === null ? '—' :
  new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 }).format(rate);
export const dateTime = (date: string) =>
  new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(date));
export const shortDate = (date: string) =>
  new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit' }).format(new Date(date));

export function ModeBadge({ mode }: { mode: Mode }) {
  return <span className={'badge mode-' + mode}>{modeLabels[mode]}</span>;
}

export function Verdict({ value }: { value: QualityVerdict }) {
  return <span className={'badge verdict-' + value.toLowerCase()}>{verdictLabels[value]}</span>;
}

export function SelectField({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <span className={className ? 'select-wrap ' + className : 'select-wrap'}>
    <select {...props}>{children}</select>
    <ChevronDown className="select-chevron" size={14} strokeWidth={1.5} aria-hidden="true" />
  </span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <div className={'notice' + (error ? ' notice-error' : '')} role={error ? 'alert' : 'status'}>{children}</div>;
}

export function Modal({ title, close, children, drawer = false, wide = false }: {
  title: string; close: () => void; children: ReactNode; drawer?: boolean; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} aria-label={title} className={drawer ? 'drawer' : wide ? 'wide-dialog' : undefined}
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className="dialog-inner">
      <header className="section-head"><h2>{title}</h2><button type="button" onClick={close}>关闭</button></header>
      {children}
    </div>
  </dialog>;
}
