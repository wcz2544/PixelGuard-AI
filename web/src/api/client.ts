import type { ApiClient } from '../../../src/shared/web-contracts.js';
import { HttpApiClient } from './http-client.js';
import { MockApiClient } from './mock-client.js';

export function createApiClient(): ApiClient {
  return import.meta.env.VITE_API_MODE === 'mock' ? new MockApiClient(window.localStorage) : new HttpApiClient();
}
