import type { Metadata } from "next";
import Editor from "@/components/editor/Editor";
import { loadDoc } from "@/lib/doc";

export const metadata: Metadata = {
  title: "Artifacts, editor",
  robots: { index: false, follow: false },
};

// Anyone can open this page and play with a draft in their own browser. Publishing needs
// a GitHub key with write access, which only the owner has.
export default async function Page() {
  return <Editor published={await loadDoc()} />;
}
