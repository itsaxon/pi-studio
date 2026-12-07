import type { ReactNode } from 'react';

type Block =
  | { kind: 'text'; text: string }
  | { kind: 'code'; lang: string; code: string };

/**
 * Minimal, dependency-free markdown: paragraphs that preserve newlines plus
 * ``` fenced code blocks. Unterminated fences (mid-stream) still render as a
 * code block instead of flashing raw backticks.
 */
export function parseRichText(input: string): Block[] {
  const source = input.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = source.split('\n');
  const blocks: Block[] = [];
  let textBuffer: string[] = [];
  let codeBuffer: string[] = [];
  let mode: 'text' | 'code' = 'text';
  let language = '';

  const flushText = () => {
    if (textBuffer.length === 0) return;
    const text = textBuffer.join('\n').replace(/^\n+/, '').replace(/\n+$/, '');
    textBuffer = [];
    if (text.trim().length > 0) blocks.push({ kind: 'text', text });
  };

  const flushCode = () => {
    blocks.push({ kind: 'code', lang: language, code: codeBuffer.join('\n').replace(/\n$/, '') });
    codeBuffer = [];
    language = '';
  };

  for (const line of lines) {
    const fence = line.trimStart().startsWith('```');
    if (fence && mode === 'text') {
      flushText();
      mode = 'code';
      language = line.trimStart().slice(3).trim();
    } else if (fence && mode === 'code') {
      flushCode();
      mode = 'text';
    } else if (mode === 'code') {
      codeBuffer.push(line);
    } else {
      textBuffer.push(line);
    }
  }

  if (mode === 'code') flushCode();
  else flushText();

  return blocks;
}

function renderInline(text: string): ReactNode[] {
  const parts = text.split(/(`[^`\n]+`)/g);
  return parts.map((part, index) => {
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
      return (
        <code className="inline-code" key={`code-${index}`}>
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

export default function RichText({ text }: { text: string }) {
  const source = typeof text === 'string' ? text : '';
  const blocks = parseRichText(source);
  if (blocks.length === 0) return null;

  return (
    <div className="rich">
      {blocks.map((block, index) =>
        block.kind === 'code' ? (
          <div className="code-block" key={`block-${index}`}>
            {block.lang ? <div className="code-lang">{block.lang}</div> : null}
            <pre>
              <code>{block.code}</code>
            </pre>
          </div>
        ) : (
          <p className="rich-text" key={`block-${index}`}>
            {renderInline(block.text)}
          </p>
        ),
      )}
    </div>
  );
}