export type OnboardingAnimationName = "folder" | "bag" | "checklist";

interface OnboardingAnimationProps {
  name: OnboardingAnimationName;
  label: string;
  className?: string;
}

function FolderAnimation() {
  return (
    <svg viewBox="0 0 320 252" aria-hidden="true">
      <ellipse cx="160" cy="234" rx="112" ry="11" fill="#f3e6cd" />
      <g stroke="#4a2c14" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
        <path className="ob-twinkle" d="M52 29l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" fill="#e39a2d" />
        <path className="ob-twinkle d2" d="M262 39s-11-7.4-11-13.4a6.3 6.3 0 0 1 11-4.3 6.3 6.3 0 0 1 11 4.3C273 31.6 262 39 262 39z" fill="#e58a6d" />
        <path className="ob-twinkle d2" d="M292 107l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" fill="#e39a2d" />
        <path d="M72 138V112a9 9 0 0 1 9-9h38l11 13h82a9 9 0 0 1 9 9v13" fill="#eec27e" />
        <g className="ob-card">
          <g transform="rotate(3 160 108)">
            <rect x="112" y="42" width="96" height="124" rx="10" fill="#fff8ea" />
            <path d="M130 64h58M130 78h40" stroke="#d9c6a4" fill="none" />
            <circle cx="146" cy="104" r="3.4" fill="#4a2c14" stroke="none" />
            <circle cx="174" cy="104" r="3.4" fill="#4a2c14" stroke="none" />
            <path d="M150 118q10 9 20 0" fill="none" />
            <ellipse cx="133" cy="115" rx="8" ry="5" fill="#f3b18c" stroke="none" />
            <ellipse cx="187" cy="115" rx="8" ry="5" fill="#f3b18c" stroke="none" />
          </g>
        </g>
        <path d="M58 146a11 11 0 0 1 11-11h158a11 11 0 0 1 11 11l-7 72a11 11 0 0 1-11 10H76a11 11 0 0 1-11-10l-7-72z" fill="#f6cd8d" />
        <rect x="128" y="178" width="48" height="34" rx="7" fill="#fff8ea" />
        <path d="M152 202s-10-6.7-10-12.4a5.8 5.8 0 0 1 10-4 5.8 5.8 0 0 1 10 4c0 5.7-10 12.4-10 12.4z" fill="#e58a6d" />
        <circle cx="60" cy="128" r="31" fill="#fff8ea" />
        <g className="ob-hand">
          <circle cx="60" cy="128" r="23" fill="none" stroke="none" />
          <path d="M60 128V110M60 128l11 7" fill="none" />
        </g>
        <circle cx="60" cy="128" r="3" fill="#4a2c14" stroke="none" />
        <g className="ob-pin">
          <path d="M262 122s-20-17.6-20-32.6a20 20 0 0 1 40 0C282 104.4 262 122 262 122z" fill="#f0a37e" />
          <circle cx="262" cy="89" r="8" fill="#fff8ea" />
        </g>
        <g transform="rotate(5 246 186)">
          <rect x="218" y="150" width="56" height="72" rx="8" fill="#fff8ea" />
          <rect x="236" y="141" width="20" height="15" rx="5" fill="#e39a2d" />
          <path className="ob-tick" d="M230 176l4.5 4.5 8-9" fill="none" stroke="#5c7a52" strokeWidth="3.6" />
          <path d="M248 176h16" stroke="#d9c6a4" fill="none" />
          <path className="ob-tick t2" d="M230 198l4.5 4.5 8-9" fill="none" stroke="#5c7a52" strokeWidth="3.6" />
          <path d="M248 198h16" stroke="#d9c6a4" fill="none" />
        </g>
      </g>
    </svg>
  );
}

function BagAnimation() {
  return (
    <svg viewBox="0 0 320 252" aria-hidden="true">
      <ellipse cx="164" cy="238" rx="104" ry="11" fill="#f3e6cd" />
      <g stroke="#4a2c14" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
        <path className="ob-twinkle d2" d="M52 61s-11-7.4-11-13.4a6.3 6.3 0 0 1 11-4.3 6.3 6.3 0 0 1 11 4.3C63 53.6 52 61 52 61z" fill="#e58a6d" />
        <path className="ob-twinkle" d="M112 23l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" fill="#e39a2d" />
        <g className="ob-bob">
          <path d="M104 132l-12-58 17-7 15 56" fill="#f6cd8d" />
          <path d="M92 74l17-7-6 15z" fill="#4a2c14" />
        </g>
        <g className="ob-bob d3">
          <rect x="216" y="70" width="30" height="62" rx="10" fill="#dce8dd" />
          <rect x="223" y="56" width="16" height="16" rx="4" fill="#e39a2d" />
          <path d="M216 102h30" fill="none" stroke="#a9c2ab" />
        </g>
        <g className="ob-bob d2">
          <rect x="132" y="66" width="72" height="66" rx="10" fill="#fff8ea" />
          <circle cx="156" cy="94" r="3.4" fill="#4a2c14" stroke="none" />
          <circle cx="180" cy="94" r="3.4" fill="#4a2c14" stroke="none" />
          <path d="M160 107q8 7.5 16 0" fill="none" />
          <ellipse cx="145" cy="104" rx="7.5" ry="4.6" fill="#f3b18c" stroke="none" />
          <ellipse cx="191" cy="104" rx="7.5" ry="4.6" fill="#f3b18c" stroke="none" />
        </g>
        <path d="M84 132h172l-9 88a13 13 0 0 1-13 12H106a13 13 0 0 1-13-12l-9-88z" fill="#eec27e" />
        <path d="M128 132v-7a42 36 0 0 1 84 0v7" fill="none" />
        <path d="M128 132v40a42 36 0 0 0 84 0v-40" fill="none" strokeDasharray="1 10" strokeWidth="4.4" />
        <g transform="rotate(4 222 186)">
          <rect x="200" y="158" width="44" height="56" rx="7" fill="#fff8ea" />
          <path className="ob-tick" d="M211 178l4 4 7.5-8.5" fill="none" stroke="#5c7a52" strokeWidth="3.4" />
          <path className="ob-tick t2" d="M211 196l4 4 7.5-8.5" fill="none" stroke="#5c7a52" strokeWidth="3.4" />
        </g>
        <circle cx="112" cy="188" r="18" fill="#fff8ea" />
        <g className="ob-hand">
          <circle cx="112" cy="188" r="13" fill="none" stroke="none" />
          <path d="M112 188V177M112 188l7 5" fill="none" strokeWidth="3" />
        </g>
        <path className="ob-route" d="M34 204C78 128 150 158 202 104c18-19 34-32 48-42" fill="none" stroke="#c8a878" strokeWidth="5" strokeDasharray="0.1 11" />
        <circle cx="34" cy="204" r="8" fill="#fff8ea" />
        <circle className="ob-pulse" cx="264" cy="46" r="24" fill="none" stroke="#dd6526" strokeWidth="3" />
        <g className="ob-pin">
          <path d="M264 82s-21-18.5-21-34.3a21 21 0 0 1 42 0C285 63.5 264 82 264 82z" fill="#f0a37e" />
          <circle cx="264" cy="47" r="8.5" fill="#fff8ea" />
        </g>
      </g>
    </svg>
  );
}

function ChecklistAnimation() {
  return (
    <svg viewBox="0 0 320 252" aria-hidden="true">
      <ellipse cx="160" cy="238" rx="112" ry="11" fill="#f3e6cd" />
      <g stroke="#4a2c14" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
        <path className="ob-twinkle d2" d="M282 53s-11-7.4-11-13.4a6.3 6.3 0 0 1 11-4.3 6.3 6.3 0 0 1 11 4.3C293 45.6 282 53 282 53z" fill="#e58a6d" />
        <path className="ob-twinkle" d="M36 25l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" fill="#e39a2d" />
        <g className="ob-wiggle">
          <path d="M56 140l-10-62 17-5 12 60" fill="#f6cd8d" />
          <path d="M46 78l17-5-5 15z" fill="#4a2c14" />
          <path d="M84 136l-3-62 18-3 5 60" fill="#f0a37e" />
          <path d="M81 74l18-3-7 14z" fill="#4a2c14" />
        </g>
        <path d="M38 142h76l-7 74a11 11 0 0 1-11 10H56a11 11 0 0 1-11-10l-7-74z" fill="#eec27e" />
        <path d="M76 166l3.4 8.6 8.6 3.4-8.6 3.4L76 190l-3.4-8.6-8.6-3.4 8.6-3.4L76 166z" fill="#fff8ea" />
        <rect x="136" y="34" width="118" height="158" rx="13" fill="#fff8ea" />
        <rect x="172" y="20" width="46" height="25" rx="9" fill="#e39a2d" />
        <path className="ob-tick" d="M156 78l6 6 11-12" fill="none" stroke="#5c7a52" strokeWidth="4" />
        <path d="M184 78h48" stroke="#d9c6a4" fill="none" />
        <path className="ob-tick t2" d="M156 112l6 6 11-12" fill="none" stroke="#5c7a52" strokeWidth="4" />
        <path d="M184 112h48" stroke="#d9c6a4" fill="none" />
        <path className="ob-tick t3" d="M156 146l6 6 11-12" fill="none" stroke="#5c7a52" strokeWidth="4" />
        <path d="M184 146h34" stroke="#d9c6a4" fill="none" />
        <g>
          <rect x="92" y="168" width="76" height="62" rx="9" fill="#fff8ea" />
          <path d="M92 188h76M108 160v14M152 160v14" fill="none" />
          <circle cx="110" cy="204" r="4.4" fill="#d9c6a4" stroke="none" />
          <circle className="ob-date" cx="130" cy="204" r="7" fill="#e39a2d" stroke="none" />
          <circle cx="150" cy="204" r="4.4" fill="#d9c6a4" stroke="none" />
          <circle cx="110" cy="218" r="4.4" fill="#d9c6a4" stroke="none" />
          <circle cx="130" cy="218" r="4.4" fill="#d9c6a4" stroke="none" />
        </g>
        <g className="ob-badge">
          <circle cx="256" cy="196" r="30" fill="#5c7a52" />
          <path d="M242 196l10 10 19-21" fill="none" stroke="#fdf6e9" strokeWidth="5.5" />
        </g>
      </g>
    </svg>
  );
}

export function OnboardingAnimation({
  name,
  label,
  className = "",
}: OnboardingAnimationProps) {
  const animation = name === "folder"
    ? <FolderAnimation />
    : name === "bag"
      ? <BagAnimation />
      : <ChecklistAnimation />;

  return (
    <div
      className={`examora-onboarding__animation${className ? ` ${className}` : ""}`}
      role="img"
      aria-label={label}
    >
      {animation}
    </div>
  );
}
