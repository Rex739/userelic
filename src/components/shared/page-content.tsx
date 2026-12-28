import type { ReactNode } from "react";
import { AppHeader } from "@/features/app-shell/components/app-header";
import { WalletNotice } from "@/features/wallet/components/wallet-notice";

/** The frame of every dashboard page: header bar, heading and content. */
export function PageContent({ title, heading, description, children }: { title: string; heading?: string; description?: string; children: ReactNode }) {
  return (
    <>
      <AppHeader title={title} />
      <main className="overview-content">
        {heading && <section className="overview-intro">
          <h2>{heading}<span>.</span></h2>
          {description && <p className="overview-subtitle">{description}</p>}
        </section>}
        <WalletNotice />
        {children}
      </main>
    </>
  );
}
