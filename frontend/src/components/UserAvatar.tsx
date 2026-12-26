import { useCallback, useEffect, useState } from "react";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "../services/firebase";
import avatarButterfly from "../assets/brand/avatars/avatar-butterfly.webp";
import avatarPanda from "../assets/brand/avatars/avatar-panda.webp";
import avatarChilli from "../assets/brand/avatars/avatar-chilli.webp";
import avatarCat from "../assets/brand/avatars/avatar-cat.webp";

/**
 * Generic clay avatars only — no human likeness, so nobody is assigned
 * a gendered (or any) person by default. Users pick their own in Profile.
 */
export const AVATAR_OPTIONS = [
  { id: "butterfly", label: "Butterfly", src: avatarButterfly },
  { id: "panda", label: "Panda", src: avatarPanda },
  { id: "chilli", label: "Chilli", src: avatarChilli },
  { id: "cat", label: "Cat", src: avatarCat },
] as const;

export type AvatarId = (typeof AVATAR_OPTIONS)[number]["id"];

const AVATAR_CHANGED_EVENT = "examora:avatar-changed";

export function isAvatarId(value: unknown): value is AvatarId {
  return AVATAR_OPTIONS.some((option) => option.id === value);
}

/** Stable per-user default: same uid always lands on the same avatar. */
export function defaultAvatarId(uid: string): AvatarId {
  let hash = 0;
  for (let index = 0; index < uid.length; index += 1) {
    hash = (hash * 31 + uid.charCodeAt(index)) >>> 0;
  }
  return AVATAR_OPTIONS[hash % AVATAR_OPTIONS.length].id;
}

function cacheKey(uid: string): string {
  return `examora:avatar:${uid}`;
}

function readCachedAvatarId(uid: string): AvatarId | null {
  try {
    const cached = window.localStorage.getItem(cacheKey(uid));
    return isAvatarId(cached) ? cached : null;
  } catch {
    return null;
  }
}

function cacheAvatarId(uid: string, avatarId: AvatarId): void {
  try {
    window.localStorage.setItem(cacheKey(uid), avatarId);
  } catch {
    // Cache is best-effort; Firestore is the durable copy.
  }
  window.dispatchEvent(
    new CustomEvent(AVATAR_CHANGED_EVENT, { detail: { uid, avatarId } })
  );
}

export function avatarOption(avatarId: AvatarId) {
  return (
    AVATAR_OPTIONS.find((option) => option.id === avatarId) ??
    AVATAR_OPTIONS[0]
  );
}

/**
 * Resolves the avatar to show for a user: their chosen avatarId from
 * Firestore (wins over the local cache), else the local cache, else a
 * deterministic generic default from the uid hash.
 */
export function useUserAvatar(user: { uid: string } | null | undefined) {
  const uid = user?.uid;
  const [avatarId, setAvatarId] = useState<AvatarId>(() =>
    uid ? readCachedAvatarId(uid) ?? defaultAvatarId(uid) : AVATAR_OPTIONS[0].id
  );

  useEffect(() => {
    if (!uid) return undefined;
    let active = true;
    setAvatarId(readCachedAvatarId(uid) ?? defaultAvatarId(uid));

    getDoc(doc(db, "users", uid))
      .then((snapshot) => {
        if (!active || !snapshot.exists()) return;
        const stored = snapshot.data()?.avatarId;
        if (isAvatarId(stored)) {
          setAvatarId(stored);
          cacheAvatarId(uid, stored);
        }
      })
      .catch((cause: unknown) => {
        console.error("Failed to load avatar choice:", cause);
      });

    const handleChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ uid: string; avatarId: AvatarId }>)
        .detail;
      if (detail?.uid === uid && isAvatarId(detail.avatarId)) {
        setAvatarId(detail.avatarId);
      }
    };
    const handleFocus = () => {
      const cached = readCachedAvatarId(uid);
      if (cached) setAvatarId(cached);
    };
    window.addEventListener(AVATAR_CHANGED_EVENT, handleChanged);
    window.addEventListener("focus", handleFocus);
    return () => {
      active = false;
      window.removeEventListener(AVATAR_CHANGED_EVENT, handleChanged);
      window.removeEventListener("focus", handleFocus);
    };
  }, [uid]);

  const chooseAvatar = useCallback(
    async (next: AvatarId) => {
      if (!uid) return;
      setAvatarId(next);
      cacheAvatarId(uid, next);
      await setDoc(doc(db, "users", uid), { avatarId: next }, { merge: true });
    },
    [uid]
  );

  return { avatarId, avatar: avatarOption(avatarId), chooseAvatar };
}

export default function UserAvatar({
  user,
  initials,
  className = "",
  label,
}: {
  user: { uid: string } | null | undefined;
  initials?: string;
  className?: string;
  label?: string;
}) {
  const { avatar } = useUserAvatar(user);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = failedSrc !== avatar.src;

  return (
    <div
      className={`examora-avatar ${className}`.trim()}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {showImage ? (
        <img
          className="examora-avatar__img"
          src={avatar.src}
          alt=""
          onError={() => setFailedSrc(avatar.src)}
        />
      ) : (
        initials || "E"
      )}
    </div>
  );
}
