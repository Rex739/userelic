import type { Metadata } from "next";
import { WelcomeScreen } from "@/features/auth/components/welcome-screen";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return <WelcomeScreen />;
}
