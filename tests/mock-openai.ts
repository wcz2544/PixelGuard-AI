import { once } from 'node:events';
import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

interface ChatRequest {
  method?: string;
  path?: string;
  authorization?: string;
  body: {
    model: string;
    temperature?: number;
    enable_thinking?: boolean;
    response_format?: { type: string };
    messages: Array<{
      role: string;
      content: string | Array<{ type: string; text?: string; image_url?: { url: string } }>;
    }>;
  };
}

export async function mockOpenAI(reply: (request: ChatRequest, response: ServerResponse) => void) {
  const requests: ChatRequest[] = [];
  const server = createServer((request, response) => {
    if (request.method !== 'POST') {
      response.writeHead(405, { 'Access-Control-Allow-Origin': '*' }).end();
      return;
    }
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const data = {
        method: request.method, path: request.url, authorization: request.headers.authorization,
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as ChatRequest['body'],
      };
      requests.push(data);
      reply(data, response);
    });
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const { port } = server.address() as AddressInfo;
  let closing: Promise<void> | undefined;
  return {
    baseUrl: `http://127.0.0.1:${port}/workspace/compatible-mode/v1`,
    requests,
    close: () => closing ??= new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}

export function sendCompletion(response: ServerResponse, content: string) {
  response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
    id: 'mock-chat', object: 'chat.completion', created: 0,
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
  }));
}

export const goodScores = { adherence: 5, fidelity: 5, structure: 5, visual: 4, coherence: 5 };
