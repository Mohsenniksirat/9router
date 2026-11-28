import test from 'node:test';
import assert from 'node:assert/strict';
import { decideChangeApproval } from '../src/lib/changeApproval';
import { getDefaultSettings } from '../src/lib/storage';

test('getDefaultSettings: defaults changeApprovalMode to ask', () => {
  const defaults = getDefaultSettings();
  assert.equal(defaults.changeApprovalMode, 'ask');
});

test('decideChangeApproval: ask mode asks for every mutation in Build mode', () => {
  for (const kind of ['write_file', 'patch_file', 'delete_file', 'create_folder'] as const) {
    assert.equal(
      decideChangeApproval({
        agentMode: 'build',
        approvalMode: 'ask',
        mutationKind: kind,
      }),
      'ask'
    );
  }
});

test('decideChangeApproval: accept-all applies mutations immediately in Build mode', () => {
  for (const kind of ['write_file', 'patch_file', 'delete_file', 'create_folder'] as const) {
    assert.equal(
      decideChangeApproval({
        agentMode: 'build',
        approvalMode: 'accept-all',
        mutationKind: kind,
      }),
      'apply'
    );
  }
});

test('decideChangeApproval: Plan mode never applies in either ask or accept-all mode', () => {
  for (const approvalMode of ['ask', 'accept-all'] as const) {
    for (const kind of ['write_file', 'patch_file', 'delete_file', 'create_folder'] as const) {
      assert.equal(
        decideChangeApproval({
          agentMode: 'plan',
          approvalMode,
          mutationKind: kind,
        }),
        'deny'
      );
    }
  }
});

test('decideChangeApproval: plain chat mode (off) never applies mutations', () => {
  assert.equal(
    decideChangeApproval({
      agentMode: 'off',
      approvalMode: 'accept-all',
      mutationKind: 'write_file',
    }),
    'deny'
  );
  assert.equal(
    decideChangeApproval({
      agentMode: 'off',
      approvalMode: 'ask',
      mutationKind: 'patch_file',
    }),
    'deny'
  );
});
