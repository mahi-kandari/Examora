/**
 * Document checklist normalisation.
 *
 * Admit cards usually ask for ONE photo ID from a list of alternatives
 * ("any one of Aadhaar / Driving Licence / PAN ..."). Extraction sometimes
 * expands those alternatives into separate checklist items, which reads as
 * "bring all of them". This collapses every ID-proof alternative back into
 * a single item, e.g. "One original photo ID (Aadhaar Card or Driving License)".
 * The merged item deliberately contains no commas so Confirm's
 * comma-separated editing field never re-splits it.
 */

const ID_OPTIONS: { label: string; pattern: RegExp }[] = [
  { label: "Aadhaar Card", pattern: /\baadha?ar\b/i },
  { label: "PAN Card", pattern: /\bpan(?:\s*card)?\b/i },
  { label: "Driving License", pattern: /\bdriving\s+licen[cs]e\b/i },
  { label: "Voter ID", pattern: /\b(?:voter\s*(?:id|card)|epic(?:\s*card)?)\b/i },
  { label: "College ID", pattern: /\b(?:college|institute|university|student)\s*(?:id|identity)(?:\s*card)?\b/i },
  // Passport, but never "passport size photo".
  { label: "Passport", pattern: /\bpassport\b(?!\s*(?:size|sized|photo))/i },
];

const ADMIT_CARD_PATTERN = /\b(?:admit\s*card|hall\s*ticket)\b/i;

const GENERIC_ID_PATTERN =
  /\b(?:photo\s*)?(?:id|identity)(?:\s*(?:proof|card))?\b|\bidentity\s+proof\b/i;

/** Words that may surround an ID mention without making it a different item. */
const ID_FILLER =
  /\b(?:one|any|either|original|valid|photo|id|identity|proof|card|cards|document|documents|government|govt|issued|following|of|the|a|an|or|and|bring|carry|with|in|originals?)\b/gi;

function idOptionsIn(item: string): string[] {
  return ID_OPTIONS
    .map(({ label, pattern }) => ({ label, index: item.search(pattern) }))
    .filter(({ index }) => index >= 0)
    .sort((a, b) => a.index - b.index)
    .map(({ label }) => label);
}

/**
 * True when the item is only about photo-ID alternatives — after removing
 * the ID names and filler words nothing meaningful is left. This keeps
 * items like "Admit card and Aadhaar copy" untouched.
 */
function isIdOnlyItem(item: string, options: string[]): boolean {
  if (!options.length && !GENERIC_ID_PATTERN.test(item)) return false;
  let rest = item;
  for (const { pattern } of ID_OPTIONS) rest = rest.replace(new RegExp(pattern.source, "gi"), " ");
  rest = rest.replace(ID_FILLER, " ").replace(/[^a-z]/gi, " ").trim();
  return rest.length === 0;
}

function dedupeKey(item: string): string {
  return item.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function normalizeDocuments(value: unknown): string[] {
  const raw: string[] = Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : typeof value === "string"
      ? value.split(",")
      : [];

  const items = raw.map((item) => item.trim()).filter(Boolean);

  const idOptions: string[] = [];
  let idItemCount = 0;
  let firstIdIndex = -1;
  const kept: (string | null)[] = [];

  for (const item of items) {
    const options = idOptionsIn(item);
    if (isIdOnlyItem(item, options)) {
      if (firstIdIndex === -1) firstIdIndex = kept.length;
      idItemCount += 1;
      for (const option of options) {
        if (!idOptions.includes(option)) idOptions.push(option);
      }
      kept.push(null); // placeholder, replaced by the merged item below
    } else {
      kept.push(item);
    }
  }

  if (idItemCount > 0) {
    let merged: string;
    if (idOptions.length >= 2) {
      merged = `One original photo ID (${idOptions.join(" or ")})`;
    } else if (idOptions.length === 1) {
      merged = idItemCount > 1 || GENERIC_ID_PATTERN.test(items.join(" "))
        ? `Original photo ID: ${idOptions[0]}`
        : idOptions[0];
      // A single bare mention (just "Aadhaar Card") keeps its own wording.
      const onlyItem = items.find((item) => isIdOnlyItem(item, idOptionsIn(item)));
      if (idItemCount === 1 && onlyItem && !GENERIC_ID_PATTERN.test(onlyItem)) {
        merged = onlyItem;
      }
    } else {
      merged = "One original photo ID";
    }
    kept[firstIdIndex] = merged;
  }

  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const item of kept) {
    if (!item) continue;
    const key = dedupeKey(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  // The admit card is always required and always first. Extraction
  // sometimes omits it (it IS the card being read) or buries it mid-list.
  const admitIndex = deduped.findIndex((item) => ADMIT_CARD_PATTERN.test(item));
  const result = admitIndex === -1
    ? ["Admit Card / Hall Ticket", ...deduped]
    : [
        deduped[admitIndex],
        ...deduped.filter(
          (item, index) => index !== admitIndex && !ADMIT_CARD_PATTERN.test(item),
        ),
      ];
  return result.slice(0, 12);
}
