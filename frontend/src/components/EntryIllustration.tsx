import examoraLogo from "../assets/brand/examora-logo-black.webp";

export type EntryIllustrationName =
  | "ill-folder"
  | "ill-bag"
  | "ill-checklist"
  | "ill-bell"
  | "ill-pin";

const illustrationUrls: Record<EntryIllustrationName, string> = {
  "ill-folder": "/design-assets/illustrations/folder.svg",
  "ill-bag": "/design-assets/illustrations/bag.svg",
  "ill-checklist": "/design-assets/illustrations/checklist.svg",
  "ill-bell": "/design-assets/illustrations/bell.svg",
  "ill-pin": "/design-assets/illustrations/pin.svg",
};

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
    <img
      className={className}
      src={illustrationUrls[name]}
      alt={label}
    />
  );
}

interface BrandMarkProps {
  className?: string;
}

export function BrandMark({ className = "" }: BrandMarkProps) {
  return (
    <img
      className={className}
      src={examoraLogo}
      alt="Examora logo"
    />
  );
}
