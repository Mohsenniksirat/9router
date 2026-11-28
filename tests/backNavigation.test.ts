import test from 'node:test';
import assert from 'node:assert/strict';
import {
  closeTopmostOverlay,
  getOpenOverlayCount,
  registerOverlay,
  resolveBackAction,
  unregisterOverlay,
} from '../src/lib/backNavigation';

test('resolveBackAction: follows exact 4-tier priority and never exits while agent is running', () => {
  // 1. Overlay open wins over everything
  assert.equal(
    resolveBackAction({
      hasOpenOverlay: true,
      activeTab: 'files',
      canFilesGoUp: true,
      agentRunning: false,
      now: 5000,
      lastBackPressAt: 4500,
    }),
    'closed_overlay'
  );

  // 2. Files deep path goes up one level
  assert.equal(
    resolveBackAction({
      hasOpenOverlay: false,
      activeTab: 'files',
      canFilesGoUp: true,
      agentRunning: false,
      now: 5000,
      lastBackPressAt: 0,
    }),
    'files_up'
  );

  // 3. Non-agent tab switches to agent
  assert.equal(
    resolveBackAction({
      hasOpenOverlay: false,
      activeTab: 'router',
      canFilesGoUp: false,
      agentRunning: true,
      now: 5000,
      lastBackPressAt: 0,
    }),
    'switch_to_agent'
  );

  // 4a. At agent root while running -> never exits
  assert.equal(
    resolveBackAction({
      hasOpenOverlay: false,
      activeTab: 'agent',
      canFilesGoUp: false,
      agentRunning: true,
      now: 5000,
      lastBackPressAt: 4500,
    }),
    'blocked_running'
  );

  // 4b. At agent root idle -> first press prompts, second press within 2s exits
  assert.equal(
    resolveBackAction({
      hasOpenOverlay: false,
      activeTab: 'agent',
      canFilesGoUp: false,
      agentRunning: false,
      now: 5000,
      lastBackPressAt: 0,
    }),
    'prompt_exit'
  );

  assert.equal(
    resolveBackAction({
      hasOpenOverlay: false,
      activeTab: 'agent',
      canFilesGoUp: false,
      agentRunning: false,
      now: 6500,
      lastBackPressAt: 5000,
    }),
    'exit_app'
  );
});

test('overlay LIFO stack closes most recently opened overlay first', () => {
  const closed: string[] = [];
  registerOverlay('modal-a', () => {
    closed.push('modal-a');
    unregisterOverlay('modal-a');
  });
  registerOverlay('picker-b', () => {
    closed.push('picker-b');
    unregisterOverlay('picker-b');
  });

  assert.equal(getOpenOverlayCount(), 2);
  assert.equal(closeTopmostOverlay(), true);
  assert.deepEqual(closed, ['picker-b']);
  assert.equal(closeTopmostOverlay(), true);
  assert.deepEqual(closed, ['picker-b', 'modal-a']);
  assert.equal(closeTopmostOverlay(), false);
});
