"use client";

import dynamic from "next/dynamic";
import { useAuth } from "@/context/AuthContext";

const AuthModal = dynamic(
  () => import("@/components/auth/AuthModal").then((m) => m.AuthModal),
  { ssr: false }
);
const ProfileSetupModal = dynamic(
  () => import("@/components/auth/ProfileSetupModal").then((m) => m.ProfileSetupModal),
  { ssr: false }
);

export function AuthModalsHost() {
  const { isAuthModalOpen, isProfileModalOpen } = useAuth();

  return (
    <>
      {isAuthModalOpen && <AuthModal />}
      {isProfileModalOpen && <ProfileSetupModal />}
    </>
  );
}
