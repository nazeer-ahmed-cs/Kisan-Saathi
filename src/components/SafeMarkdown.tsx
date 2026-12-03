import { Fragment, type ReactNode } from 'react';

interface SafeMarkdownProps {
  text: string;
  className?: string;
  inheritTextColor?: boolean;
}

function renderInlineMarkdown(line: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Matches **bold**, __bold__, `code`, or *italic*
  const tokenRegex = /(\*\*[^*\n]+?\*\*|__[^_\n]+?__|`[^`\n]+?`|\*[^*\n]+?\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${tokenIdx++}`;
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} className="font-bold">
          {renderInlineMarkdown(token.slice(2, -2), `${key}-b`)}
        </strong>
      );
    } else if (token.startsWith('__') && token.endsWith('__')) {
      nodes.push(
        <strong key={key} className="font-bold">
          {renderInlineMarkdown(token.slice(2, -2), `${key}-u`)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="px-1.5 py-0.5 rounded bg-black/10 text-[0.9em] font-mono break-all"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key} className="italic">
          {renderInlineMarkdown(token.slice(1, -1), `${key}-i`)}
        </em>
      );
    } else {
      nodes.push(token);
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }

  return nodes.length > 0 ? nodes : [line];
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTableSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}

function isBulletLine(line: string): boolean {
  return /^\s*[-*•]\s+/.test(line);
}

function isOrderedLine(line: string): boolean {
  return /^\s*\d+[.)]\s+/.test(line);
}

function isHeadingLine(line: string): boolean {
  return /^\s*#{1,4}\s+/.test(line);
}

export function SafeMarkdown({
  text,
  className = '',
  inheritTextColor = false,
}: SafeMarkdownProps) {
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="border-current/15 my-2" />);
      i++;
      continue;
    }

    // GFM Table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorRow(lines[i + 1])
    ) {
      const headers = splitTableRow(rawLine);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && !isTableSeparatorRow(lines[i])) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push(
        <div
          key={`tbl-${i}`}
          className="w-full max-w-full overflow-x-auto my-2 rounded-xl border border-[#DCE3D7] bg-white/80"
        >
          <table className="min-w-full text-xs sm:text-sm border-collapse text-[#142017]">
            <thead className="bg-[#EEF5EB]">
              <tr>
                {headers.map((header, hIdx) => (
                  <th
                    key={hIdx}
                    dir="auto"
                    className="px-3 py-2 text-start font-bold border-b border-[#DCE3D7] whitespace-nowrap"
                  >
                    {renderInlineMarkdown(header, `th-${i}-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E8EDE4]">
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} dir="auto" className="px-3 py-2 align-top">
                      {renderInlineMarkdown(row[cIdx] ?? '', `td-${i}-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Heading (# .. ####)
    const headingMatch = rawLine.match(/^\s*(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = headingMatch[2].trim();
      const sizeClass =
        level === 1
          ? 'text-base sm:text-lg font-bold'
          : level === 2
            ? 'text-sm sm:text-base font-bold'
            : 'text-sm font-bold';
      blocks.push(
        <h4 key={`h-${i}`} dir="auto" className={`${sizeClass} break-words mt-1.5 mb-0.5`}>
          {renderInlineMarkdown(content, `h-${i}`)}
        </h4>
      );
      i++;
      continue;
    }

    // Bullet list
    if (isBulletLine(rawLine)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && isBulletLine(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, '').trim());
        i++;
      }
      blocks.push(
        <ul
          key={`ul-${startIdx}`}
          className="list-disc ps-5 space-y-1 my-1 min-w-0"
        >
          {items.map((item, idx) => (
            <li key={idx} dir="auto" className="break-words [overflow-wrap:anywhere] leading-relaxed">
              {renderInlineMarkdown(item, `ul-${startIdx}-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (isOrderedLine(rawLine)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && isOrderedLine(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, '').trim());
        i++;
      }
      blocks.push(
        <ol
          key={`ol-${startIdx}`}
          className="list-decimal ps-5 space-y-1 my-1 min-w-0"
        >
          {items.map((item, idx) => (
            <li key={idx} dir="auto" className="break-words [overflow-wrap:anywhere] leading-relaxed">
              {renderInlineMarkdown(item, `ol-${startIdx}-${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph (preserve internal single line breaks)
    const paraLines: string[] = [];
    const startIdx = i;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !isBulletLine(lines[i]) &&
      !isOrderedLine(lines[i]) &&
      !isHeadingLine(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1])) &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i]);
      i++;
    }

    blocks.push(
      <p
        key={`p-${startIdx}`}
        dir="auto"
        className={`break-words [overflow-wrap:anywhere] leading-relaxed ${
          inheritTextColor ? '' : ''
        }`}
      >
        {paraLines.map((pLine, lIdx) => (
          <Fragment key={lIdx}>
            {lIdx > 0 && <br />}
            {renderInlineMarkdown(pLine, `p-${startIdx}-${lIdx}`)}
          </Fragment>
        ))}
      </p>
    );
  }

  return <div className={`min-w-0 space-y-2 ${className}`}>{blocks}</div>;
}
