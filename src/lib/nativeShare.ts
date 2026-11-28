import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export type ShareOutcome =
  | 'native-file'
  | 'native-text'
  | 'web-share'
  | 'download'
  | 'cancelled';

export interface ShareWorkspaceFileParams {
  name: string;
  content: string;
  mimeType?: string;
  dialogTitle?: string;
}

function sanitizeShareFilename(rawName: string): string {
  const leaf = rawName.replace(/\\/g, '/').split('/').pop() || 'export.txt';
  const cleaned = leaf.replace(/[^a-zA-Z0-9._\-\u0600-\u06FF ]+/g, '_').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'export.txt';
  }
  return cleaned;
}

function isCancelError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  const name = err instanceof Error ? err.name.toLowerCase() : '';
  return name === 'aborterror' || msg.includes('cancel') || msg.includes('dismiss');
}

function triggerBrowserDownload(name: string, content: string, mimeType?: string): void {
  const blob = new Blob([content], { type: mimeType || 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Exports a workspace file via Android's native ACTION_SEND share intent on Capacitor
 * (writing a temporary cache file and sharing its native file:// URI, with text-intent
 * fallback), or via Web Share API / browser download on web.
 */
export async function shareWorkspaceFile(
  params: ShareWorkspaceFileParams
): Promise<ShareOutcome> {
  const safeName = sanitizeShareFilename(params.name);
  const dialogTitle = params.dialogTitle || `Share ${safeName}`;

  if (Capacitor.isNativePlatform()) {
    const cachePath = `share-export/${safeName}`;
    try {
      await Filesystem.writeFile({
        path: cachePath,
        directory: Directory.Cache,
        data: params.content,
        encoding: Encoding.UTF8,
        recursive: true,
      });
      const { uri } = await Filesystem.getUri({
        path: cachePath,
        directory: Directory.Cache,
      });
      await Share.share({
        title: safeName,
        files: [uri],
        dialogTitle,
      });
      return 'native-file';
    } catch (fileShareErr) {
      if (isCancelError(fileShareErr)) {
        return 'cancelled';
      }
      // Fallback to sharing raw text via Android native text share intent
      try {
        await Share.share({
          title: safeName,
          text: params.content,
          dialogTitle,
        });
        return 'native-text';
      } catch (textShareErr) {
        if (isCancelError(textShareErr)) {
          return 'cancelled';
        }
        throw textShareErr;
      }
    }
  }

  // Web / PWA fallback: Web Share API -> direct file download
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([params.content], safeName, {
        type: params.mimeType || 'text/plain',
      });
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        await navigator.share({ title: safeName, files: [file] });
      } else {
        await navigator.share({ title: safeName, text: params.content });
      }
      return 'web-share';
    } catch (webErr) {
      if (isCancelError(webErr)) {
        return 'cancelled';
      }
    }
  }

  triggerBrowserDownload(safeName, params.content, params.mimeType);
  return 'download';
}

/**
 * Shares multiple selected workspace files at once via Android's native share
 * intent (multiple file:// cache URIs) or Web Share API / sequential downloads.
 */
export async function shareMultipleWorkspaceFiles(
  items: Array<{ name: string; content: string; mimeType?: string }>,
  dialogTitle = 'Share files'
): Promise<ShareOutcome> {
  if (items.length === 0) return 'cancelled';
  if (items.length === 1) {
    return shareWorkspaceFile({ ...items[0], dialogTitle });
  }

  if (Capacitor.isNativePlatform()) {
    const uris: string[] = [];
    const batchDir = `share-export/batch_${Date.now()}`;
    try {
      for (let i = 0; i < items.length; i++) {
        const safeName = sanitizeShareFilename(items[i].name);
        const cachePath = `${batchDir}/${i + 1}_${safeName}`;
        await Filesystem.writeFile({
          path: cachePath,
          directory: Directory.Cache,
          data: items[i].content,
          encoding: Encoding.UTF8,
          recursive: true,
        });
        const { uri } = await Filesystem.getUri({
          path: cachePath,
          directory: Directory.Cache,
        });
        uris.push(uri);
      }
      await Share.share({
        title: `${items.length} files`,
        files: uris,
        dialogTitle,
      });
      return 'native-file';
    } catch (err) {
      if (isCancelError(err)) return 'cancelled';
      const combinedText = items
        .map((f) => `--- ${f.name} ---\n${f.content}`)
        .join('\n\n');
      try {
        await Share.share({
          title: `${items.length} files`,
          text: combinedText,
          dialogTitle,
        });
        return 'native-text';
      } catch (textErr) {
        if (isCancelError(textErr)) return 'cancelled';
        throw textErr;
      }
    }
  }

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const files = items.map(
        (item) =>
          new File([item.content], sanitizeShareFilename(item.name), {
            type: item.mimeType || 'text/plain',
          })
      );
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files })) {
        await navigator.share({ title: dialogTitle, files });
        return 'web-share';
      }
    } catch (err) {
      if (isCancelError(err)) return 'cancelled';
    }
  }

  for (const item of items) {
    triggerBrowserDownload(sanitizeShareFilename(item.name), item.content, item.mimeType);
  }
  return 'download';
}

