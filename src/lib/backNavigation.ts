import { useEffect, useId, useRef } from 'react';
import type { AppTab } from '../types';

export interface OverlayEntry {
  id: string;
  close: () => void;
}

const overlayStack: OverlayEntry[] = [];
let filesStepUpHandler: (() => boolean) | null = null;

/**
 * Push or update an overlay on top of the global LIFO back-button stack.
 */
export function registerOverlay(id: string, close: () => void): void {
  const existingIdx = overlayStack.findIndex((entry) => entry.id === id);
  if (existingIdx !== -1) {
    overlayStack.splice(existingIdx, 1);
  }
  overlayStack.push({ id, close });
}

/**
 * Update only the close callback for an already-registered overlay without changing its z-order.
 */
export function updateOverlayCloser(id: string, close: () => void): void {
  const entry = overlayStack.find((e) => e.id === id);
  if (entry) {
    entry.close = close;
  }
}

/**
 * Remove an overlay from the stack when closed or unmounted.
 */
export function unregisterOverlay(id: string): void {
  const idx = overlayStack.findIndex((entry) => entry.id === id);
  if (idx !== -1) {
    overlayStack.splice(idx, 1);
  }
}

/**
 * Close the most recently opened overlay on the stack.
 * Returns true if an overlay was closed, false if no overlays are open.
 */
export function closeTopmostOverlay(): boolean {
  const top = overlayStack[overlayStack.length - 1];
  if (!top) return false;
  top.close();
  return true;
}

export function getOpenOverlayCount(): number {
  return overlayStack.length;
}

/**
 * React hook for any modal, bottom sheet, preview, console, properties sheet, or picker.
 * While `isOpen` is true, the overlay sits on the global LIFO stack so Android Back closes
 * the topmost open overlay first.
 */
export function useBackOverlay(
  isOpen: boolean,
  onClose: () => void,
  idPrefix = 'overlay'
): void {
  const reactId = useId();
  const overlayId = `${idPrefix}:${reactId}`;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!isOpen) {
      unregisterOverlay(overlayId);
      return;
    }
    registerOverlay(overlayId, () => closeRef.current());
    return () => {
      unregisterOverlay(overlayId);
    };
  }, [isOpen, overlayId]);
}

/**
 * Register the FilesView directory step-up handler.
 * Handler should return true if it navigated up one folder, false if already at root "/".
 */
export function registerFilesStepUpHandler(handler: () => boolean): () => void {
  filesStepUpHandler = handler;
  return () => {
    if (filesStepUpHandler === handler) {
      filesStepUpHandler = null;
    }
  };
}

export function stepUpFilesDirectory(): boolean {
  if (!filesStepUpHandler) return false;
  return filesStepUpHandler();
}

export type BackNavigationDecision =
  | 'closed_overlay'
  | 'files_up'
  | 'switch_to_agent'
  | 'blocked_running'
  | 'prompt_exit'
  | 'exit_app';

export interface BackActionContext {
  hasOpenOverlay: boolean;
  activeTab: AppTab;
  canFilesGoUp: boolean;
  agentRunning: boolean;
  now: number;
  lastBackPressAt: number;
  exitWindowMs?: number;
}

/**
 * Pure priority resolver for Android hardware/gesture Back navigation:
 * 1. Close topmost open overlay
 * 2. Step up one directory in Files browser (when on Files tab and deep in a folder)
 * 3. Switch to Agent tab (when not already on Agent tab)
 * 4. At Agent root: never exit while an agent/stream run is active; otherwise double-press-to-exit within ~2s
 */
export function resolveBackAction(ctx: BackActionContext): BackNavigationDecision {
  const exitWindowMs = ctx.exitWindowMs ?? 2000;
  if (ctx.hasOpenOverlay) return 'closed_overlay';
  if (ctx.activeTab === 'files' && ctx.canFilesGoUp) return 'files_up';
  if (ctx.activeTab !== 'agent') return 'switch_to_agent';
  if (ctx.agentRunning) return 'blocked_running';
  if (ctx.lastBackPressAt > 0 && ctx.now - ctx.lastBackPressAt <= exitWindowMs) {
    return 'exit_app';
  }
  return 'prompt_exit';
}
