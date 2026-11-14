import type { Metadata } from "next";
import { RoutinesPage } from "@/features/agent";

export const metadata: Metadata = { title: "Tác vụ tự động" };

export default function Page() {
  return <RoutinesPage />;
}
