/**
 * Name identity for categories and income sources.
 *
 * Two rows are "the same category" when their names are equivalent after
 * normalization — not when they merely look similar. Equivalent means:
 * Unicode NFKC form (so a full-width "Ｓａｌａｒｙ" or a decomposed "é" match
 * their ordinary forms), case-folded, trimmed, with every run of whitespace
 * collapsed to a single space, and typographic variants of the same
 * punctuation (curly vs straight quotes, en/em dash vs hyphen, the spacing
 * around "/" and "&") treated as one. "Dining Out/Coffee" and
 * "dining out / coffee" are the same key; "Dining" and "Dining Out" are not.
 */
export function normalizeName(raw: string): string {
  return (raw ?? '')
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The comparison key: normalized, case-folded, separator spacing ignored. */
export function nameKey(raw: string): string {
  return normalizeName(raw)
    .toLocaleLowerCase('en-US')
    .replace(/\s*([/&+,-])\s*/g, '$1');
}

/** The display form saved for a new name: normalized but keeping the user's capitalization. */
export function cleanName(raw: string): string {
  return normalizeName(raw);
}

/**
 * 64-bit FNV-1a as 16 hex chars, computed with two 32-bit lanes so it is
 * deterministic everywhere (browser, Node import script) without crypto.
 * Not a security hash — only a stable, collision-unlikely id suffix.
 */
export function hash64(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c ^ (h1 >>> 7), 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

export type NamedTable = 'category' | 'income-source' | 'account';

/**
 * The id a category / income source / account gets when it is created by
 * default seeding or an import: derived from the table and the normalized
 * name, so the same default created independently on two devices (or the
 * same Notion export imported twice) lands on ONE row instead of two that
 * only differ by a random id. Sync merges by id, which is exactly why
 * random ids for defaults produced duplicates.
 *
 * Mirrored in scripts/notion-import.mjs — keep both in sync (a test checks).
 */
export function stableId(table: NamedTable, name: string): string {
  return `${table}-${hash64(nameKey(name))}`;
}

/** True for ids produced by stableId() for this table. */
export function isStableId(table: NamedTable, id: string): boolean {
  return id.startsWith(`${table}-`) && id.length === table.length + 17;
}
