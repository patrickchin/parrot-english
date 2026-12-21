import { Readable } from 'node:stream';
import FC from '@alicloud/fc20230330';
import OpenApi from '@alicloud/openapi-client';
import Credentials from '@alicloud/credentials';

export function createOwnerInvoker(endpoint, credential = new Credentials.default()) {
  if (!/^\d{12,20}\.cn-hongkong\.fc\.aliyuncs\.com$/.test(endpoint)) {
    throw new Error('Use the native Hong Kong FC API endpoint for this account.');
  }
  const client = new FC.default(new OpenApi.Config({
    endpoint, protocol: 'HTTPS', credential,
    connectTimeout: 10000, readTimeout: 85000,
  }));
  return async (method, rawPath, body) => {
    const event = {
      rawPath, requestContext: { http: { method } },
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? '' : JSON.stringify(body),
      isBase64Encoded: false,
    };
    const response = await client.invokeFunction('parrotbook-owner-packs', new FC.InvokeFunctionRequest({
      qualifier: 'LATEST', body: Readable.from([Buffer.from(JSON.stringify(event))]),
    }));
    if (response.statusCode !== 200 || !response.body) throw new Error('Owner invocation failed.');
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > 2 * 1024 * 1024) throw new Error('Owner response exceeded its limit.');
      chunks.push(bytes);
    }
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!(value.statusCode === 200 || Number.isInteger(value.statusCode) && value.statusCode >= 400 && value.statusCode < 600) ||
        typeof value.body !== 'string' || value.isBase64Encoded) throw new Error('Invalid owner response.');
    return { status: value.statusCode, data: JSON.parse(value.body) };
  };
}
