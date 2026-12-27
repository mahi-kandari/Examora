// Display guard for fragmented instructions.
//
// Board cards print one instruction as a sentence plus a comma list
// ("carry only a blue pen, pencil, eraser, scale, ..."); older stored
// exams may hold that list as separate one-word items. Merge fragments
// back into the previous complete instruction so existing exams read
// cleanly without re-upload. Mirrors backend normalize_instructions.

const VERBS = new Set([
  "must", "carry", "bring", "wear", "report", "reach", "arrive",
  "do", "not", "allowed", "permitted", "prohibited", "keep",
  "ensure", "check", "show", "produce", "enter", "leave",
  "switch", "avoid", "follow", "use", "write", "fill", "sign",
]);

const PRIORITY =
  /gate|report|reach|arrive|admit card|identity|document|uniform|prohibited|not permitted|not allowed/i;

function isFragment(item: string): boolean {
  const words = item.match(/[A-Za-z']+/g) ?? [];
  if (words.length === 0) return true;
  const first = item.replace(/^[-•*]\s*/, "").split(/\s+/)[0] ?? "";
  const lowercaseStart = /^[a-z]/.test(first);
  const hasVerb = words.some((word) => VERBS.has(word.toLowerCase()));
  if (lowercaseStart && !hasVerb) return true;
  if (words.length < 4 && !hasVerb) return true;
  return false;
}

export function normalizeInstructions(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : typeof value === "string"
      ? value.split(/\n|;/).map((item) => item.trim()).filter(Boolean)
      : [];
  const merged: string[] = [];
  for (const item of raw) {
    const cleaned = item.replace(/\s+/g, " ").trim().replace(/^[-•*]\s*/, "");
    if (!cleaned) continue;
    if (merged.length > 0 && isFragment(cleaned)) {
      const fragment = cleaned.replace(/\.+$/, "");
      const previous = merged[merged.length - 1].replace(/\.+$/, "");
      merged[merged.length - 1] = /^(and|or|with|in|on|at|to|for)\b/i.test(fragment)
        ? `${previous} ${fragment}.`
        : `${previous}, ${fragment}.`;
    } else {
      merged.push(cleaned);
    }
  }
  const seen = new Set<string>();
  const deduped = merged.filter((item) => {
    const key = item.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (deduped.length <= 8) return deduped;
  const keep = new Set<number>();
  deduped.forEach((item, index) => {
    if (keep.size < 8 && PRIORITY.test(item)) keep.add(index);
  });
  for (let index = 0; index < deduped.length && keep.size < 8; index += 1) {
    keep.add(index);
  }
  return deduped.filter((_, index) => keep.has(index)).slice(0, 8);
}
