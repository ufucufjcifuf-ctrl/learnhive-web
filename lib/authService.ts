import { auth, googleProvider } from "@/lib/firebase";
import {
  signInWithPopup,
  signOut as fbSignOut,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
} from "firebase/auth";
import { apiFetch, ApiError, getWebDeviceId } from "@/lib/apiClient";
import { UserProfile } from "@/types";

export type { UserProfile };

const PROFILE_CACHE_KEY = "mcqhub_user_profile";
const LAST_USER_SYNC_KEY = "learnhive_last_user_sync_at";
const LAST_SYNCED_UID_KEY = "learnhive_last_synced_uid";
const USER_SYNC_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

const inflightSync = new Map<string, Promise<UserProfile | null>>();
let pendingManualAuthPromise: Promise<unknown> | null = null;

export function getPendingManualAuth(): Promise<unknown> | null {
  return pendingManualAuthPromise;
}

export function clearCachedUserProfile(): void {
  if (typeof window !== "undefined") {
    localStorage.removeItem(PROFILE_CACHE_KEY);
    localStorage.removeItem(LAST_USER_SYNC_KEY);
    localStorage.removeItem(LAST_SYNCED_UID_KEY);
  }
}

export function getCachedUserProfile(): UserProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(PROFILE_CACHE_KEY);
    return raw ? (JSON.parse(raw) as UserProfile) : null;
  } catch {
    return null;
  }
}

function saveSyncedUserCache(user: UserProfile): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(user));
    localStorage.setItem(LAST_USER_SYNC_KEY, String(Date.now()));
    localStorage.setItem(LAST_SYNCED_UID_KEY, user.uid);
  } catch {
    // Ignore storage quota errors
  }
}

export async function syncUserWithBackend(extra?: {
  name?: string;
  username?: string;
  photoUrl?: string | null;
}): Promise<{ user: UserProfile | null; error: string | null }> {
  const fbUser = auth.currentUser;
  if (!fbUser) return { user: null, error: null };

  try {
    const token = await fbUser.getIdToken();
    const res = await apiFetch<{ success: boolean; user: UserProfile }>("/api/user/sync", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: {
        name: extra?.name || fbUser.displayName || "",
        username: extra?.username || "",
        photoUrl: extra?.photoUrl ?? fbUser.photoURL ?? null,
        deviceId: getWebDeviceId(),
      },
    });

    if (res.user) {
      saveSyncedUserCache(res.user);
    }
    return { user: res.user, error: null };
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) {
      await fbSignOut(auth);
      clearCachedUserProfile();
      return { user: null, error: err.message };
    }
    return { user: null, error: err instanceof Error ? err.message : "Sync failed" };
  }
}

export async function fetchUserProfile(uid: string, force = false): Promise<UserProfile | null> {
  if (pendingManualAuthPromise) {
    await pendingManualAuthPromise.catch(() => {});
  }

  const fbUser = auth.currentUser;
  if (!fbUser || fbUser.uid !== uid) return null;

  if (!force && typeof window !== "undefined") {
    const cached = getCachedUserProfile();
    const lastSyncAt = Number(localStorage.getItem(LAST_USER_SYNC_KEY) || "0");
    const lastUid = localStorage.getItem(LAST_SYNCED_UID_KEY);
    if (
      cached &&
      cached.uid === uid &&
      lastUid === uid &&
      Number.isFinite(lastSyncAt) &&
      Date.now() - lastSyncAt < USER_SYNC_TTL_MS
    ) {
      return cached;
    }
  }

  const syncKey = force ? `${uid}__force` : uid;
  const existingPromise = inflightSync.get(syncKey);
  if (existingPromise) return existingPromise;

  const promise = syncUserWithBackend()
    .then((r) => r.user ?? getCachedUserProfile())
    .finally(() => {
      inflightSync.delete(syncKey);
    });

  inflightSync.set(syncKey, promise);
  return promise;
}

export async function signInWithGoogle(): Promise<{ user: UserProfile | null; error: string | null }> {
  const run = async () => {
    try {
      const result = await signInWithPopup(auth, googleProvider);
      return await syncUserWithBackend({
        name: result.user.displayName || "Student",
        photoUrl: result.user.photoURL,
      });
    } catch (error: unknown) {
      const err = error as { code?: string; message?: string };
      if (err.code === "auth/unauthorized-domain") {
        return {
          user: null,
          error: "Firebase Console-এ ডোমেইনটি Authorized Domain হিসেবে যোগ করতে হবে।",
        };
      }
      return { user: null, error: err.message || "Google লগইন ব্যর্থ হয়েছে।" };
    }
  };

  pendingManualAuthPromise = run();
  try {
    return await (pendingManualAuthPromise as Promise<{ user: UserProfile | null; error: string | null }>);
  } finally {
    pendingManualAuthPromise = null;
  }
}

export async function signUpWithEmail(
  name: string,
  email: string,
  pass: string,
  username?: string
): Promise<{ user: UserProfile | null; error: string | null }> {
  const run = async () => {
    try {
      const res = await createUserWithEmailAndPassword(auth, email.trim(), pass);
      await updateProfile(res.user, { displayName: name.trim() });

      return await syncUserWithBackend({
        name: name.trim(),
        username: (username || email.split("@")[0]).trim().toLowerCase(),
      });
    } catch (err: unknown) {
      const e = err as { code?: string };
      let msg = "সাইন-আপ ব্যর্থ হয়েছে।";
      if (e.code === "auth/email-already-in-use") msg = "এই ইমেইল দিয়ে ইতিমধ্যে অ্যাকাউন্ট খোলা আছে।";
      else if (e.code === "auth/weak-password") msg = "পাসওয়ার্ড অন্তত ৬ অক্ষরের হতে হবে।";
      return { user: null, error: msg };
    }
  };

  pendingManualAuthPromise = run();
  try {
    return await (pendingManualAuthPromise as Promise<{ user: UserProfile | null; error: string | null }>);
  } finally {
    pendingManualAuthPromise = null;
  }
}

export async function signInWithEmail(
  identifier: string,
  pass: string
): Promise<{ user: UserProfile | null; error: string | null }> {
  const run = async () => {
    try {
      let loginEmail = identifier.trim().toLowerCase();

      if (!loginEmail.includes("@")) {
        const resolved = await apiFetch<{ success: boolean; email: string }>("/api/user/resolve-login", {
          method: "POST",
          body: { identifier: loginEmail },
        });
        loginEmail = resolved.email;
      }

      await signInWithEmailAndPassword(auth, loginEmail, pass);
      return await syncUserWithBackend();
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        return { user: null, error: err.message };
      }
      return { user: null, error: "ভুল ইউজারনেম/ইমেইল অথবা পাসওয়ার্ড প্রদান করেছেন!" };
    }
  };

  pendingManualAuthPromise = run();
  try {
    return await (pendingManualAuthPromise as Promise<{ user: UserProfile | null; error: string | null }>);
  } finally {
    pendingManualAuthPromise = null;
  }
}

export async function resetPasswordEmail(
  email: string
): Promise<{ success: boolean; error: string | null }> {
  try {
    await sendPasswordResetEmail(auth, email.trim());
    return { success: true, error: null };
  } catch {
    return { success: false, error: "ইমেইলটি সঠিক নয় অথবা অ্যাকাউন্ট নেই।" };
  }
}

export async function signOutUser(): Promise<void> {
  await fbSignOut(auth);
  clearCachedUserProfile();
}