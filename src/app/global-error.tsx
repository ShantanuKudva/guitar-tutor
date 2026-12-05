"use client"; // Error boundaries must be Client Components.

import { useEffect } from "react";
import "./globals.css";

// Replaces the root layout, so it brings its own <html>, <body>, styles and theme.
// Same key names as the layout's theme script and ThemeSwitcher.
const themeScript = `(function(){var d=document.documentElement;try{var t=localStorage.getItem("gt-theme");if(t==="rosewood"||t==="practice"||t==="night")d.setAttribute("data-gt",t);var m=localStorage.getItem("gt-mode");if(m!=="light"&&m!=="dark")m=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";d.setAttribute("data-mode",m)}catch(e){}})()`;

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;
    console.error("[app] root layout failed", digest ? `digest ${digest}` : "", error);
  }, [error]);

  return (
    <html lang="en" data-gt="rosewood" data-mode="light" suppressHydrationWarning>
      <head>
        <title>Something went wrong · Guitar Tutor</title>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="bg-background text-foreground grid min-h-screen place-items-center p-4 font-sans antialiased">
        <main className="border-border grid max-w-md justify-items-center gap-4 rounded-xl border border-dashed p-8 text-center">
          <h1 className="text-xl font-bold tracking-tight">Something went wrong on our side</h1>
          <p className="text-muted-foreground text-sm">Guitar Tutor didn&apos;t load. Try again, or go back to your Library.</p>
          <div className="flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => retry()}
              className="bg-primary text-primary-foreground h-9 rounded-md px-4 text-sm font-medium"
            >
              Try again
            </button>
            {/* A full reload: the root layout is what failed, so client navigation can't be trusted. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" className="border-border h-9 content-center rounded-md border px-4 text-sm font-medium">
              Back to Library
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
