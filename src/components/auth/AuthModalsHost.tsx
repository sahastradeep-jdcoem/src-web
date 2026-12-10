"use client";

import dynamic from "next/dynamic";

const AuthModal = dynamic(
  () => import("@/components/auth/AuthModal").then((m) => m.AuthModal),
  { ssr: false }
);
const ProfileSetupModal = dynamic(
  () => import("@/components/auth/ProfileSetupModal").then((m) => m.ProfileSetupModal),
  { ssr: false }
);

export function AuthModalsHost() {
  return (
    <>
      <AuthModal />
      <ProfileSetupModal />
    </>
  );
}
