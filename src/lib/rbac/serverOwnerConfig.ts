/**
 * Server-Only Break-Glass Owner Configuration
 *
 * NEVER import this module in client/browser components.
 * Uses server-side `SRC_BREAKGLASS_OWNER_EMAILS` (comma-separated) rather than
 * any NEXT_PUBLIC_ environment variable so privileged owner identities are not
 * bundled into public client JavaScript.
 */

const EMERGENCY_DEFAULT_RECOVERY_EMAILS = [
  "harshshende0718@gmail.com",
  "studentrepresentcouncil@jdcoem.ac.in",
];

export function getBreakGlassOwnerEmails(): string[] {
  if (typeof window !== "undefined") {
    throw new Error("serverOwnerConfig cannot be accessed in browser context");
  }
  const raw = process.env.SRC_BREAKGLASS_OWNER_EMAILS || "";
  const configured = raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  if (configured.length > 0) {
    return Array.from(new Set(configured));
  }
  return EMERGENCY_DEFAULT_RECOVERY_EMAILS;
}

export function isServerBreakGlassOwnerEmail(email?: string | null): boolean {
  if (!email) return false;
  const clean = email.trim().toLowerCase();
  return getBreakGlassOwnerEmails().includes(clean);
}
