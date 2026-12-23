export type EntryIllustrationName =
  | "ill-folder"
  | "ill-bag"
  | "ill-checklist"
  | "ill-bell"
  | "ill-pin";

interface EntryIllustrationProps {
  name: EntryIllustrationName;
  label: string;
  className?: string;
}

export function EntryIllustration({
  name,
  label,
  className = "",
}: EntryIllustrationProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 260 200"
      role="img"
      aria-label={label}
      focusable="false"
    >
      <use href={`/entry-illustrations.svg#${name}`} />
    </svg>
  );
}

interface BrandMarkProps {
  className?: string;
}

export function BrandMark({ className = "" }: BrandMarkProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 64 64"
      role="img"
      aria-label="Examora logo"
      focusable="false"
    >
      <use href="/entry-illustrations.svg#logo" />
    </svg>
  );
}
