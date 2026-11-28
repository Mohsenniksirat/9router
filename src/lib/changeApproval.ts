import type { AgentMode, ChangeApprovalMode } from '../types';

export type MutationKind =
  | 'write_file'
  | 'patch_file'
  | 'delete_file'
  | 'create_folder'
  | 'create'
  | 'update'
  | 'delete'
  | 'folder'
  | (string & {});

export type ApprovalDecision = 'ask' | 'apply' | 'deny';

export interface ChangeApprovalInput {
  agentMode: AgentMode;
  approvalMode: ChangeApprovalMode;
  mutationKind: MutationKind;
}

/**
 * Pure decision helper for file-mutating agent operations.
 *
 * Rules:
 * - Plan mode (and plain chat mode) are strictly read-only: ALWAYS returns 'deny',
 *   even when changeApprovalMode is 'accept-all'.
 * - In Build mode, 'accept-all' returns 'apply' (caller still creates a checkpoint
 *   before committing so Undo remains intact).
 * - In Build mode, 'ask' (the default) returns 'ask'.
 */
export function decideChangeApproval(input: ChangeApprovalInput): ApprovalDecision {
  const { agentMode, approvalMode, mutationKind } = input;
  if (!mutationKind || agentMode !== 'build') {
    return 'deny';
  }
  if (approvalMode === 'accept-all') {
    return 'apply';
  }
  return 'ask';
}
