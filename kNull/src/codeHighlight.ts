function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Lightweight, safe syntax highlighter for sci-fi HUD code blocks.
 * Escapes all HTML first, then wraps comments, strings, keywords, and numbers.
 */
export function highlightCodeHtml(code: string): string {
  const escaped = escapeHtml(code);
  const tokens: string[] = [];
  const stash = (html: string): string => {
    const idx = tokens.length;
    tokens.push(html);
    return `\u0000TOK${idx}\u0000`;
  };

  let out = escaped
    // Line comments (// or #)
    .replace(/(\/\/[^\n]*|#[^\n]*)/g, (m) => stash(`<span class="hl-com">${m}</span>`))
    // Strings ("...", '...', `...`)
    .replace(/(&quot;[^&]*?&quot;|"[^"\n]*"|'[^'\n]*'|`[^`]*`)/g, (m) =>
      stash(`<span class="hl-str">${m}</span>`)
    );

  // Language keywords
  out = out.replace(
    /\b(const|let|var|function|async|await|return|if|else|for|while|try|catch|throw|new|class|interface|type|export|import|from|def|print|in|not|and|or|None|True|False|SELECT|FROM|WHERE|LEFT|JOIN|ON|GROUP|BY|ORDER|DESC|LIMIT|AS|COUNT|display|grid|gap)\b/g,
    '<span class="hl-kw">$1</span>'
  );

  // Numbers
  out = out.replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="hl-num">$1</span>');

  // Restore stashed strings & comments
  out = out.replace(/\u0000TOK(\d+)\u0000/g, (_m, i) => tokens[Number(i)] ?? '');
  return out;
}

export function createHighlightedCodeBlock(
  language: string,
  code: string,
  onCopyClick?: () => void
): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.className = 'code-snippet-box';

  const header = document.createElement('div');
  header.className = 'code-snippet-header';

  const langTag = document.createElement('span');
  langTag.className = 'code-lang-tag';
  langTag.textContent = (language || 'code').toUpperCase();

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'mini-hud-btn';
  copyBtn.textContent = 'COPY CODE';
  copyBtn.addEventListener('click', () => {
    onCopyClick?.();
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(code).catch(() => {});
    }
    copyBtn.textContent = 'COPIED!';
    window.setTimeout(() => {
      copyBtn.textContent = 'COPY CODE';
    }, 1500);
  });

  header.appendChild(langTag);
  header.appendChild(copyBtn);

  const pre = document.createElement('pre');
  pre.className = 'code-card';
  pre.innerHTML = highlightCodeHtml(code);

  wrap.appendChild(header);
  wrap.appendChild(pre);
  return wrap;
}
