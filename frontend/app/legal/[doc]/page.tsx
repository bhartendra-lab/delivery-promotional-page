import fs from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * /legal/studio-terms and /legal/extension-terms: the Terms people agree to,
 * rendered from content/legal/*.md at BUILD time (static HTML, no client JS),
 * so the Cloudflare/OpenNext deploy serves them as plain pages. Any other
 * `doc` is a 404 (dynamicParams = false).
 *
 * The wording lives in the Markdown files only, and each released version is
 * also kept in the backend (backend/legal/<doc>/<version>.md) with its hash.
 * Never edit a released version's text: a new wording is a new version.
 */

const DOCS = {
  "studio-terms": {
    file: "studio-terms.md",
    title: "Vyavasth Studio Terms of Service and Data Processing Agreement",
    description: "The terms between Vyavasth and the photography studios that use it, including the Data Processing Terms.",
  },
  "extension-terms": {
    file: "extension-terms.md",
    title: "Vyavasth Gallery Extension Terms",
    description: "The terms that apply when a Client pays Vyavasth to keep a photo gallery online for longer.",
  },
} as const;

type DocKey = keyof typeof DOCS;

export const dynamicParams = false;

export function generateStaticParams() {
  return Object.keys(DOCS).map((doc) => ({ doc }));
}

function docOf(doc: string): (typeof DOCS)[DocKey] | null {
  return Object.prototype.hasOwnProperty.call(DOCS, doc) ? DOCS[doc as DocKey] : null;
}

export async function generateMetadata({ params }: { params: Promise<{ doc: string }> }): Promise<Metadata> {
  const meta = docOf((await params).doc);
  if (!meta) return {};
  return {
    title: `${meta.title} | Vyavasth`,
    description: meta.description,
    // Public legal text: unlike galleries and dashboards, these may be indexed.
    robots: { index: true, follow: true },
  };
}

function readDoc(file: string): string {
  return fs.readFileSync(path.join(process.cwd(), "content", "legal", file), "utf8");
}

const link = "font-medium text-[var(--color-brand-terracotta-deep)] underline underline-offset-2 break-words print:text-black";

const components: Components = {
  h1: ({ children }) => (
    <h1 className="text-2xl font-semibold leading-tight tracking-[-0.01em] text-[var(--color-brand-ink)] sm:text-[30px]">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-10 border-t border-[var(--color-brand-divider)] pt-6 text-lg font-semibold text-[var(--color-brand-ink)] sm:text-xl print:break-after-avoid">
      {children}
    </h2>
  ),
  h3: ({ children }) => <h3 className="mt-6 text-base font-semibold text-[var(--color-brand-ink)] print:break-after-avoid">{children}</h3>,
  p: ({ children }) => <p className="mt-4 text-[15px] leading-relaxed text-[var(--color-brand-body)] print:text-black">{children}</p>,
  ul: ({ children }) => <ul className="mt-4 list-disc space-y-2 pl-6 text-[15px] leading-relaxed text-[var(--color-brand-body)] print:text-black">{children}</ul>,
  ol: ({ children }) => <ol className="mt-4 list-decimal space-y-2 pl-6 text-[15px] leading-relaxed text-[var(--color-brand-body)] print:text-black">{children}</ol>,
  strong: ({ children }) => <strong className="font-semibold text-[var(--color-brand-ink)] print:text-black">{children}</strong>,
  a: ({ href, children }) => {
    const external = typeof href === "string" && /^https?:\/\//.test(href);
    return (
      <a href={href} className={link} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
        {children}
      </a>
    );
  },
  table: ({ children }) => (
    <div className="mt-5 overflow-x-auto rounded-card border border-[var(--color-brand-border)] print:overflow-visible print:border-black">
      <table className="w-full border-collapse text-left text-sm">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-[var(--color-brand-chrome)] print:bg-transparent">{children}</thead>,
  th: ({ children }) => (
    <th className="border-b border-[var(--color-brand-border)] px-3 py-2 font-semibold text-[var(--color-brand-ink)] print:border-black">{children}</th>
  ),
  td: ({ children }) => (
    <td className="border-b border-[var(--color-brand-divider)] px-3 py-2 align-top text-[var(--color-brand-body)] print:border-black print:text-black">
      {children}
    </td>
  ),
  hr: () => <hr className="my-8 border-[var(--color-brand-divider)]" />,
  blockquote: ({ children }: { children?: ReactNode }) => (
    <blockquote className="mt-4 border-l-2 border-[var(--color-brand-border)] pl-4 text-[var(--color-brand-muted)]">{children}</blockquote>
  ),
};

export default async function LegalDocPage({ params }: { params: Promise<{ doc: string }> }) {
  const meta = docOf((await params).doc);
  if (!meta) notFound();
  const markdown = readDoc(meta.file);
  return (
    <main className="min-h-screen bg-[var(--color-brand-bg)] print:bg-white">
      <article className="mx-auto w-full max-w-[72ch] px-5 py-10 sm:py-14 print:max-w-none print:px-0 print:py-0 print:text-[11pt]">
        <Markdown remarkPlugins={[remarkGfm]} components={components}>
          {markdown}
        </Markdown>
        <p className="mt-12 border-t border-[var(--color-brand-divider)] pt-6 text-sm text-[var(--color-brand-muted)] print:hidden">
          Questions about these terms? Write to{" "}
          <a href="mailto:support@vyavasth.in" className={link}>
            support@vyavasth.in
          </a>
          .
        </p>
      </article>
    </main>
  );
}
