import type { Metadata } from "next";
import { ExploreScreen } from "@/features/explore/components/explore-screen";

export const metadata: Metadata = { title: "Explore" };

export default function ExplorePage() {
  return <ExploreScreen />;
}
