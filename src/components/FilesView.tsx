import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  Download,
  Eye,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSync,
  History,
  Pencil,
  RotateCcw,
  Search,
  Send,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { getCopy } from '../i18n';
import {
  connectLocalDirectory,
  deleteWorkspaceNode,
  exportWorkspaceAsZip,
  getConnectedDirectoryName,
  importBrowserFiles,
  importNativePickedFiles,
  inferMimeType,
  isDirectoryPickerSupported,
  isNativeWorkspace,
  mirrorWriteToConnectedDirectory,
  normalizeWorkspacePath,
  putWorkspaceNode,
  restoreCheckpoint,
  type NativeMigrationStatus,
} from '../lib/workspaceDb';
import { shareWorkspaceFile } from '../lib/nativeShare';
import type { AppLanguage, FileCheckpoint, WorkspaceNode } from '../types';
import { CodeSyntaxHighlighter, detectCodeLanguage } from './CodeSyntaxHighlighter';
import { MarkdownRenderer } from './MarkdownRenderer';

interface FilesViewProps {
  language: AppLanguage;
  nodes: WorkspaceNode[];
  checkpoints: FileCheckpoint[];
  onRefreshWorkspace: () => Promise<void>;
  onSendFileToAgent: (path: string) => void;
  pendingMigration?: NativeMigrationStatus | null;
  migratingWorkspace?: boolean;
  onRunMigration?: () => Promise<void>;
  onDismissMigration?: () => void;
}

type FileTypeFilter = 'all' | 'markdown' | 'code' | 'json' | 'text' | 'folders';

const CODE_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'html',
  'css',
  'scss',
  'sh',
  'bash',
  'kt',
  'java',
  'go',
  'rs',
  'yaml',
  'yml',
  'xml',
  'sql',
  'toml',
]);

function getFileExtension(path: string): string {
  const name = path.split('/').pop() || '';
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(idx + 1).toLowerCase() : '';
}

function matchesFileType(node: WorkspaceNode, filter: FileTypeFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'folders') return node.kind === 'folder';
  if (node.kind !== 'file') return false;

  const ext = getFileExtension(node.path);
  const mime = (node.mimeType || '').toLowerCase();

  if (filter === 'markdown') {
    return ext === 'md' || ext === 'mdx' || mime.includes('markdown');
  }
  if (filter === 'json') {
    return ext === 'json' || mime.includes('json');
  }
  if (filter === 'code') {
    return (
      CODE_EXTENSIONS.has(ext) ||
      mime.includes('javascript') ||
      mime.includes('typescript') ||
      mime.includes('python') ||
      mime.includes('html') ||
      mime.includes('css')
    );
  }
  if (filter === 'text') {
    return (
      ext === 'txt' ||
      ext === 'log' ||
      ext === 'csv' ||
      (mime === 'text/plain' && !CODE_EXTENSIONS.has(ext) && ext !== 'md' && ext !== 'json')
    );
  }
  return true;
}

export const FilesView: React.FC<FilesViewProps> = ({
  language,
  nodes,
  checkpoints,
  onRefreshWorkspace,
  onSendFileToAgent,
  pendingMigration,
  migratingWorkspace = false,
  onRunMigration,
  onDismissMigration,
}) => {
  const t = getCopy(language);
  const nativeMode = isNativeWorkspace();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<FileTypeFilter>('all');
  const [selectedPath, setSelectedPath] = useState<string | null>(
    nodes.find((n) => n.kind === 'file')?.path ?? null
  );
  const [editorText, setEditorText] = useState<string>(() => {
    const first = nodes.find((n) => n.kind === 'file');
    return first?.content ?? '';
  });
  const [isDirty, setIsDirty] = useState(false);
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [connectedDir, setConnectedDir] = useState<string | null>(() =>
    nativeMode ? null : getConnectedDirectoryName()
  );
  const [createDialog, setCreateDialog] = useState<'file' | 'folder' | null>(null);
  const [createPathInput, setCreatePathInput] = useState('');
  const [showCheckpoints, setShowCheckpoints] = useState(false);
  const [mobileEditorOpen, setMobileEditorOpen] = useState(false);
  const [previewModalNode, setPreviewModalNode] = useState<WorkspaceNode | null>(null);
  const [previewModalMode, setPreviewModalMode] = useState<'source' | 'rendered'>('source');
  const [isSharing, setIsSharing] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const flashStatus = (msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => setStatusMessage(null), 3200);
  };

  const selectedNode = useMemo(
    () => nodes.find((n) => n.path === selectedPath && n.kind === 'file') ?? null,
    [nodes, selectedPath]
  );

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return nodes.filter((n) => {
      if (!matchesFileType(n, typeFilter)) return false;
      if (!q) return true;
      const ext = getFileExtension(n.path);
      return (
        n.name.toLowerCase().includes(q) ||
        n.path.toLowerCase().includes(q) ||
        (n.mimeType || '').toLowerCase().includes(q) ||
        ext.includes(q) ||
        n.kind.toLowerCase().includes(q) ||
        (n.kind === 'file' && n.content.toLowerCase().includes(q))
      );
    });
  }, [nodes, search, typeFilter]);

  const filterTabs: Array<{ id: FileTypeFilter; label: string }> = [
    { id: 'all', label: t.files.typeAll },
    { id: 'markdown', label: t.files.typeMarkdown },
    { id: 'code', label: t.files.typeCode },
    { id: 'json', label: t.files.typeJson },
    { id: 'text', label: t.files.typeText },
    { id: 'folders', label: t.files.typeFolders },
  ];

  const openFileInEditor = (node: WorkspaceNode, mode: 'edit' | 'preview' = 'edit') => {
    if (node.kind !== 'file') return;
    setPreviewModalNode(null);
    setSelectedPath(node.path);
    setEditorText(node.content);
    setIsDirty(false);
    setViewMode(mode);
    setMobileEditorOpen(true);
  };

  const openFilePreviewModal = (node: WorkspaceNode) => {
    if (node.kind !== 'file') return;
    setPreviewModalNode(node);
    setPreviewModalMode('source');
  };

  const handleSave = async () => {
    if (!selectedNode) return;
    await putWorkspaceNode({
      ...selectedNode,
      content: editorText,
      modifiedByAgent: false,
    });
    if (!nativeMode) {
      await mirrorWriteToConnectedDirectory(selectedNode.path, editorText);
    }
    setIsDirty(false);
    await onRefreshWorkspace();
    flashStatus(t.files.saved);
  };

  const handleDelete = async (path: string) => {
    await deleteWorkspaceNode(path);
    if (selectedPath === path) {
      setSelectedPath(null);
      setEditorText('');
      setMobileEditorOpen(false);
    }
    await onRefreshWorkspace();
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createDialog || !createPathInput.trim()) return;
    let normalized: string;
    try {
      normalized = normalizeWorkspacePath(createPathInput);
    } catch (err) {
      flashStatus(err instanceof Error ? err.message : 'Invalid path');
      return;
    }
    if (normalized === '/') return;
    await putWorkspaceNode({
      path: normalized,
      name: normalized.split('/').pop() || normalized,
      kind: createDialog,
      content: '',
      mimeType: createDialog === 'folder' ? 'inode/directory' : inferMimeType(normalized),
      size: 0,
      updatedAt: Date.now(),
    });
    await onRefreshWorkspace();
    if (createDialog === 'file') {
      setSelectedPath(normalized);
      setEditorText('');
      setIsDirty(false);
      setViewMode('edit');
      setMobileEditorOpen(true);
    }
    setCreateDialog(null);
    setCreatePathInput('');
  };

  const handleImportClick = async () => {
    if (nativeMode) {
      try {
        const { imported } = await importNativePickedFiles();
        if (imported > 0) {
          await onRefreshWorkspace();
          flashStatus(
            language === 'fa'
              ? `${imported} فایل به Documents/9Router وارد شد`
              : `Imported ${imported} file(s) into Documents/9Router`
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.toLowerCase().includes('cancel')) {
          flashStatus(msg);
        }
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handleImportChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const count = await importBrowserFiles(e.target.files);
    await onRefreshWorkspace();
    flashStatus(
      language === 'fa'
        ? `${count} فایل با موفقیت وارد شد`
        : `Imported ${count} file(s)`
    );
    e.target.value = '';
  };

  const handleConnectFolder = async () => {
    if (nativeMode || !isDirectoryPickerSupported()) {
      flashStatus(t.files.syncUnsupported);
      return;
    }
    try {
      const res = await connectLocalDirectory();
      setConnectedDir(res.name);
      await onRefreshWorkspace();
      flashStatus(`${t.files.syncSuccess}: ${res.name} (${res.count})`);
    } catch (err) {
      if (err instanceof Error && err.name !== 'AbortError') {
        flashStatus(err.message);
      }
    }
  };

  const handleExportZip = async () => {
    const blob = await exportWorkspaceAsZip();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `9router-workspace-${new Date().toISOString().slice(0, 10)}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadSingle = () => {
    if (!selectedNode) return;
    const blob = new Blob([editorText], { type: selectedNode.mimeType || 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = selectedNode.name;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleShareFile = async (target: { name: string; content: string; mimeType?: string }) => {
    if (isSharing) return;
    setIsSharing(true);
    try {
      const outcome = await shareWorkspaceFile({
        name: target.name,
        content: target.content,
        mimeType: target.mimeType,
        dialogTitle: `${t.files.share}: ${target.name}`,
      });
      if (outcome !== 'cancelled') {
        flashStatus(t.files.shareSuccess);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : t.files.shareFailed;
      flashStatus(msg);
    } finally {
      setIsSharing(false);
    }
  };

  const handleShareSingle = async () => {
    if (!selectedNode) return;
    await handleShareFile({
      name: selectedNode.name,
      content: editorText,
      mimeType: selectedNode.mimeType,
    });
  };

  const handleRestoreCheckpoint = async (cp: FileCheckpoint) => {
    await restoreCheckpoint(cp);
    await onRefreshWorkspace();
    if (selectedPath === cp.path) {
      setEditorText(cp.previousContent ?? '');
      setIsDirty(false);
    }
    flashStatus(t.agent.restoredToast);
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Hidden browser inputs (web fallback only; native uses Capacitor FilePicker) */}
      {!nativeMode && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            onChange={handleImportChange}
            className="hidden"
          />
          <input
            ref={folderInputRef}
            type="file"
            multiple
            webkitdirectory="true"
            onChange={handleImportChange}
            className="hidden"
          />
        </>
      )}

      {/* Top Action Bar */}
      <div className="px-4 py-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="text-base font-semibold text-[var(--text-primary)] truncate">
            {t.files.title}
          </h2>
          {nativeMode ? (
            <span className="text-xs font-mono text-[var(--accent)] truncate" dir="ltr">
              · {t.files.nativeRootBadge}
            </span>
          ) : (
            connectedDir && (
              <span className="text-xs text-[var(--accent)] truncate">
                · {t.files.folderConnected}: {connectedDir}
              </span>
            )
          )}
        </div>

        <div className="flex items-center gap-2 overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={handleImportClick}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] text-xs font-medium whitespace-nowrap shrink-0 hover:opacity-90 transition-opacity"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{t.files.importFiles}</span>
          </button>

          {!nativeMode && (
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl bg-[var(--bg-surface-tonal)] text-[var(--text-primary)] text-xs font-medium whitespace-nowrap shrink-0 hover:bg-[var(--bg-surface-elevated)] transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>{t.files.importFolder}</span>
            </button>
          )}

          {!nativeMode && isDirectoryPickerSupported() && (
            <button
              type="button"
              onClick={handleConnectFolder}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl bg-[var(--bg-surface-tonal)] text-[var(--text-primary)] text-xs font-medium whitespace-nowrap shrink-0 hover:bg-[var(--bg-surface-elevated)] transition-colors"
            >
              <FolderSync className="w-3.5 h-3.5" />
              <span>{t.files.connectFolder}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportZip}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs font-medium whitespace-nowrap shrink-0 hover:bg-[var(--bg-surface-tonal)] transition-colors"
          >
            <Archive className="w-3.5 h-3.5" />
            <span>{t.files.exportZip}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowCheckpoints((v) => !v)}
            className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              showCheckpoints
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-tonal)]'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span className="tabular-nums">{checkpoints.length}</span>
          </button>
        </div>
      </div>

      {/* One-time non-destructive IndexedDB -> Documents/9Router migration prompt */}
      {nativeMode && pendingMigration?.pending && onRunMigration && onDismissMigration && (
        <div className="px-4 py-3 bg-[var(--accent-soft)] border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0 flex-1">
            <div className="text-xs font-semibold text-[var(--text-primary)]">
              {t.files.migrationTitle} ({pendingMigration.fileCount})
            </div>
            <p className="text-xs text-[var(--text-secondary)]">{t.files.migrationDesc}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={migratingWorkspace}
              onClick={onRunMigration}
              className="min-h-[38px] px-3.5 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] text-xs font-medium disabled:opacity-60"
            >
              {migratingWorkspace ? t.files.migrating : t.files.migrateNow}
            </button>
            <button
              type="button"
              disabled={migratingWorkspace}
              onClick={onDismissMigration}
              className="min-h-[38px] px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-secondary)]"
            >
              {t.files.migrateLater}
            </button>
          </div>
        </div>
      )}

      {statusMessage && (
        <div className="px-4 py-2 bg-[var(--accent-soft)] text-[var(--accent)] text-xs font-medium border-b border-[var(--border-hairline)]">
          {statusMessage}
        </div>
      )}

      {/* Split Workspace: File List + Editor/Preview */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12">
        {/* Left Pane: Search + File Tree */}
        <div
          className={`lg:col-span-4 xl:col-span-3 border-e border-[var(--border-hairline)] bg-[var(--bg-canvas)] flex flex-col min-h-0 ${
            mobileEditorOpen ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="p-3 space-y-2.5 border-b border-[var(--border-hairline)]">
            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t.files.searchPlaceholder}
                aria-label={t.files.searchPlaceholder}
                className="w-full min-h-[42px] ps-9 pe-9 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label={t.common.close}
                  className="absolute top-1/2 -translate-y-1/2 end-1.5 min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-tonal)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Content-Type Filter Bar */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {filterTabs.map((tab) => {
                const active = typeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTypeFilter(tab.id)}
                    className={`min-h-[34px] px-2.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                        : 'bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-tonal)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {(search.trim() !== '' || typeFilter !== 'all') && (
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] tabular-nums px-0.5">
                <span>
                  {filteredNodes.length} / {nodes.length}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setTypeFilter('all');
                  }}
                  className="text-[var(--accent)] hover:underline font-medium"
                >
                  {t.files.typeAll}
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setCreateDialog('file');
                  setCreatePathInput('/notes/untitled.md');
                }}
                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-tonal)] transition-colors"
              >
                <FilePlus2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>{t.files.newFile}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreateDialog('folder');
                  setCreatePathInput('/src');
                }}
                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-tonal)] transition-colors"
              >
                <FolderPlus className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>{t.files.newFolder}</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
            {filteredNodes.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <p className="text-sm text-[var(--text-muted)]">
                  {search.trim() !== '' || typeFilter !== 'all'
                    ? language === 'fa'
                      ? 'فایلی مطابق فیلتر یا جستجوی شما یافت نشد.'
                      : 'No files match your search or content-type filter.'
                    : t.files.emptyWorkspace}
                </p>
                {(search.trim() !== '' || typeFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setTypeFilter('all');
                    }}
                    className="min-h-[38px] px-3.5 rounded-xl bg-[var(--bg-surface-tonal)] text-xs font-medium text-[var(--text-primary)]"
                  >
                    {t.files.typeAll}
                  </button>
                )}
              </div>
            ) : (
              filteredNodes.map((node) => {
                const isSelected = node.path === selectedPath;
                const depth = Math.max(0, node.path.split('/').filter(Boolean).length - 1);
                return (
                  <div
                    key={node.path}
                    onClick={() => openFilePreviewModal(node)}
                    style={{ paddingInlineStart: `${14 + depth * 14}px` }}
                    className={`flex items-center justify-between gap-2 pe-2 min-h-[54px] cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                        : 'hover:bg-[var(--bg-surface-tonal)] text-[var(--text-primary)]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 py-2">
                      {node.kind === 'folder' ? (
                        <Folder className="w-4 h-4 text-[var(--accent)] shrink-0" />
                      ) : (
                        <FileCode2 className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-sm font-medium truncate" dir="ltr">
                          {node.name}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate tabular-nums">
                          <span dir="ltr">{node.path}</span>
                          {node.kind === 'file' && (
                            <>
                              {' · '}
                              {node.size < 1024
                                ? `${node.size} B`
                                : `${(node.size / 1024).toFixed(1)} KB`}
                              {node.mimeType && (
                                <>
                                  {' · '}
                                  <span dir="ltr">{node.mimeType.split('/')[1] || node.mimeType}</span>
                                </>
                              )}
                            </>
                          )}
                          {node.modifiedByAgent && ` · ${t.files.agentEdited}`}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      {node.kind === 'file' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleShareFile({
                              name: node.name,
                              content: node.content,
                              mimeType: node.mimeType,
                            });
                          }}
                          aria-label={t.files.share}
                          title={t.files.share}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-surface)]"
                        >
                          <Share2 className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDelete(node.path);
                        }}
                        aria-label={t.files.delete}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-red-500 hover:bg-[var(--bg-surface)]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Pane: Editor / Preview / Checkpoints */}
        <div
          className={`lg:col-span-8 xl:col-span-9 flex flex-col min-h-0 bg-[var(--bg-surface)] ${
            mobileEditorOpen ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {showCheckpoints ? (
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-[var(--text-primary)]">
                  {t.files.checkpointsTitle}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowCheckpoints(false)}
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-[var(--bg-surface-tonal)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {checkpoints.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)]">{t.agent.noCheckpoints}</p>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-2xl overflow-hidden">
                  {checkpoints.map((cp) => (
                    <div
                      key={cp.id}
                      className="p-4 bg-[var(--bg-canvas)] flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-mono font-medium text-[var(--text-primary)] truncate" dir="ltr">
                          {cp.path}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] mt-0.5">
                          {cp.summary} · {new Date(cp.createdAt).toLocaleTimeString()}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRestoreCheckpoint(cp)}
                        className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl bg-[var(--bg-surface-tonal)] text-[var(--text-primary)] text-xs font-medium hover:bg-[var(--accent)] hover:text-[var(--accent-on)] transition-colors whitespace-nowrap shrink-0"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{t.files.restore}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : selectedNode ? (
            <>
              <div className="px-4 py-2.5 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-surface-elevated)]">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobileEditorOpen(false)}
                    className="lg:hidden min-h-[40px] px-2.5 rounded-xl bg-[var(--bg-surface-tonal)] text-xs font-medium text-[var(--text-primary)]"
                  >
                    {t.common.close}
                  </button>
                  <span className="font-mono text-xs sm:text-sm font-medium text-[var(--text-primary)] truncate" dir="ltr">
                    {selectedNode.path}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto">
                  <div className="flex items-center p-0.5 rounded-xl bg-[var(--bg-surface-tonal)]">
                    <button
                      type="button"
                      onClick={() => setViewMode('edit')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        viewMode === 'edit'
                          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>{t.files.edit}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('preview')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        viewMode === 'preview'
                          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{t.files.preview}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onSendFileToAgent(selectedNode.path)}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] text-xs font-medium whitespace-nowrap shrink-0 hover:opacity-85"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{t.files.askAgent}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadSingle}
                    aria-label={t.files.download}
                    className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-surface-tonal)]"
                  >
                    <Download className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={handleShareSingle}
                    aria-label={t.files.share}
                    className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-surface-tonal)]"
                  >
                    <Share2 className="w-4 h-4" />
                  </button>

                  {isDirty && (
                    <button
                      type="button"
                      onClick={handleSave}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] text-xs font-medium whitespace-nowrap shrink-0"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{t.files.save}</span>
                    </button>
                  )}
                </div>
              </div>

              {viewMode === 'edit' ? (
                <textarea
                  dir="ltr"
                  value={editorText}
                  onChange={(e) => {
                    setEditorText(e.target.value);
                    setIsDirty(true);
                  }}
                  spellCheck={false}
                  className="flex-1 w-full p-4 sm:p-5 bg-[var(--bg-canvas)] text-[var(--text-primary)] font-mono text-[13px] leading-6 resize-none focus:outline-none"
                />
              ) : (
                <div className="flex-1 overflow-y-auto p-4 sm:p-6">
                  {selectedNode.path.endsWith('.md') ? (
                    <div className="max-w-4xl">
                      <MarkdownRenderer content={editorText} />
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] overflow-hidden">
                      <CodeSyntaxHighlighter code={editorText} filename={selectedNode.name} />
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-8 text-sm text-[var(--text-muted)]">
              {t.files.selectFilePrompt}
            </div>
          )}
        </div>
      </div>

      {/* Create File / Folder Sheet */}
      {createDialog && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleCreateSubmit}
            className="w-full max-w-md rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-semibold text-[var(--text-primary)]">
              {createDialog === 'file' ? t.files.newFile : t.files.newFolder}
            </h3>
            <input
              type="text"
              dir="ltr"
              autoFocus
              value={createPathInput}
              onChange={(e) => setCreatePathInput(e.target.value)}
              placeholder={
                createDialog === 'file'
                  ? t.files.fileNamePlaceholder
                  : t.files.folderNamePlaceholder
              }
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateDialog(null)}
                className="min-h-[44px] px-4 rounded-xl text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-tonal)]"
              >
                {t.files.cancel}
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] text-sm font-medium"
              >
                {t.files.create}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Read-Only Syntax-Highlighted Preview Modal */}
      {previewModalNode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={previewModalNode.name}
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewModalNode(null);
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-sm p-2 sm:p-5"
        >
          <div className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-elevated)] flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <FileCode2 className="w-4 h-4 text-[var(--accent)] shrink-0" />
                  <h3 className="text-sm sm:text-base font-semibold text-[var(--text-primary)] truncate" dir="ltr">
                    {previewModalNode.name}
                  </h3>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] font-medium">
                    {detectCodeLanguage(previewModalNode.name).label}
                  </span>
                  <span className="text-[11px] px-2 py-0.5 rounded-lg bg-[var(--bg-surface-tonal)] text-[var(--text-secondary)]">
                    {t.files.readOnlyPreview}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--text-muted)] tabular-nums truncate">
                  <span dir="ltr">{previewModalNode.path}</span>
                  {' · '}
                  {previewModalNode.size < 1024
                    ? `${previewModalNode.size} B`
                    : `${(previewModalNode.size / 1024).toFixed(1)} KB`}
                  {' · '}
                  {previewModalNode.content.split('\n').length.toLocaleString()} {t.files.linesLabel}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {previewModalNode.path.toLowerCase().endsWith('.md') && (
                  <div className="flex items-center p-0.5 rounded-xl bg-[var(--bg-surface-tonal)]">
                    <button
                      type="button"
                      onClick={() => setPreviewModalMode('source')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                        previewModalMode === 'source'
                          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {t.files.sourceView}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewModalMode('rendered')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                        previewModalMode === 'rendered'
                          ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {t.files.renderedView}
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewModalNode(null)}
                  aria-label={t.common.close}
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-tonal)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Modal Read-Only Content Body */}
            <div className="flex-1 min-h-0 overflow-y-auto bg-[var(--bg-canvas)]">
              {previewModalNode.path.toLowerCase().endsWith('.md') &&
              previewModalMode === 'rendered' ? (
                <div className="p-5 sm:p-6">
                  <MarkdownRenderer content={previewModalNode.content} />
                </div>
              ) : (
                <div className="py-2">
                  <CodeSyntaxHighlighter
                    code={previewModalNode.content}
                    filename={previewModalNode.name}
                  />
                </div>
              )}
            </div>

            {/* Modal Footer Actions */}
            <div className="px-4 sm:px-5 py-3 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSharing}
                  onClick={() =>
                    handleShareFile({
                      name: previewModalNode.name,
                      content: previewModalNode.content,
                      mimeType: previewModalNode.mimeType,
                    })
                  }
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl bg-[var(--bg-surface-tonal)] text-[var(--text-primary)] text-xs font-medium hover:bg-[var(--bg-surface-elevated)] disabled:opacity-60"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>{t.files.share}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const path = previewModalNode.path;
                    setPreviewModalNode(null);
                    onSendFileToAgent(path);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] text-xs font-medium hover:opacity-85"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{t.files.askAgent}</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewModalNode(null)}
                  className="min-h-[40px] px-3.5 rounded-xl text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-tonal)]"
                >
                  {t.common.close}
                </button>
                <button
                  type="button"
                  onClick={() => openFileInEditor(previewModalNode, 'edit')}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] text-xs font-semibold hover:opacity-90"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{t.files.openInEditor}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
