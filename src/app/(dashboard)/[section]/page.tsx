import { notFound } from "next/navigation";
import { AppHeader } from "@/features/app-shell/components/app-header";
import { navigation } from "@/features/app-shell/navigation";

export default async function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  const item = navigation.find(({ href }) => href === `/${section}` && href !== "/overview");
  if (!item) notFound();
  return <><AppHeader title={item.label} /><main className="section-placeholder"><p className="overview-kicker">USERELIC</p><h2>{item.label}</h2><p>This section is coming soon.</p></main></>;
}
