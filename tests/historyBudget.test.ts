import test from 'node:test';
import assert from 'node:assert/strict';
import { applyHistoryTokenBudget } from '../src/lib/historyBudget';
import type { IncomingMessage } from '../src/lib/routerEngine';

test('historyBudget: under-budget history is returned whole without trimming', () => {
  const history: IncomingMessage[] = [
    { role: 'user', content: 'Hi' },
    { role: 'assistant', content: 'Hello! How can I help?' },
    { role: 'user', content: 'Explain SSE streaming.' },
    { role: 'assistant', content: 'SSE sends incremental data: events over HTTP.' },
    { role: 'user', content: 'Thanks!' },
  ];

  const res = applyHistoryTokenBudget(history, 'You are 9Router.', {
    maxTokens: 24_000,
    minRecentMessages: 4,
  });

  assert.equal(res.trimmedCount, 0);
  assert.deepEqual(res.messages, history);
  assert.ok(res.estimatedTokens > 0 && res.estimatedTokens < 24_000);
});

test('historyBudget: over-budget history trims oldest messages first', () => {
  // Each message is ~400 chars => ~104 estimated tokens
  const makeMsg = (idx: number): IncomingMessage => ({
    role: idx % 2 === 0 ? 'user' : 'assistant',
    content: `msg-${idx}: ${'x'.repeat(390)}`,
  });
  const history = Array.from({ length: 10 }, (_, i) => makeMsg(i));

  // Budget allows system + ~5 messages (~550 tokens)
  const res = applyHistoryTokenBudget(history, 'sys', {
    maxTokens: 550,
    minRecentMessages: 4,
  });

  assert.equal(res.messages.length, 5);
  assert.equal(res.trimmedCount, 5);
  assert.deepEqual(
    res.messages.map((m) => m.content.slice(0, 5)),
    ['msg-5', 'msg-6', 'msg-7', 'msg-8', 'msg-9']
  );
});

test('historyBudget: never splits an assistant tool-call / tool-result pair', () => {
  // Construct history where budget cutoff lands right between an assistant toolCall and its tool result
  const history: IncomingMessage[] = [
    { role: 'user', content: 'Oldest question ' + 'a'.repeat(400) },
    {
      role: 'assistant',
      content: 'Let me read the file.',
      toolCalls: [{ id: 'tc_1', name: 'read_file', args: { path: '/README.md' } }],
    },
    {
      role: 'tool',
      toolCallId: 'tc_1',
      toolName: 'read_file',
      content: 'File content ' + 'b'.repeat(600),
    },
    { role: 'assistant', content: 'Summary of README ' + 'c'.repeat(200) },
    { role: 'user', content: 'Follow-up 1' },
    { role: 'assistant', content: 'Answer 1' },
    { role: 'user', content: 'Follow-up 2' },
    { role: 'assistant', content: 'Answer 2' },
  ];

  // Tight budget that fits the last 5 messages (Summary + 4 follow-ups ~ 100 tokens)
  // but NOT the ~180-token tool-call+tool-result pair together (even though tool-call alone would fit)
  const res = applyHistoryTokenBudget(history, 'system', {
    maxTokens: 150,
    minRecentMessages: 4,
  });

  // Neither side of tc_1 should be orphaned
  const hasAssistantCall = res.messages.some(
    (m) => m.role === 'assistant' && m.toolCalls?.some((tc) => tc.id === 'tc_1')
  );
  const hasToolResult = res.messages.some(
    (m) => m.role === 'tool' && m.toolCallId === 'tc_1'
  );
  assert.equal(hasAssistantCall, hasToolResult);
  assert.equal(hasAssistantCall, false);
  assert.equal(res.messages[0].content.startsWith('Summary of README'), true);

  // Now verify when floor forces keeping a recent tool pair, BOTH sides are kept together
  const recentToolHistory: IncomingMessage[] = [
    { role: 'user', content: 'Very old ' + 'z'.repeat(800) },
    {
      role: 'assistant',
      content: 'Reading',
      toolCalls: [{ id: 'tc_recent', name: 'read_file', args: { path: '/a.ts' } }],
    },
    {
      role: 'tool',
      toolCallId: 'tc_recent',
      toolName: 'read_file',
      content: 'Huge output ' + 'y'.repeat(1200),
    },
    { role: 'assistant', content: 'Done ' + 'w'.repeat(400) },
    { role: 'user', content: 'Next step ' + 'v'.repeat(400) },
  ];

  const floorRes = applyHistoryTokenBudget(recentToolHistory, 'system', {
    maxTokens: 50, // way below actual tokens, so last-4 floor applies
    minRecentMessages: 4,
  });

  const keptCall = floorRes.messages.some(
    (m) => m.role === 'assistant' && m.toolCalls?.some((tc) => tc.id === 'tc_recent')
  );
  const keptResult = floorRes.messages.some(
    (m) => m.role === 'tool' && m.toolCallId === 'tc_recent'
  );
  assert.equal(keptCall, true);
  assert.equal(keptResult, true);
  assert.equal(floorRes.messages.length, 4);
});

test('historyBudget: last-4 floor holds even when messages exceed the token budget', () => {
  const hugeMessages: IncomingMessage[] = Array.from({ length: 7 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `huge-${i}: ${'k'.repeat(2000)}`, // ~500 tokens each
  }));

  const res = applyHistoryTokenBudget(hugeMessages, 'system prompt', {
    maxTokens: 100, // far smaller than even a single message
    minRecentMessages: 4,
  });

  assert.equal(res.messages.length, 4);
  assert.equal(res.trimmedCount, 3);
  assert.deepEqual(
    res.messages.map((m) => m.content.slice(0, 6)),
    ['huge-3', 'huge-4', 'huge-5', 'huge-6']
  );
});
