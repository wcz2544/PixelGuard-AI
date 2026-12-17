import { parseVisionCompletion, visionRequest, visionRubricVersion } from '../../../src/shared/vision-judge.js';
import type { UserContent } from '../../../src/shared/vision-judge.js';

export const defaultBaseUrl = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
export const defaultModel = 'qwen3.8-max';

export interface LiveImages {
  inputUrl: string;
  outputUrl: string;
  referenceUrl?: string;
}

const maxImageEdge = 1024;
const maxFileBytes = 25 * 1024 * 1024;

export async function toImageDataUrl(file: Blob): Promise<string> {
  if (file.size > maxFileBytes) throw new Error('单张图片不能超过 25 MB。');
  try {
    const image = await createImageBitmap(file);
    try {
      const scale = Math.min(1, maxImageEdge / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const png = canvas.toDataURL('image/png');
      if (png.length <= 2 * 1024 * 1024) return png;
      // 优先保留无损细节。大图切换 JPEG 时先为透明区域填充白底。
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.92);
    } finally {
      image.close();
    }
  } catch {
    throw new Error('无法读取这张图片，请选择可正常打开的 PNG、JPEG 或 WebP 图片。');
  }
}

interface LiveJudgeOptions {
  baseUrl: string;
  model: string;
  apiKey: string;
  images: LiveImages;
  prompt: string;
  includeMarketing: boolean;
  signal: AbortSignal;
}

export async function evaluateImages(options: LiveJudgeOptions) {
  const { baseUrl, model, images, prompt, includeMarketing, signal } = options;
  const apiKey = options.apiKey.trim();
  if (!apiKey) throw new Error('请填写 API Key 后再开始评测。');
  if (!model.trim()) throw new Error('请填写支持图片输入的模型名称。');

  let endpoint: URL;
  try {
    endpoint = new URL(baseUrl);
    if (!['https:', 'http:'].includes(endpoint.protocol) || endpoint.username || endpoint.password ||
        endpoint.hash) throw new Error();
    endpoint.pathname = endpoint.pathname.replace(/\/+$/, '') + '/chat/completions';
  } catch {
    throw new Error('请输入有效的 HTTP 或 HTTPS 模型接口地址。');
  }

  const content: UserContent[] = [{ type: 'text', text: '生成提示词：' + prompt }];
  for (const [label, url] of [
    ['商品原图', images.inputUrl], ['参考场景图', images.referenceUrl], ['生成图', images.outputUrl],
  ] as const) {
    if (!url) continue;
    content.push({ type: 'text', text: label }, { type: 'image_url', image_url: { url } });
  }
  const timeout = AbortSignal.timeout(90_000);
  let responseText: string;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      credentials: 'omit',
      redirect: 'manual',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, timeout]),
      body: JSON.stringify(visionRequest(model.trim(), content, includeMarketing)),
    });
    if (!response.ok) {
      // 接口错误正文可能含密钥或内部诊断，界面只使用固定提示和状态码。
      void response.body?.cancel().catch(() => {});
      if (response.status === 401 || response.status === 403) throw new LiveHttpError('鉴权失败，请检查 API Key 和模型访问权限。');
      if (response.type === 'opaqueredirect') throw new LiveHttpError('接口发生重定向，请填写最终的模型接口地址。');
      throw new LiveHttpError('模型接口返回 HTTP ' + response.status + '，请检查接口地址、模型名称和额度。');
    }
    responseText = await response.text();
  } catch (error) {
    if (error instanceof LiveHttpError) throw error;
    if (timeout.aborted) throw new Error('模型响应超时，请稍后重试或更换响应更快的视觉模型。');
    throw new Error('无法连接模型接口。请检查网络和地址，并确认接口允许当前网页来源通过 CORS 访问。');
  }

  const redact = (text: string) => text.includes(apiKey) ? '[REDACTED]' : text;
  try {
    const parsed = parseVisionCompletion(responseText, includeMarketing, redact);
    const { marketing, ...judgment } = parsed;
    return {
      judge: { ...judgment, model: redact(model.trim()), source: 'live', status: 'SUCCESS', rubricVersion: visionRubricVersion } as const,
      marketing,
      reportPrompt: redact(prompt),
    };
  } catch {
    throw new Error('模型返回的 JSON 格式或评分字段不符合要求，请重试或更换支持 JSON 输出的视觉模型。');
  }
}

class LiveHttpError extends Error {}
