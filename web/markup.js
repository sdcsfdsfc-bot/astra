'use strict';

window.AstraMarkup = (() => {
  function make(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function math(node, tex, displayMode) {
    if (window.katex) {
      try {
        window.katex.render(tex, node, {displayMode, throwOnError: false, trust: false, maxExpand: 1000, maxSize: 14});
        return;
      } catch {}
    }
    node.classList.add('math-fallback');
    node.textContent = tex;
  }

  function mathSource(value) {
    return String(value ?? '').trim()
      .replace(/^\$\$([\s\S]+)\$\$$/, '$1')
      .replace(/^\$([^$]+)\$$/, '$1')
      .replace(/^\\\[([\s\S]+)\\\]$/, '$1')
      .trim();
  }

  function inline(node, text) {
    for (const bit of String(text ?? '').split(/(\$[^$\n]+\$|\*\*[^*\n]+\*\*|\x60[^\x60\n]+\x60|\[[^\]\n]+\]\((?:https?:\/\/[^\s)]+|#[\p{L}\p{N}%_-]+)\))/gu)) {
      if (!bit) continue;
      if (bit[0] === '$' && bit.endsWith('$') && bit.length > 2) {
        const formula = make('span');
        math(formula, bit.slice(1, -1), false);
        node.append(formula);
      } else if (bit.startsWith('**') && bit.endsWith('**') && bit.length > 4) {
        node.append(make('strong', '', bit.slice(2, -2)));
      } else if (bit.charCodeAt(0) === 96 && bit.charCodeAt(bit.length - 1) === 96 && bit.length > 2) {
        node.append(make('code', '', bit.slice(1, -1)));
      } else {
        const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+|#[\p{L}\p{N}%_-]+)\)$/u.exec(bit);
        if (link) {
          const anchor = make('a', '', link[1]);
          anchor.href = link[2];anchor.rel = 'noopener noreferrer';
          node.append(anchor);
        } else node.append(document.createTextNode(bit));
      }
    }
  }

  function render(container, markdown, {headingPrefix = 'note-section-'} = {}) {
    const lines = String(markdown ?? '').trim().split(/\r?\n/);
    const headings = [];
    const seen = new Map();
    let list = null;
    container.replaceChildren();
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].trim();
      if (!line) {list = null;continue;}
      if (line.startsWith('$$')) {
        list = null;
        let tex = line.slice(2);
        if (tex.endsWith('$$')) tex = tex.slice(0, -2);
        else {
          let end = index + 1;
          for (; end < lines.length; end += 1) {
            if (lines[end].trim().endsWith('$$')) break;
          }
          if (end === lines.length) {
            container.append(make('p', '', line));
            continue;
          }
          tex += '\n' + lines.slice(index + 1, end).concat(lines[end].trimEnd().slice(0, -2)).join('\n');
          index = end;
        }
        const formula = make('div', 'math-block');
        formula.tabIndex = 0;
        math(formula, tex.trim(), true);
        container.append(formula);
        continue;
      }
      if (/^\x60{3}/.test(line)) {
        const code = [];
        list = null;
        while (index + 1 < lines.length) {
          const next = lines[++index];
          if (/^\s*\x60{3}\s*$/.test(next)) break;
          code.push(next);
        }
        const pre = make('pre');
        pre.append(make('code', '', code.join('\n')));
        container.append(pre);
        continue;
      }
      const heading = /^(#{1,4})\s+(.+)$/.exec(line);
      if (heading) {
        list = null;
        const label = heading[2];
        const level = heading[1].length;
        const base = label.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')
          .replace(/^-+|-+$/g, '').slice(0, 72) || '부분';
        const count = (seen.get(base) || 0) + 1;
        seen.set(base, count);
        const element = make('h' + level);
        element.id = headingPrefix + base + '--' + count;
        inline(element, label);
        headings.push({label, level, id: element.id, element});
        container.append(element);
        continue;
      }
      const bullet = /^(-|\d+\.)\s+(.+)$/.exec(line);
      if (bullet) {
        const kind = bullet[1] === '-' ? 'UL' : 'OL';
        if (list?.tagName !== kind) {
          list = make(kind.toLowerCase());
          if (kind === 'OL') list.start = Number.parseInt(bullet[1],10) || 1;
          container.append(list);
        }
        const entry = make('li');
        inline(entry, bullet[2]);list.append(entry);
        continue;
      }
      list = null;
      const paragraph = make('p');
      inline(paragraph, line);container.append(paragraph);
    }
    return headings;
  }

  return {render, inline, math, mathSource};
})();
