import type { ReactNode } from "react";
import { AppHeader } from "@/features/app-shell/components/app-header";
import { ViewOnlyNotice } from "@/features/wallet/components/view-only-notice";

/** The frame of every dashboard page: header bar, heading and content. */
export function PageContent({ title, heading, description, children }: { title: string; heading: string; description?: string; children: ReactNode }) {
  return (
    <>
      <AppHeader title={title} />
      <main className="overview-content">
        <section className="overview-intro">
          <h2>{heading}<span>.</span></h2>
          {description && <p className="overview-subtitle">{description}</p>}
        </section>
        <ViewOnlyNotice />
        {children}
      </main>
    </>
  );
}
