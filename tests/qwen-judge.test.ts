import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';
import { VlmJudgeResultSchema } from '../src/contracts.js';
import type { JudgeInput } from '../src/contracts.js';
import { QwenJudge } from '../src/judges/qwen-judge.js';
import { goodScores, mockOpenAI, sendCompletion } from './mock-openai.js';

const apiKey = 'test-only-qwen-' + 'opaque-credential';
const midsceneKey = 'fixture-midscene-token';
const assets = new URL('../lab/assets/', import.meta.url);
const batchDir = fileURLToPath(assets);
const input: JudgeInput = {
  input: { prompt: '让商品处于浅蓝场景中', imagePath: 'input.png' },
  image: { path: 'good.png', captureMethod: 'lab_asset' },
};

function createJudge(baseUrl: string, timeoutMs?: number) {
  return new QwenJudge(loadConfig('lab', {
    DASHSCOPE_API_KEY: apiKey, MIDSCENE_MODEL_API_KEY: midsceneKey,
    DASHSCOPE_BASE_URL: baseUrl, VLM_JUDGE_MODEL: 'fixture-qwen-vl',
  }), batchDir, timeoutMs);
}

async function dataUrl(name: string) {
  return 'data:image/png;base64,' + (await readFile(new URL(name, assets))).toString('base64');
}

test('QwenJudge 提交中文 Rubric 和有序 PNG，解析纯 JSON 与代码块并在本地计算结论', async (t) => {
  const server = await mockOpenAI((request, response) => {
    const hasReference = Array.isArray(request.body.messages[1]?.content)
      && request.body.messages[1].content.some(({ text }) => text === '参考场景图');
    const json = JSON.stringify(hasReference ? {
      scores: { ...goodScores, structure: 1 }, verdict: 'PASS', summary: '出现多余杯柄',
      defects: [{ type: 'STRUCTURE_ERROR', evidence: '杯身多出一个杯柄。' }],
    } : { scores: goodScores, verdict: 'BAD', summary: '成图正常', defects: [] });
    sendCompletion(response, hasReference ? '```json\n' + json + '\n```' : json);
  });
  t.after(server.close);
  const judge = createJudge(server.baseUrl + '/');
  const pass = VlmJudgeResultSchema.parse(await judge.judge(input));
  assert.equal(pass.source, 'live');
  assert.equal(pass.status, 'SUCCESS');
  assert.equal(pass.verdict, 'PASS');
  assert.equal(pass.model, 'fixture-qwen-vl');
  assert.deepEqual(pass.scores, goodScores);
  const bad = VlmJudgeResultSchema.parse(await judge.judge({
    ...input, input: { ...input.input, referenceImagePath: 'good.png' },
    image: { ...input.image, path: 'bad-anatomy.png' },
  }));
  assert.equal(bad.status, 'SUCCESS');
  assert.equal(bad.verdict, 'BAD');
  assert.equal(bad.scores?.structure, 1);
  assert.equal(bad.defects[0]?.type, 'STRUCTURE_ERROR');

  assert.equal(server.requests.length, 2);
  const userMessages = server.requests.map(({ method, path, authorization, body }) => {
    assert.equal(method, 'POST');
    assert.equal(path, '/workspace/compatible-mode/v1/chat/completions');
    assert.equal(authorization, 'Bearer ' + apiKey);
    assert.equal(body.model, 'fixture-qwen-vl');
    assert.equal(body.temperature, 0);
    assert.equal(body.enable_thinking, false);
    assert.deepEqual(body.response_format, { type: 'json_object' });
    assert.deepEqual(body.messages.map(({ role }) => role), ['system', 'user']);
    assert.match(String(body.messages[0]?.content), /提示遵循.*主体保真.*结构合理.*视觉质量.*场景协调/s);
    const user = body.messages[1]?.content;
    assert.ok(Array.isArray(user));
    return user;
  });
  const urls = userMessages.map((user) => user.flatMap(({ image_url }) => image_url?.url ?? []));
  assert.deepEqual(urls, [
    await Promise.all(['input.png', 'good.png'].map(dataUrl)),
    await Promise.all(['input.png', 'good.png', 'bad-anatomy.png'].map(dataUrl)),
  ]);
  assert.deepEqual(userMessages.map((user) => user.flatMap(({ text }) => text ?? [])), [
    ['生成提示词：' + input.input.prompt, '商品原图', '生成图'],
    ['生成提示词：' + input.input.prompt, '商品原图', '参考场景图', '生成图'],
  ]);
});

test('QwenJudge 记录 HTTP、JSON、网络和超时错误，结果及日志不包含密钥', async (t) => {
  const logs = ['log', 'warn', 'error'].map((level) => t.mock.method(console, level as 'log' | 'warn' | 'error', () => {}));
  const replies = [
    { status: 401, content: apiKey },
    { status: 500, content: apiKey },
    { status: 200, content: '非法 JSON ' + apiKey },
    { status: 200, content: JSON.stringify({ scores: { ...goodScores, visual: 6 }, summary: apiKey, defects: [] }) },
    { status: 200, content: JSON.stringify({ scores: goodScores, summary: apiKey, defects: [
      { type: 'OTHER', evidence: '服务返回了 ' + midsceneKey },
    ] }) },
  ];
  const server = await mockOpenAI((_request, response) => {
    const reply = replies.shift();
    if (!reply) {
      response.writeHead(200).write('{');
    } else if (reply.status === 200) {
      sendCompletion(response, reply.content);
    } else {
      response.writeHead(reply.status).end(reply.content);
    }
  });
  t.after(server.close);
  const judge = createJudge(server.baseUrl);
  const withoutOriginal = { ...input, input: { prompt: input.input.prompt } };
  for (const errorCode of ['JUDGE_HTTP_401', 'JUDGE_HTTP_500', 'JUDGE_INVALID_JSON', 'JUDGE_INVALID_JSON']) {
    assertFailed(await judge.judge(withoutOriginal), errorCode);
  }
  const echoed = VlmJudgeResultSchema.parse(await judge.judge(withoutOriginal));
  assert.equal(echoed.status, 'SUCCESS');
  assert.equal(echoed.summary, '[REDACTED]');
  assert.equal(echoed.defects[0]?.evidence, '[REDACTED]');
  assertFailed(await createJudge(server.baseUrl, 500).judge(withoutOriginal), 'JUDGE_TIMEOUT');
  await server.close();
  assertFailed(await judge.judge(withoutOriginal), 'JUDGE_NETWORK_ERROR');
  assertFailed(await judge.judge({ ...input, image: { ...input.image, path: 'missing.png' } }), 'JUDGE_IMAGE_READ_ERROR');
  assertFailed(await judge.judge({ ...input, image: { ...input.image, path: '../index.html' } }), 'JUDGE_IMAGE_READ_ERROR');
  assert.deepEqual(judge.skipped(), {
    source: 'live', model: 'fixture-qwen-vl', rubricVersion: '1.0', status: 'SKIPPED',
    scores: null, verdict: 'UNJUDGED', defects: [],
  });
  for (const log of logs) {
    const output = JSON.stringify(log.mock.calls.map(({ arguments: args }) => args));
    assert.ok(!output.includes(apiKey) && !output.includes(midsceneKey));
  }

  function assertFailed(value: unknown, errorCode: string) {
    const result = VlmJudgeResultSchema.parse(value);
    assert.deepEqual(result, { ...judge.skipped(), status: 'FAILED', errorCode });
    assert.ok(!JSON.stringify(result).includes(apiKey) && !JSON.stringify(result).includes(midsceneKey));
  }
});

test('QwenJudge 在同一请求评估营销，缺失或异常营销字段不影响五维 PASS', async (t) => {
  const valid = { score: 1, rationale: '背景留白过少', suggestion: '泄露字段 ' + apiKey };
  const examples = [valid, undefined, { score: 0, rationale: '' }, { score: 3, rationale: ' ' }, valid];
  const server = await mockOpenAI((_request, response) => {
    sendCompletion(response, JSON.stringify({
      scores: goodScores, summary: '五维合格', defects: [], marketing: examples.shift(),
    }));
  });
  t.after(server.close);
  const judge = createJudge(server.baseUrl);
  for (let i = 0; i < 5; i++) {
    const { marketing, ...result } = await judge.judge({ ...input, includeMarketing: i < 4 });
    assert.equal(server.requests.length, i + 1);
    assert.equal(VlmJudgeResultSchema.parse(result).verdict, 'PASS');
    assert.deepEqual(result.scores, goodScores);
    assert.deepEqual(marketing, i === 0 ? {
      score: 1, rationale: valid.rationale, suggestion: '[REDACTED]', rubricVersion: 'marketing-1.0',
    } : undefined);
    assert.equal(String(server.requests.at(-1)?.body.messages[0]?.content).includes('marketing'), i < 4);
  }
});
