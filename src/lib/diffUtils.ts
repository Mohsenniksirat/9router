import type { DiffLine, DiffPreviewData } from '../types';

export function computeLineDiff(
  path: string,
  oldText: string | null,
  newText: string | null
): DiffPreviewData {
  if (oldText === null && newText !== null) {
    const lines = newText.split('\n');
    const diffLines: DiffLine[] = lines.map((text, idx) => ({
      type: 'add',
      newLine: idx + 1,
      text,
    }));
    return {
      path,
      action: 'create',
      additions: lines.length,
      deletions: 0,
      lines: diffLines.slice(0, 300),
    };
  }

  if (oldText !== null && newText === null) {
    const lines = oldText.split('\n');
    const diffLines: DiffLine[] = lines.map((text, idx) => ({
      type: 'del',
      oldLine: idx + 1,
      text,
    }));
    return {
      path,
      action: 'delete',
      additions: 0,
      deletions: lines.length,
      lines: diffLines.slice(0, 300),
    };
  }

  const a = (oldText ?? '').split('\n');
  const b = (newText ?? '').split('\n');

  // Guard LCS matrix size on very large files
  if (a.length * b.length > 160_000) {
    const diffLines: DiffLine[] = [
      ...a.slice(0, 80).map((text, i) => ({ type: 'del' as const, oldLine: i + 1, text })),
      ...b.slice(0, 80).map((text, i) => ({ type: 'add' as const, newLine: i + 1, text })),
    ];
    return {
      path,
      action: 'update',
      additions: b.length,
      deletions: a.length,
      lines: diffLines,
    };
  }

  const m = a.length;
  const n = b.length;
  const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const full: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let additions = 0;
  let deletions = 0;

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      full.push({ type: 'context', oldLine: i + 1, newLine: j + 1, text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      full.push({ type: 'del', oldLine: i + 1, text: a[i] });
      deletions++;
      i++;
    } else {
      full.push({ type: 'add', newLine: j + 1, text: b[j] });
      additions++;
      j++;
    }
  }

  while (i < m) {
    full.push({ type: 'del', oldLine: i + 1, text: a[i] });
    deletions++;
    i++;
  }
  while (j < n) {
    full.push({ type: 'add', newLine: j + 1, text: b[j] });
    additions++;
    j++;
  }

  // Keep changed lines plus 2 lines of surrounding context
  const keep = new Uint8Array(full.length);
  for (let k = 0; k < full.length; k++) {
    if (full[k].type !== 'context') {
      for (let c = Math.max(0, k - 2); c <= Math.min(full.length - 1, k + 2); c++) {
        keep[c] = 1;
      }
    }
  }
  const compact = full.filter((_, idx) => keep[idx] === 1);

  return {
    path,
    action: 'update',
    additions,
    deletions,
    lines: (compact.length > 0 ? compact : full).slice(0, 320),
  };
}

/**
 * RTK-style token saver: trims redundant whitespace, caps huge tool outputs,
 * and returns estimated tokens saved.
 */
export function compressToolOutput(
  raw: string,
  enabled: boolean
): { text: string; savedTokens: number } {
  if (!enabled) {
    return { text: raw, savedTokens: 0 };
  }
  const originalChars = raw.length;
  let compact = raw
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const maxChars = 12_000;
  if (compact.length > maxChars) {
    const head = compact.slice(0, 7500);
    const tail = compact.slice(-3000);
    compact = `${head}\n\n... [RTK compressed ${compact.length - 10500} chars] ...\n\n${tail}`;
  }

  const savedChars = Math.max(0, originalChars - compact.length);
  const savedTokens = Math.round(savedChars / 4);
  return { text: compact, savedTokens };
}
