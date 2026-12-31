import type { Metadata } from "next";
import { HistoryView } from "@/features/history/HistoryView";
import { id } from "@/lib/i18n/id";

export const metadata: Metadata = {
  title: id.nav.history,
  description: id.history.subtitle,
};

export default function HistoryPage() {
  return (
    <div className="mx-auto max-w-[1040px] px-4 py-10 sm:px-6 sm:py-14">
      <HistoryView />
    </div>
  );
}
