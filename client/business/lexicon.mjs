








import { CATEGORY_DEFS } from './lexicon-data.mjs';



const CJK_LEFT = '';
const CJK_RIGHT = '';

function hasCJK(word) {
  return /[\u4e00-\u9fa5]/.test(word);
}

function escapeRe(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildPattern(words) {
  const sorted = [...new Set(words)].filter(Boolean).sort((a, b) => b.length - a.length);
  const parts = sorted.map(word => {
    const escaped = escapeRe(word);
    if (hasCJK(word)) return `${CJK_LEFT}${escaped}${CJK_RIGHT}`;
    
    return `\\b${escaped}\\b`;
  });
  return new RegExp(parts.join('|'), 'gi');
}

let compiled = null;

function compile() {
  if (compiled) return compiled;
  compiled = CATEGORY_DEFS.map(def => ({
    id: def.id,
    level: def.level,
    note: def.note,
    core: def.core,
    aliases: def.aliases,
    size: def.core.length + def.aliases.length,
    re: buildPattern([...def.core, ...def.aliases]),
  }));
  return compiled;
}

export function lexiconStats() {
  const cats = compile();
  return {
    categories: cats.length,
    coreWords: cats.reduce((sum, c) => sum + c.core.length, 0),
    aliases: cats.reduce((sum, c) => sum + c.aliases.length, 0),
    totalWords: cats.reduce((sum, c) => sum + c.size, 0),
    byLevel: cats.reduce((acc, c) => {
      acc[c.level] = (acc[c.level] || 0) + 1;
      return acc;
    }, {}),
    list: cats.map(c => ({ id: c.id, level: c.level, note: c.note, words: c.size })),
  };
}


export function scanLexicon(text) {
  const body = String(text || '');
  const cats = compile();
  const hits = [];
  for (const cat of cats) {
    cat.re.lastIndex = 0;
    const found = [];
    let match;
    while ((match = cat.re.exec(body)) !== null) {
      found.push(match[0]);
      if (found.length >= 50) break;
      
      if (match.index === cat.re.lastIndex) cat.re.lastIndex += 1;
    }
    if (!found.length) continue;
    const unique = [...new Set(found.map(item => item.toLowerCase()))];
    hits.push({
      id: cat.id,
      level: cat.level,
      note: cat.note,
      count: found.length,
      matched: unique.slice(0, 5),
    });
  }
  const high = hits.filter(item => item.level === 'high').reduce((sum, item) => sum + item.count, 0);
  return {
    total: hits.reduce((sum, item) => sum + item.count, 0),
    high,
    categories: hits.sort((a, b) => b.count - a.count),
  };
}
