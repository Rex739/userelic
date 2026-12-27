const key = (userId: string) => `userelic-guide-seen:${userId}`;

/** Remembered in this browser only, for each user. Without storage the guide counts as seen, so it can never nag. */
export function hasSeenGuide(userId: string): boolean {
  try {
    return localStorage.getItem(key(userId)) !== null;
  } catch {
    return true;
  }
}

export function markGuideSeen(userId: string): void {
  try {
    localStorage.setItem(key(userId), "1");
  } catch {
    // Storage is blocked or full. hasSeenGuide decides what that means.
  }
}
