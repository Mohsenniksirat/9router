import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  Check,
  CheckSquare,
  ChevronRight,
  ClipboardPaste,
  Download,
  Edit3,
  Eye,
  FileCode2,
  FileJson,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderSync,
  Globe,
  History,
  Info,
  MoreVertical,
  Pencil,
  RotateCcw,
  Scissors,
  Search,
  Send,
  Share2,
  Square,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { getCopy } from '../i18n';
import {
  connectLocalDirectory,
  deleteWorkspaceNode,
  exportSelectedNodesAsZip,
  exportWorkspaceAsZip,
  getConnectedDirectoryName,
  importBrowserFiles,
  importNativePickedFiles,
  inferMimeType,
  isDirectoryPickerSupported,
  isNativeWorkspace,
  mirrorWriteToConnectedDirectory,
  moveWorkspaceNode,
  normalizeWorkspacePath,
  putWorkspaceNode,
  restoreCheckpoint,
  type NativeMigrationStatus,
  type WorkspaceRootInfo,
} from '../lib/workspaceDb';
import { shareMultipleWorkspaceFiles, shareWorkspaceFile } from '../lib/nativeShare';
import { registerFilesStepUpHandler, useBackOverlay } from '../lib/backNavigation';
import type { AppLanguage, FileCheckpoint, WorkspaceNode } from '../types';
import {
  CodeSyntaxHighlighter,
  detectCodeLanguage,
  HighlightedCodeEditor,
} from './CodeSyntaxHighlighter';
import { findFolderIndexHtml, isHtmlFilePath } from '../lib/sitePreview';
import { FilesConsoleSheet } from './FilesConsoleSheet';
import { MarkdownRenderer } from './MarkdownRenderer';
import { SitePreviewModal } from './SitePreviewModal';

interface FilesViewProps {
  language: AppLanguage;
  nodes: WorkspaceNode[];
  checkpoints: FileCheckpoint[];
  workspaceRootInfo: WorkspaceRootInfo;
  switchingWorkspaceRoot?: boolean;
  onChooseWorkspaceFolder: () => Promise<void>;
  onResetWorkspaceFolder: () => void;
  onRefreshWorkspace: () => Promise<void>;
  onSendFileToAgent: (path: string) => void;
  pendingMigration?: NativeMigrationStatus | null;
  migratingWorkspace?: boolean;
  onRunMigration?: () => Promise<void>;
  onDismissMigration?: () => void;
}

type FileTypeFilter = 'all' | 'markdown' | 'code' | 'json' | 'text' | 'folders';
type SortField = 'name' | 'date' | 'size';
type SortDirection = 'asc' | 'desc';

interface SortPreference {
  field: SortField;
  direction: SortDirection;
}

const SORT_PREF_KEY = '9router_files_sort_v1';

function loadSortPreference(): SortPreference {
  try {
    const raw = localStorage.getItem(SORT_PREF_KEY);
    if (!raw) return { field: 'name', direction: 'asc' };
    const parsed = JSON.parse(raw) as Partial<SortPreference>;
    const field: SortField =
      parsed.field === 'date' || parsed.field === 'size' || parsed.field === 'name'
        ? parsed.field
        : 'name';
    const direction: SortDirection = parsed.direction === 'desc' ? 'desc' : 'asc';
    return { field, direction };
  } catch {
    return { field: 'name', direction: 'asc' };
  }
}

function saveSortPreference(pref: SortPreference): void {
  try {
    localStorage.setItem(SORT_PREF_KEY, JSON.stringify(pref));
  } catch {
    // Ignore storage quota errors
  }
}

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

function getParentDirectory(path: string): string {
  if (!path || path === '/') return '/';
  const idx = path.lastIndexOf('/');
  if (idx <= 0) return '/';
  return path.slice(0, idx);
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatModifiedDate(timestamp: number, language: AppLanguage): string {
  if (!timestamp) return '—';
  try {
    const date = new Date(timestamp);
    return date.toLocaleDateString(language === 'fa' ? 'fa-IR' : 'en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date(timestamp).toISOString().slice(0, 16).replace('T', ' ');
  }
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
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

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const FilesView: React.FC<FilesViewProps> = ({
  language,
  nodes,
  checkpoints,
  workspaceRootInfo,
  switchingWorkspaceRoot = false,
  onChooseWorkspaceFolder,
  onResetWorkspaceFolder,
  onRefreshWorkspace,
  onSendFileToAgent,
  pendingMigration,
  migratingWorkspace = false,
  onRunMigration,
  onDismissMigration,
}) => {
  const t = getCopy(language);
  const nativeMode = isNativeWorkspace();

  const [currentDir, setCurrentDir] = useState<string>('/');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<FileTypeFilter>('all');
  const [sortPref, setSortPref] = useState<SortPreference>(() => loadSortPreference());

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

  // Dialogs & Sheets
  const [createDialog, setCreateDialog] = useState<'file' | 'folder' | null>(null);
  const [createPathInput, setCreatePathInput] = useState('');
  const [renameNode, setRenameNode] = useState<WorkspaceNode | null>(null);
  const [renameInput, setRenameInput] = useState('');
  const [propertiesNode, setPropertiesNode] = useState<WorkspaceNode | null>(null);
  const [actionSheetNode, setActionSheetNode] = useState<WorkspaceNode | null>(null);
  const [confirmBatchDeleteOpen, setConfirmBatchDeleteOpen] = useState(false);

  const [showCheckpoints, setShowCheckpoints] = useState(false);
  const [mobileEditorOpen, setMobileEditorOpen] = useState(false);
  const [previewModalNode, setPreviewModalNode] = useState<WorkspaceNode | null>(null);
  const [previewModalMode, setPreviewModalMode] = useState<'source' | 'rendered'>('source');
  const [isSharing, setIsSharing] = useState(false);

  // Multi-select + Cut/Move clipboard + CLI Console
  const [selectMode, setSelectMode] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [clipboardMovePath, setClipboardMovePath] = useState<string | null>(null);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [sitePreviewEntryPath, setSitePreviewEntryPath] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const currentDirRef = useRef(currentDir);
  currentDirRef.current = currentDir;

  // Register overlays on global Android Back LIFO stack
  useBackOverlay(mobileEditorOpen, () => setMobileEditorOpen(false), 'files-mobile-editor');
  useBackOverlay(Boolean(previewModalNode), () => setPreviewModalNode(null), 'files-preview');
  useBackOverlay(consoleOpen, () => setConsoleOpen(false), 'files-console');
  useBackOverlay(Boolean(propertiesNode), () => setPropertiesNode(null), 'files-properties');
  useBackOverlay(Boolean(actionSheetNode), () => setActionSheetNode(null), 'files-action-sheet');
  useBackOverlay(Boolean(createDialog), () => setCreateDialog(null), 'files-create-dialog');
  useBackOverlay(Boolean(renameNode), () => setRenameNode(null), 'files-rename-dialog');
  useBackOverlay(showCheckpoints, () => setShowCheckpoints(false), 'files-checkpoints');
  useBackOverlay(
    confirmBatchDeleteOpen,
    () => setConfirmBatchDeleteOpen(false),
    'files-batch-delete'
  );

  // Register folder step-up handler for Android Back priority #2
  useEffect(() => {
    return registerFilesStepUpHandler(() => {
      const dir = currentDirRef.current;
      if (!dir || dir === '/') return false;
      setCurrentDir(getParentDirectory(dir));
      return true;
    });
  }, []);

  const flashStatus = (msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => setStatusMessage(null), 3400);
  };

  // Reset directory & selections when workspace root switches
  useEffect(() => {
    setCurrentDir('/');
    setSelectedPaths(new Set());
    setClipboardMovePath(null);
  }, [workspaceRootInfo.label]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.path === selectedPath && n.kind === 'file') ?? null,
    [nodes, selectedPath]
  );

  const currentDirIndexHtml = useMemo(
    () => findFolderIndexHtml(nodes, currentDir),
    [nodes, currentDir]
  );

  const openSitePreview = (entryPath: string) => {
    setActionSheetNode(null);
    setPreviewModalNode(null);
    setSitePreviewEntryPath(entryPath);
  };

  // Keep editor text synced if CLI console or Agent updates the open file while not dirty
  useEffect(() => {
    if (selectedNode && !isDirty) {
      setEditorText(selectedNode.content);
    }
  }, [selectedNode, isDirty]);

  // Compute direct child counts & total descendant size for every folder path
  const folderStats = useMemo(() => {
    const directChildren = new Map<string, Set<string>>();
    const totalFiles = new Map<string, number>();
    const totalBytes = new Map<string, number>();

    const recordChild = (parent: string, childPath: string) => {
      const set = directChildren.get(parent) ?? new Set<string>();
      set.add(childPath);
      directChildren.set(parent, set);
    };

    for (const node of nodes) {
      const parts = node.path.split('/').filter(Boolean);
      let acc = '';
      for (let i = 0; i < parts.length; i++) {
        const parent = acc === '' ? '/' : acc;
        acc = `${acc}/${parts[i]}`;
        recordChild(parent, acc);
        if (node.kind === 'file' && i < parts.length - 1) {
          totalFiles.set(acc, (totalFiles.get(acc) ?? 0) + 1);
          totalBytes.set(acc, (totalBytes.get(acc) ?? 0) + node.size);
        }
      }
    }

    return {
      directCount: (folderPath: string) => directChildren.get(folderPath)?.size ?? 0,
      totalFileCount: (folderPath: string) => totalFiles.get(folderPath) ?? 0,
      totalSize: (folderPath: string) => totalBytes.get(folderPath) ?? 0,
    };
  }, [nodes]);

  // Breadcrumb segments for currentDir
  const breadcrumbs = useMemo(() => {
    const crumbs: Array<{ label: string; path: string }> = [
      { label: t.files.rootBreadcrumb, path: '/' },
    ];
    if (currentDir !== '/') {
      const parts = currentDir.split('/').filter(Boolean);
      let acc = '';
      for (const part of parts) {
        acc = `${acc}/${part}`;
        crumbs.push({ label: part, path: acc });
      }
    }
    return crumbs;
  }, [currentDir, t.files.rootBreadcrumb]);

  const isGlobalFilterActive = search.trim() !== '' || typeFilter !== 'all';

  // Compute visible items: either direct children of currentDir (with virtual folder synthesis)
  // OR global search/type-filter results across the whole workspace.
  const displayedNodes = useMemo(() => {
    let list: WorkspaceNode[];

    if (isGlobalFilterActive) {
      const q = search.trim().toLowerCase();
      list = nodes.filter((n) => {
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
    } else {
      const byPath = new Map<string, WorkspaceNode>();
      const prefix = currentDir === '/' ? '/' : `${currentDir}/`;

      for (const node of nodes) {
        if (!node.path.startsWith(prefix)) continue;
        const remainder = node.path.slice(prefix.length);
        if (!remainder) continue;
        const slashIdx = remainder.indexOf('/');
        if (slashIdx === -1) {
          byPath.set(node.path, node);
        } else {
          const childDirName = remainder.slice(0, slashIdx);
          const childDirPath =
            currentDir === '/' ? `/${childDirName}` : `${currentDir}/${childDirName}`;
          if (!byPath.has(childDirPath)) {
            byPath.set(childDirPath, {
              path: childDirPath,
              name: childDirName,
              kind: 'folder',
              content: '',
              mimeType: 'inode/directory',
              size: 0,
              updatedAt: node.updatedAt,
            });
          } else {
            const existing = byPath.get(childDirPath)!;
            if (node.updatedAt > existing.updatedAt) {
              byPath.set(childDirPath, { ...existing, updatedAt: node.updatedAt });
            }
          }
        }
      }
      list = Array.from(byPath.values());
    }

    const dirMultiplier = sortPref.direction === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
      // Keep folders grouped ahead of files for clear file manager hierarchy
      if (a.kind !== b.kind) {
        return a.kind === 'folder' ? -1 : 1;
      }
      if (sortPref.field === 'date') {
        const diff = (a.updatedAt || 0) - (b.updatedAt || 0);
        if (diff !== 0) return diff * dirMultiplier;
      } else if (sortPref.field === 'size') {
        const sizeA = a.kind === 'folder' ? folderStats.directCount(a.path) : a.size;
        const sizeB = b.kind === 'folder' ? folderStats.directCount(b.path) : b.size;
        const diff = sizeA - sizeB;
        if (diff !== 0) return diff * dirMultiplier;
      }
      return a.name.localeCompare(b.name) * dirMultiplier;
    });
  }, [nodes, currentDir, isGlobalFilterActive, search, typeFilter, sortPref, folderStats]);

  const filterTabs: Array<{ id: FileTypeFilter; label: string }> = [
    { id: 'all', label: t.files.typeAll },
    { id: 'markdown', label: t.files.typeMarkdown },
    { id: 'code', label: t.files.typeCode },
    { id: 'json', label: t.files.typeJson },
    { id: 'text', label: t.files.typeText },
    { id: 'folders', label: t.files.typeFolders },
  ];

  const handleSortClick = (field: SortField) => {
    setSortPref((prev) => {
      const next: SortPreference =
        prev.field === field
          ? { field, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
          : { field, direction: field === 'name' ? 'asc' : 'desc' };
      saveSortPreference(next);
      return next;
    });
  };

  const renderNodeIcon = (node: WorkspaceNode) => {
    if (node.kind === 'folder') {
      return <Folder className="w-4 h-4 text-[var(--accent)] shrink-0" />;
    }
    const ext = getFileExtension(node.path);
    if (ext === 'json') {
      return <FileJson className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />;
    }
    if (ext === 'md' || ext === 'mdx' || ext === 'txt' || ext === 'log' || ext === 'csv') {
      return <FileText className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />;
    }
    return <FileCode2 className="w-4 h-4 text-[var(--text-muted)] shrink-0" />;
  };

  const openFileInEditor = (node: WorkspaceNode, mode: 'edit' | 'preview' = 'edit') => {
    if (node.kind !== 'file') return;
    setPreviewModalNode(null);
    setActionSheetNode(null);
    setSelectedPath(node.path);
    setEditorText(node.content);
    setIsDirty(false);
    setViewMode(mode);
    setMobileEditorOpen(true);
  };

  const openFilePreviewModal = (node: WorkspaceNode) => {
    if (node.kind !== 'file') return;
    setActionSheetNode(null);
    setPreviewModalNode(node);
    setPreviewModalMode('source');
  };

  const toggleSelectPath = (path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  const handleRowPrimaryClick = (node: WorkspaceNode) => {
    if (selectMode) {
      toggleSelectPath(node.path);
      return;
    }
    if (node.kind === 'folder') {
      setSearch('');
      setTypeFilter('all');
      setCurrentDir(node.path);
      return;
    }
    openFilePreviewModal(node);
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
    if (selectedPath === path || selectedPath?.startsWith(`${path}/`)) {
      setSelectedPath(null);
      setEditorText('');
      setMobileEditorOpen(false);
    }
    if (clipboardMovePath === path) {
      setClipboardMovePath(null);
    }
    setSelectedPaths((prev) => {
      if (!prev.has(path)) return prev;
      const next = new Set(prev);
      next.delete(path);
      return next;
    });
    setActionSheetNode(null);
    await onRefreshWorkspace();
  };

  const handleBatchDeleteConfirm = async () => {
    const targets = Array.from(selectedPaths);
    for (const path of targets) {
      await deleteWorkspaceNode(path);
      if (selectedPath === path || selectedPath?.startsWith(`${path}/`)) {
        setSelectedPath(null);
        setEditorText('');
        setMobileEditorOpen(false);
      }
    }
    setSelectedPaths(new Set());
    setSelectMode(false);
    setConfirmBatchDeleteOpen(false);
    await onRefreshWorkspace();
  };

  const handleBatchExportZip = async () => {
    const paths = Array.from(selectedPaths);
    if (paths.length === 0) return;
    const blob = await exportSelectedNodesAsZip(paths);
    triggerBlobDownload(blob, `9router-selected-${new Date().toISOString().slice(0, 10)}.zip`);
    flashStatus(`${t.files.exportSelectedZip} (${paths.length})`);
  };

  const handleBatchShare = async () => {
    if (isSharing) return;
    const sel = Array.from(selectedPaths);
    const matchingFiles = nodes.filter(
      (n) =>
        n.kind === 'file' &&
        sel.some((p) => n.path === p || n.path.startsWith(`${p}/`))
    );
    if (matchingFiles.length === 0) return;

    setIsSharing(true);
    try {
      const outcome = await shareMultipleWorkspaceFiles(
        matchingFiles.map((f) => ({
          name: f.name,
          content: f.content,
          mimeType: f.mimeType,
        })),
        `${t.files.share} (${matchingFiles.length})`
      );
      if (outcome !== 'cancelled') {
        flashStatus(t.files.shareSuccess);
      }
    } catch (err) {
      flashStatus(err instanceof Error ? err.message : t.files.shareFailed);
    } finally {
      setIsSharing(false);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameNode || !renameInput.trim()) return;
    const trimmed = renameInput.trim();
    const parent = getParentDirectory(renameNode.path);
    const targetRaw = trimmed.startsWith('/')
      ? trimmed
      : parent === '/'
        ? `/${trimmed}`
        : `${parent}/${trimmed}`;

    try {
      const nextPath = await moveWorkspaceNode(renameNode.path, targetRaw);
      if (selectedPath === renameNode.path) {
        setSelectedPath(nextPath);
      }
      setRenameNode(null);
      setRenameInput('');
      await onRefreshWorkspace();
      flashStatus(`${t.files.rename}: ${nextPath}`);
    } catch (err) {
      flashStatus(err instanceof Error ? err.message : 'Rename failed');
    }
  };

  const handlePasteMovedNode = async () => {
    if (!clipboardMovePath) return;
    const baseName = clipboardMovePath.split('/').pop() || '';
    if (!baseName) return;
    const targetPath =
      currentDir === '/' ? `/${baseName}` : `${currentDir}/${baseName}`;

    try {
      const nextPath = await moveWorkspaceNode(clipboardMovePath, targetPath);
      if (selectedPath === clipboardMovePath) {
        setSelectedPath(nextPath);
      }
      setClipboardMovePath(null);
      await onRefreshWorkspace();
      flashStatus(`${t.files.move}: ${nextPath}`);
    } catch (err) {
      flashStatus(err instanceof Error ? err.message : 'Move failed');
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createDialog || !createPathInput.trim()) return;
    const trimmed = createPathInput.trim();
    const rawTarget = trimmed.startsWith('/')
      ? trimmed
      : currentDir === '/'
        ? `/${trimmed}`
        : `${currentDir}/${trimmed}`;

    let normalized: string;
    try {
      normalized = normalizeWorkspacePath(rawTarget);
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
              ? `${imported} فایل به ${workspaceRootInfo.label} وارد شد`
              : `Imported ${imported} file(s) into ${workspaceRootInfo.label}`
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
    triggerBlobDownload(blob, `9router-workspace-${new Date().toISOString().slice(0, 10)}.zip`);
  };

  const handleDownloadSingle = () => {
    if (!selectedNode) return;
    const blob = new Blob([editorText], { type: selectedNode.mimeType || 'text/plain' });
    triggerBlobDownload(blob, selectedNode.name);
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

  const editorLineCount = useMemo(() => editorText.split('\n').length, [editorText]);
  const editorWordCount = useMemo(() => countWords(editorText), [editorText]);

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Hidden browser inputs (web fallback only; native uses Capacitor plugins) */}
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

      {/* Top Action Bar with Always-Visible Active Workspace Root */}
      <div className="px-4 py-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-col min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <h2 className="text-base font-semibold text-[var(--text-primary)] truncate">
              {t.files.title}
            </h2>
            <span
              className="text-xs font-mono text-[var(--accent)] truncate"
              dir="ltr"
              title={`${t.files.workspaceRootLabel}: ${workspaceRootInfo.label}`}
            >
              · {workspaceRootInfo.label}
            </span>
            {!nativeMode && connectedDir && (
              <span className="text-xs text-[var(--text-muted)] truncate">
                ({connectedDir})
              </span>
            )}
          </div>
          {nativeMode && (
            <span className="text-[11px] text-[var(--text-muted)] truncate">
              {t.files.workspaceScopeNote}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full">
          {nativeMode && (
            <button
              type="button"
              disabled={switchingWorkspaceRoot}
              onClick={onChooseWorkspaceFolder}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl bg-[var(--bg-surface-tonal)] text-[var(--text-primary)] text-xs font-medium whitespace-nowrap shrink-0 hover:bg-[var(--bg-surface-elevated)] disabled:opacity-60 transition-colors"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>{t.files.chooseFolder}</span>
            </button>
          )}

          {nativeMode && workspaceRootInfo.kind === 'saf' && (
            <button
              type="button"
              disabled={switchingWorkspaceRoot}
              onClick={onResetWorkspaceFolder}
              title={t.files.resetDefaultFolder}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-2.5 rounded-xl border border-[var(--border-hairline)] text-[var(--text-secondary)] text-xs font-medium whitespace-nowrap shrink-0 hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-tonal)] disabled:opacity-60 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t.files.resetDefaultFolder}</span>
            </button>
          )}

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
            onClick={() => setConsoleOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-xl border text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              consoleOpen
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-tonal)]'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>{t.files.console}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowCheckpoints((v) => !v)}
            className={`inline-flex items-center gap-1.5 min-h-[40px] px-2.5 rounded-xl border text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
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

      {/* SAF Revoked / Unpersisted Grant Re-pick Banner */}
      {nativeMode && workspaceRootInfo.grantStatus === 'needs-repick' && (
        <div className="px-4 py-3 bg-amber-500/15 border-b border-amber-500/35 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                {t.files.safRepickTitle}
              </div>
              <p className="text-xs text-[var(--text-secondary)]">{t.files.safRepickDesc}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={switchingWorkspaceRoot}
              onClick={onChooseWorkspaceFolder}
              className="min-h-[38px] px-3.5 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] text-xs font-medium disabled:opacity-60"
            >
              {t.files.safRepickBtn}
            </button>
            <button
              type="button"
              disabled={switchingWorkspaceRoot}
              onClick={onResetWorkspaceFolder}
              className="min-h-[38px] px-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-secondary)]"
            >
              {t.files.resetDefaultFolder}
            </button>
          </div>
        </div>
      )}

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

      {/* Split Workspace: File Manager List + Highlighted Editor/Preview */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12">
        {/* Left Pane: Search, Breadcrumbs, Sort, Multi-select, File List */}
        <div
          className={`lg:col-span-5 xl:col-span-4 border-e border-[var(--border-hairline)] bg-[var(--bg-canvas)] flex flex-col min-h-0 ${
            mobileEditorOpen ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="p-3 space-y-2.5 border-b border-[var(--border-hairline)]">
            {/* Search Box */}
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

            {/* Breadcrumbs + Sort + Multi-select Controls */}
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <nav
                aria-label="Breadcrumb"
                dir="ltr"
                className="flex items-center gap-0.5 overflow-x-auto min-w-0 flex-1 text-xs"
              >
                {breadcrumbs.map((crumb, idx) => {
                  const isLast = idx === breadcrumbs.length - 1;
                  return (
                    <React.Fragment key={crumb.path}>
                      {idx > 0 && (
                        <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSearch('');
                          setTypeFilter('all');
                          setCurrentDir(crumb.path);
                        }}
                        className={`min-h-[30px] px-2 rounded-lg whitespace-nowrap transition-colors ${
                          isLast && !isGlobalFilterActive
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-tonal)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {crumb.label}
                      </button>
                    </React.Fragment>
                  );
                })}
              </nav>

              <button
                type="button"
                onClick={() => {
                  setSelectMode((v) => {
                    if (v) setSelectedPaths(new Set());
                    return !v;
                  });
                }}
                className={`inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-xl text-xs font-medium shrink-0 transition-colors ${
                  selectMode
                    ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                    : 'bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span>{t.files.selectMode}</span>
              </button>
            </div>

            {/* Sort Bar + New File / New Folder */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {(
                  [
                    { field: 'name' as const, label: t.files.sortName },
                    { field: 'date' as const, label: t.files.sortDate },
                    { field: 'size' as const, label: t.files.sortSize },
                  ]
                ).map((item) => {
                  const active = sortPref.field === item.field;
                  return (
                    <button
                      key={item.field}
                      type="button"
                      onClick={() => handleSortClick(item.field)}
                      className={`inline-flex items-center gap-1 min-h-[32px] px-2 rounded-lg text-[11px] font-medium transition-colors ${
                        active
                          ? 'bg-[var(--bg-surface-tonal)] text-[var(--accent)] font-semibold'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span>{item.label}</span>
                      {active &&
                        (sortPref.direction === 'asc' ? (
                          <ArrowUp className="w-3 h-3" />
                        ) : (
                          <ArrowDown className="w-3 h-3" />
                        ))}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5">
                {currentDirIndexHtml && (
                  <button
                    type="button"
                    onClick={() => openSitePreview(currentDirIndexHtml.path)}
                    title={t.files.previewSite}
                    className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] text-xs font-semibold hover:opacity-90 whitespace-nowrap"
                  >
                    <Globe className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.files.previewSite}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setCreateDialog('file');
                    setCreatePathInput(
                      currentDir === '/' ? '/untitled.md' : `${currentDir}/untitled.md`
                    );
                  }}
                  title={t.files.newFile}
                  className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-tonal)]"
                >
                  <FilePlus2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span className="hidden sm:inline">{t.files.newFile}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreateDialog('folder');
                    setCreatePathInput(
                      currentDir === '/' ? '/folder' : `${currentDir}/folder`
                    );
                  }}
                  title={t.files.newFolder}
                  className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-tonal)]"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <span className="hidden sm:inline">{t.files.newFolder}</span>
                </button>
              </div>
            </div>

            {/* Active Cut/Move Clipboard Banner */}
            {clipboardMovePath && (
              <div className="rounded-xl bg-[var(--accent-soft)] border border-[var(--accent)]/30 px-3 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0 text-xs">
                  <span className="font-semibold text-[var(--accent)]">
                    {t.files.movingItem}:{' '}
                  </span>
                  <span className="font-mono text-[var(--text-primary)] truncate" dir="ltr">
                    {clipboardMovePath}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handlePasteMovedNode}
                    className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg bg-[var(--accent)] text-[var(--accent-on)] text-xs font-semibold"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    <span>{t.files.pasteHere}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setClipboardMovePath(null)}
                    aria-label={t.files.cancel}
                    className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Multi-Select Batch Action Bar */}
            {selectMode && (
              <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-strong)] p-2 space-y-2">
                <div className="flex items-center justify-between text-xs px-1">
                  <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                    {selectedPaths.size} {t.files.selectedLabel}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedPaths(new Set(displayedNodes.map((n) => n.path)))
                      }
                      className="text-[var(--accent)] font-medium hover:underline"
                    >
                      {t.files.selectAll}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedPaths(new Set())}
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      {t.files.clearSelection}
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    disabled={selectedPaths.size === 0 || isSharing}
                    onClick={handleBatchShare}
                    className="inline-flex items-center justify-center gap-1 min-h-[36px] px-2 rounded-lg bg-[var(--bg-surface-tonal)] text-xs font-medium text-[var(--text-primary)] disabled:opacity-40"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>{t.files.share}</span>
                  </button>
                  <button
                    type="button"
                    disabled={selectedPaths.size === 0}
                    onClick={handleBatchExportZip}
                    className="inline-flex items-center justify-center gap-1 min-h-[36px] px-2 rounded-lg bg-[var(--bg-surface-tonal)] text-xs font-medium text-[var(--text-primary)] disabled:opacity-40"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>ZIP</span>
                  </button>
                  <button
                    type="button"
                    disabled={selectedPaths.size === 0}
                    onClick={() => setConfirmBatchDeleteOpen(true)}
                    className="inline-flex items-center justify-center gap-1 min-h-[36px] px-2 rounded-lg bg-red-500/15 text-red-600 dark:text-red-400 text-xs font-medium disabled:opacity-40"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{t.files.delete}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Detailed File Manager List */}
          <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
            {displayedNodes.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <p className="text-sm text-[var(--text-muted)]">
                  {isGlobalFilterActive
                    ? language === 'fa'
                      ? 'فایلی مطابق فیلتر یا جستجوی شما یافت نشد.'
                      : 'No files match your search or content-type filter.'
                    : t.files.emptyWorkspace}
                </p>
                {isGlobalFilterActive && (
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
              displayedNodes.map((node) => {
                const isSelectedOpen = node.path === selectedPath;
                const isChecked = selectedPaths.has(node.path);
                const folderCount =
                  node.kind === 'folder' ? folderStats.directCount(node.path) : 0;

                return (
                  <div
                    key={node.path}
                    onClick={() => handleRowPrimaryClick(node)}
                    className={`flex items-center justify-between gap-2 px-3.5 py-2.5 min-h-[58px] cursor-pointer transition-colors ${
                      isChecked || isSelectedOpen
                        ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                        : 'hover:bg-[var(--bg-surface-tonal)] text-[var(--text-primary)]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      {selectMode && (
                        <span className="text-[var(--accent)] shrink-0">
                          {isChecked ? (
                            <CheckSquare className="w-4 h-4" />
                          ) : (
                            <Square className="w-4 h-4 text-[var(--text-muted)]" />
                          )}
                        </span>
                      )}
                      {renderNodeIcon(node)}
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium truncate" dir="ltr">
                          {node.name}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate tabular-nums">
                          {isGlobalFilterActive && (
                            <>
                              <span dir="ltr">{node.path}</span>
                              {' · '}
                            </>
                          )}
                          {node.kind === 'folder'
                            ? `${folderCount} ${t.files.itemsLabel}`
                            : formatByteSize(node.size)}
                          {' · '}
                          {formatModifiedDate(node.updatedAt, language)}
                          {node.modifiedByAgent && ` · ${t.files.agentEdited}`}
                        </div>
                      </div>
                    </div>

                    {!selectMode && (
                      <div className="flex items-center gap-0.5 shrink-0">
                        {(() => {
                          const previewTarget =
                            node.kind === 'file'
                              ? isHtmlFilePath(node.path)
                                ? node.path
                                : null
                              : findFolderIndexHtml(nodes, node.path)?.path ?? null;
                          if (!previewTarget) return null;
                          return (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openSitePreview(previewTarget);
                              }}
                              aria-label={t.files.previewSite}
                              title={t.files.previewSite}
                              className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-semibold hover:opacity-85 whitespace-nowrap"
                            >
                              <Globe className="w-3.5 h-3.5 shrink-0" />
                              <span className="hidden sm:inline">{t.files.previewSite}</span>
                            </button>
                          );
                        })()}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActionSheetNode(node);
                          }}
                          aria-label={t.files.moreActions}
                          title={t.files.moreActions}
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] shrink-0"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Pane: Highlighted Code Editor / Preview / Checkpoints */}
        <div
          className={`lg:col-span-7 xl:col-span-8 flex flex-col min-h-0 bg-[var(--bg-surface)] ${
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
                        <div
                          className="text-sm font-mono font-medium text-[var(--text-primary)] truncate"
                          dir="ltr"
                        >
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
                  <span
                    className="font-mono text-xs sm:text-sm font-medium text-[var(--text-primary)] truncate"
                    dir="ltr"
                  >
                    {selectedNode.path}
                  </span>
                  <span className="hidden sm:inline text-[11px] font-mono text-[var(--text-muted)]">
                    · {detectCodeLanguage(selectedNode.name).label} · {editorLineCount}{' '}
                    {t.files.linesLabel} · {editorWordCount} {t.files.wordsLabel}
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

                  {isHtmlFilePath(selectedNode.path) && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (isDirty) {
                          await handleSave();
                        }
                        openSitePreview(selectedNode.path);
                      }}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] text-xs font-semibold whitespace-nowrap shrink-0 hover:opacity-90"
                    >
                      <Globe className="w-3.5 h-3.5" />
                      <span>{t.files.previewSite}</span>
                    </button>
                  )}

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
                    onClick={() => setPropertiesNode(selectedNode)}
                    aria-label={t.files.properties}
                    title={t.files.properties}
                    className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-surface-tonal)]"
                  >
                    <Info className="w-4 h-4" />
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
                <HighlightedCodeEditor
                  value={editorText}
                  filename={selectedNode.name}
                  ariaLabel={selectedNode.path}
                  onChange={(nextValue) => {
                    setEditorText(nextValue);
                    setIsDirty(true);
                  }}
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

      {/* Toggleable Bottom-Sheet CLI Console */}
      <FilesConsoleSheet
        language={language}
        open={consoleOpen}
        cwd={currentDir}
        rootLabel={workspaceRootInfo.label}
        onCwdChange={setCurrentDir}
        onWorkspaceMutated={onRefreshWorkspace}
        onClose={() => setConsoleOpen(false)}
      />

      {/* Per-Item File / Folder Action Sheet */}
      {actionSheetNode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={actionSheetNode.name}
          onClick={(e) => {
            if (e.target === e.currentTarget) setActionSheetNode(null);
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-3 sm:p-4"
        >
          <div className="w-full max-w-sm rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-4 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2 min-w-0">
                {renderNodeIcon(actionSheetNode)}
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[var(--text-primary)] truncate" dir="ltr">
                    {actionSheetNode.name}
                  </div>
                  <div className="text-[11px] font-mono text-[var(--text-muted)] truncate" dir="ltr">
                    {actionSheetNode.path}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActionSheetNode(null)}
                aria-label={t.common.close}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[var(--text-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-1.5">
              {actionSheetNode.kind === 'file' ? (
                <>
                  {isHtmlFilePath(actionSheetNode.path) && (
                    <button
                      type="button"
                      onClick={() => openSitePreview(actionSheetNode.path)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] hover:opacity-90 flex items-center gap-3 text-sm font-semibold"
                    >
                      <Globe className="w-4 h-4" />
                      <span>{t.files.previewSite}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openFileInEditor(actionSheetNode, 'edit')}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-tonal)] flex items-center gap-3 text-sm text-[var(--text-primary)]"
                  >
                    <Pencil className="w-4 h-4 text-[var(--accent)]" />
                    <span>{t.files.openInEditor}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openFilePreviewModal(actionSheetNode)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-tonal)] flex items-center gap-3 text-sm text-[var(--text-primary)]"
                  >
                    <Eye className="w-4 h-4 text-[var(--accent)]" />
                    <span>{t.files.preview}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = actionSheetNode;
                      setActionSheetNode(null);
                      handleShareFile({
                        name: target.name,
                        content: target.content,
                        mimeType: target.mimeType,
                      });
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-tonal)] flex items-center gap-3 text-sm text-[var(--text-primary)]"
                  >
                    <Share2 className="w-4 h-4 text-[var(--accent)]" />
                    <span>{t.files.share}</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setCurrentDir(actionSheetNode.path);
                      setActionSheetNode(null);
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-tonal)] flex items-center gap-3 text-sm text-[var(--text-primary)]"
                  >
                    <FolderOpen className="w-4 h-4 text-[var(--accent)]" />
                    <span>{actionSheetNode.name}</span>
                  </button>
                  {(() => {
                    const folderIndex = findFolderIndexHtml(nodes, actionSheetNode.path);
                    if (!folderIndex) return null;
                    return (
                      <button
                        type="button"
                        onClick={() => openSitePreview(folderIndex.path)}
                        className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] hover:opacity-90 flex items-center gap-3 text-sm font-semibold"
                      >
                        <Globe className="w-4 h-4" />
                        <span>{t.files.previewSite}</span>
                      </button>
                    );
                  })()}
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  setRenameNode(actionSheetNode);
                  setRenameInput(actionSheetNode.name);
                  setActionSheetNode(null);
                }}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-tonal)] flex items-center gap-3 text-sm text-[var(--text-primary)]"
              >
                <Edit3 className="w-4 h-4 text-[var(--text-secondary)]" />
                <span>{t.files.rename}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setClipboardMovePath(actionSheetNode.path);
                  setActionSheetNode(null);
                }}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-tonal)] flex items-center gap-3 text-sm text-[var(--text-primary)]"
              >
                <Scissors className="w-4 h-4 text-[var(--text-secondary)]" />
                <span>{t.files.move}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPropertiesNode(actionSheetNode);
                  setActionSheetNode(null);
                }}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-tonal)] flex items-center gap-3 text-sm text-[var(--text-primary)]"
              >
                <Info className="w-4 h-4 text-[var(--text-secondary)]" />
                <span>{t.files.properties}</span>
              </button>

              <button
                type="button"
                onClick={() => handleDelete(actionSheetNode.path)}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 flex items-center gap-3 text-sm font-medium text-red-600 dark:text-red-400"
              >
                <Trash2 className="w-4 h-4" />
                <span>{t.files.delete}</span>
              </button>
            </div>
          </div>
        </div>
      )}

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

      {/* Rename File / Folder Modal */}
      {renameNode && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleRenameSubmit}
            className="w-full max-w-md rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-6 space-y-4 shadow-2xl"
          >
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-[var(--text-primary)]">
                {t.files.rename}
              </h3>
              <p className="text-xs font-mono text-[var(--text-muted)] truncate" dir="ltr">
                {renameNode.path}
              </p>
            </div>
            <input
              type="text"
              dir="ltr"
              autoFocus
              value={renameInput}
              onChange={(e) => setRenameInput(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameNode(null)}
                className="min-h-[44px] px-4 rounded-xl text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-tonal)]"
              >
                {t.files.cancel}
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-5 rounded-xl bg-[var(--accent)] text-[var(--accent-on)] text-sm font-medium"
              >
                {t.files.save}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Properties Sheet Modal */}
      {propertiesNode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t.files.properties}
          onClick={(e) => {
            if (e.target === e.currentTarget) setPropertiesNode(null);
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {renderNodeIcon(propertiesNode)}
                <h3 className="text-base font-semibold text-[var(--text-primary)] truncate">
                  {t.files.properties}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPropertiesNode(null)}
                aria-label={t.common.close}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[var(--text-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <dl className="divide-y divide-[var(--border-hairline)] text-xs">
              <div className="py-2.5 flex items-start justify-between gap-3">
                <dt className="text-[var(--text-muted)] shrink-0">{t.files.propPath}</dt>
                <dd className="font-mono text-[var(--text-primary)] text-end break-all" dir="ltr">
                  {propertiesNode.path}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-[var(--text-muted)]">{t.files.propType}</dt>
                <dd className="font-medium text-[var(--text-primary)]">
                  {propertiesNode.kind === 'folder'
                    ? t.files.typeFolders
                    : detectCodeLanguage(propertiesNode.name).label}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-[var(--text-muted)]">{t.files.propSize}</dt>
                <dd className="tabular-nums text-[var(--text-primary)]">
                  {propertiesNode.kind === 'folder'
                    ? formatByteSize(folderStats.totalSize(propertiesNode.path))
                    : formatByteSize(propertiesNode.size)}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-[var(--text-muted)]">{t.files.propModified}</dt>
                <dd className="tabular-nums text-[var(--text-primary)]">
                  {formatModifiedDate(propertiesNode.updatedAt, language)}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-3">
                <dt className="text-[var(--text-muted)]">{t.files.propMime}</dt>
                <dd className="font-mono text-[var(--text-primary)]" dir="ltr">
                  {propertiesNode.mimeType || inferMimeType(propertiesNode.path)}
                </dd>
              </div>
              {propertiesNode.kind === 'file' ? (
                <>
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <dt className="text-[var(--text-muted)]">{t.files.propLines}</dt>
                    <dd className="tabular-nums text-[var(--text-primary)]">
                      {propertiesNode.content.split('\n').length.toLocaleString()}
                    </dd>
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <dt className="text-[var(--text-muted)]">{t.files.propWords}</dt>
                    <dd className="tabular-nums text-[var(--text-primary)]">
                      {countWords(propertiesNode.content).toLocaleString()}
                    </dd>
                  </div>
                </>
              ) : (
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <dt className="text-[var(--text-muted)]">{t.files.propItems}</dt>
                  <dd className="tabular-nums text-[var(--text-primary)]">
                    {folderStats.directCount(propertiesNode.path)} ({folderStats.totalFileCount(propertiesNode.path)}{' '}
                    files)
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </div>
      )}

      {/* Batch Delete Confirmation Modal */}
      {confirmBatchDeleteOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-3xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-semibold text-[var(--text-primary)]">
              {t.files.confirmBatchDelete} ({selectedPaths.size})
            </h3>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmBatchDeleteOpen(false)}
                className="min-h-[42px] px-4 rounded-xl text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-tonal)]"
              >
                {t.files.cancel}
              </button>
              <button
                type="button"
                onClick={handleBatchDeleteConfirm}
                className="min-h-[42px] px-5 rounded-xl bg-red-600 text-white text-sm font-semibold"
              >
                {t.files.delete}
              </button>
            </div>
          </div>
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
                  <h3
                    className="text-sm sm:text-base font-semibold text-[var(--text-primary)] truncate"
                    dir="ltr"
                  >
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
                  {formatByteSize(previewModalNode.size)}
                  {' · '}
                  {previewModalNode.content.split('\n').length.toLocaleString()}{' '}
                  {t.files.linesLabel}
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
                {isHtmlFilePath(previewModalNode.path) && (
                  <button
                    type="button"
                    onClick={() => openSitePreview(previewModalNode.path)}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] text-xs font-semibold hover:opacity-85"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>{t.files.previewSite}</span>
                  </button>
                )}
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

      {/* Full-Screen In-App Static Site Preview Modal */}
      <SitePreviewModal
        language={language}
        entryPath={sitePreviewEntryPath}
        onClose={() => setSitePreviewEntryPath(null)}
        onStatusToast={flashStatus}
      />
    </div>
  );
};
