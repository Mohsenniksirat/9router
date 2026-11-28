import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGeminiSseStreamAccumulator,
  createOpenAISseStreamAccumulator,
} from '../src/lib/sseParser';

test('OpenAI SSE parser: handles split lines across chunks, multiple tokens per chunk, usage chunk, and [DONE]', () => {
  const emitted: string[] = [];
  const acc = createOpenAISseStreamAccumulator((token) => emitted.push(token));

  // Chunk 1: a complete token followed by the first half of a split `data:` line
  acc.push(
    'data: {"id":"1","choices":[{"delta":{"content":"Hello"}}]}\n\n' +
      'data: {"id":"2","choices":[{"delta":{"con'
  );

  // Chunk 2: second half of split line + two more tokens in a single chunk
  acc.push(
    'tent":" world"}}]}\n\n' +
      'data: {"id":"3","choices":[{"delta":{"content":"!"}}]}\n' +
      'data: {"id":"4","choices":[{"delta":{"content":" How"}}]}\n\n'
  );

  // Chunk 3: comment keep-alive + usage-bearing final chunk + [DONE] sentinel
  acc.push(
    ': keep-alive\n\n' +
      'data: {"id":"5","choices":[],"usage":{"prompt_tokens":42,"completion_tokens":7,"total_tokens":49}}\n\n' +
      'data: [DONE]\n\n'
  );

  const result = acc.finish();

  assert.deepEqual(emitted, ['Hello', ' world', '!', ' How']);
  assert.equal(result.text, 'Hello world! How');
  assert.equal(result.done, true);
  assert.equal(result.emittedAnyToken, true);
  assert.deepEqual(result.usage, {
    promptTokens: 42,
    completionTokens: 7,
    totalTokens: 49,
  });
});

test('OpenAI SSE parser: returns zero usage when provider omits usage chunk (does not invent numbers)', () => {
  const emitted: string[] = [];
  const acc = createOpenAISseStreamAccumulator((token) => emitted.push(token));

  acc.push('data: {"choices":[{"delta":{"content":"Ping"}}]}\n\n');
  acc.push('data: {"choices":[{"delta":{"content":" pong"}}]}\n\n');
  acc.push('data: [DONE]\n\n');

  const result = acc.finish();

  assert.deepEqual(emitted, ['Ping', ' pong']);
  assert.equal(result.text, 'Ping pong');
  assert.deepEqual(result.usage, {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  });
});

test('Gemini SSE parser: handles split chunks and accumulates usageMetadata', () => {
  const emitted: string[] = [];
  const acc = createGeminiSseStreamAccumulator((token) => emitted.push(token));

  acc.push('data: {"candidates":[{"content":{"parts":[{"text":"Sala');
  acc.push(
    'm "}]}}]}\r\n\r\n' +
      'data: {"candidates":[{"content":{"parts":[{"text":"9Router"}]}}],"usageMetadata":{"promptTokenCount":15,"candidatesTokenCount":4,"totalTokenCount":19}}\r\n\r\n'
  );

  const result = acc.finish();

  assert.deepEqual(emitted, ['Salam ', '9Router']);
  assert.equal(result.text, 'Salam 9Router');
  assert.equal(result.emittedAnyToken, true);
  assert.deepEqual(result.usage, {
    promptTokens: 15,
    completionTokens: 4,
    totalTokens: 19,
  });
});
