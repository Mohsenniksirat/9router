import React from 'react';
import type { DiffPreviewData } from '../types';

interface DiffViewerProps {
  diff: DiffPreviewData;
  maxHeightClass?: string;
}

export const DiffViewer: React.FC<DiffViewerProps> = ({
  diff,
  maxHeightClass = 'max-h-72',
}) => {
  return (
    <div
      dir="ltr"
      className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] overflow-hidden text-left"
    >
      <div className="flex items-center justify-between gap-3 px-3.5 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-tonal)] text-xs font-mono">
        <span className="truncate text-[var(--text-primary)] font-medium">
          {diff.path}
        </span>
        <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
          <span className="text-[var(--diff-add-text)] font-medium">
            +{diff.additions}
          </span>
          <span className="text-[var(--diff-del-text)] font-medium">
            -{diff.deletions}
          </span>
        </div>
      </div>

      <div className={`overflow-auto font-mono text-[12px] leading-5 ${maxHeightClass}`}>
        <table className="w-full border-collapse">
          <tbody>
            {diff.lines.map((line, idx) => {
              const rowBg =
                line.type === 'add'
                  ? 'bg-[var(--diff-add-bg)] text-[var(--diff-add-text)]'
                  : line.type === 'del'
                    ? 'bg-[var(--diff-del-bg)] text-[var(--diff-del-text)]'
                    : 'text-[var(--text-secondary)]';
              const prefix =
                line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';

              return (
                <tr key={idx} className={rowBg}>
                  <td className="select-none w-9 px-2 text-right text-[11px] opacity-55 tabular-nums align-top">
                    {line.oldLine ?? ''}
                  </td>
                  <td className="select-none w-9 px-2 text-right text-[11px] opacity-55 tabular-nums align-top border-r border-[var(--border-hairline)]">
                    {line.newLine ?? ''}
                  </td>
                  <td className="select-none w-5 pl-2 pr-1 font-semibold align-top">
                    {prefix}
                  </td>
                  <td className="pr-3 py-0.5 whitespace-pre-wrap break-all">
                    {line.text || ' '}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
