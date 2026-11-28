import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractThinkingAndAnswer,
  groupAttemptsIntoModelSections,
} from '../src/lib/chatMessageFormat';
import type { RouteAttemptSummary } from '../src/types';

test('groupAttemptsIntoModelSections: single successful attempt keeps single-section layout', () => {
  const attempts: RouteAttemptSummary[] = [
    {
      providerId: 'prov-1',
      providerName: 'OpenRouter',
      model: 'deepseek/deepseek-chat',
      status: 'success',
      httpStatus: 200,
      latencyMs: 640,
    },
  ];

  const grouped = groupAttemptsIntoModelSections({
    attempts,
    content: 'Final answer from single model.',
    routingMeta: {
      providerName: 'OpenRouter',
      model: 'deepseek/deepseek-chat',
      latencyMs: 640,
      totalTokens: 120,
    },
  });

  assert.equal(grouped.isMultiAttempt, false);
  assert.equal(grouped.sections.length, 1);
  assert.equal(grouped.sections[0].status, 'answered');
  assert.equal(grouped.sections[0].isPrimary, true);
  assert.equal(grouped.sections[0].providerName, 'OpenRouter');
  assert.equal(grouped.sections[0].model, 'deepseek/deepseek-chat');
  assert.equal(grouped.sections[0].latencyMs, 640);
  assert.equal(grouped.sections[0].content, 'Final answer from single model.');
  assert.equal(grouped.sections[0].tokens, 120);
});

test('groupAttemptsIntoModelSections: fallback success produces one section per attempt with primary winner', () => {
  const attempts: RouteAttemptSummary[] = [
    {
      providerId: 'prov-1',
      providerName: 'Groq',
      model: 'llama-3.3-70b-versatile',
      status: 'rate_limited',
      httpStatus: 429,
      latencyMs: 210,
      error: 'Rate limit exceeded',
    },
    {
      providerId: 'prov-2',
      providerName: 'DeepSeek',
      model: 'deepseek-reasoner',
      status: 'success',
      httpStatus: 200,
      latencyMs: 1450,
    },
  ];

  const grouped = groupAttemptsIntoModelSections({
    attempts,
    content: '<think>Check edge cases first.</think>\nHere is the fallback answer.',
    routingMeta: {
      providerName: 'DeepSeek',
      model: 'deepseek-reasoner',
      latencyMs: 1450,
      totalTokens: 310,
    },
  });

  assert.equal(grouped.isMultiAttempt, true);
  assert.equal(grouped.sections.length, 2);

  const [first, second] = grouped.sections;
  assert.equal(first.status, 'failed');
  assert.equal(first.isPrimary, false);
  assert.match(first.error ?? '', /429/);
  assert.equal(first.content, '');

  assert.equal(second.status, 'answered');
  assert.equal(second.isPrimary, true);
  assert.equal(second.providerName, 'DeepSeek');
  assert.equal(second.model, 'deepseek-reasoner');
  assert.equal(second.thinking, 'Check edge cases first.');
  assert.equal(second.content, 'Here is the fallback answer.');
});

test('groupAttemptsIntoModelSections: all-failed attempts render compact error section per attempt with no primary winner', () => {
  const attempts: RouteAttemptSummary[] = [
    {
      providerId: 'prov-1',
      providerName: 'Provider A',
      model: 'model-a',
      status: 'failed',
      httpStatus: 503,
      latencyMs: 400,
      error: 'Service unavailable',
    },
    {
      providerId: 'prov-2',
      providerName: 'Provider B',
      model: 'model-b',
      status: 'failed',
      httpStatus: 401,
      latencyMs: 120,
      error: 'Invalid API key',
    },
  ];

  const grouped = groupAttemptsIntoModelSections({
    attempts,
    content: '',
    error: 'Invalid API key',
  });

  assert.equal(grouped.isMultiAttempt, true);
  assert.equal(grouped.sections.length, 2);
  assert.equal(grouped.sections.every((s) => s.status === 'failed'), true);
  assert.equal(grouped.sections.every((s) => s.isPrimary === false), true);
  assert.match(grouped.sections[0].error ?? '', /503/);
  assert.match(grouped.sections[1].error ?? '', /401/);
});

test('extractThinkingAndAnswer: separates Gemini rawModelParts thought entries and OpenAI-compatible <think> blocks cleanly', () => {
  const geminiRes = extractThinkingAndAnswer('Internal thoughtFinal Gemini answer', {
    rawModelParts: [
      { thought: true, text: 'Internal thought' },
      { text: 'Final Gemini answer' },
    ],
  });
  assert.equal(geminiRes.thinking, 'Internal thought');
  assert.equal(geminiRes.answer, 'Final Gemini answer');
  assert.equal(geminiRes.isThinkingStreaming, false);

  const streamingOpenAI = extractThinkingAndAnswer('<think>Step 1: analyze input...');
  assert.equal(streamingOpenAI.thinking, 'Step 1: analyze input...');
  assert.equal(streamingOpenAI.answer, '');
  assert.equal(streamingOpenAI.isThinkingStreaming, true);
});
