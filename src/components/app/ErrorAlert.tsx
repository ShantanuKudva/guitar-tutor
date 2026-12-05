import { RotateCcw, TriangleAlert, WifiOff } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { MESSAGES } from "@/lib/http";

/** Renders `code` spans in a message, e.g. "Run `claude login` in a terminal". */
export function MessageText({ text }: { text: string }) {
  const parts = text.split(/`([^`]+)`/);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <code key={i} className="bg-muted text-foreground rounded px-1 py-0.5 font-mono text-[0.85em]">
            {p}
          </code>
        ) : (
          p
        ),
      )}
    </>
  );
}

/** Messages whose first sentence works as a title on its own. */
const HEADLINED: readonly string[] = [MESSAGES.signIn, MESSAGES.tooLarge, MESSAGES.offline, MESSAGES.rateLimited];

/**
 * Splits a message into an Alert title and description. Known messages lead with their
 * first sentence ("Claude isn't signed in"); anything else goes under `fallbackTitle`.
 */
export function splitHeadline(message: string, fallbackTitle: string): { title: string; message: string } {
  if (HEADLINED.includes(message)) {
    const i = message.indexOf(". ");
    if (i > 0) return { title: message.slice(0, i), message: message.slice(i + 2) };
  }
  return { title: fallbackTitle, message };
}

type ErrorAlertProps = {
  title: ReactNode;
  message: string;
  /** Shows a Retry button when given. */
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  className?: string;
};

/** A failed action: destructive Alert with a plain message and an optional Retry. */
export function ErrorAlert({ title, message, onRetry, retryLabel = "Retry", retrying, className }: ErrorAlertProps) {
  const Icon = message === MESSAGES.offline || title === "You're offline" ? WifiOff : TriangleAlert;
  return (
    <Alert variant="destructive" className={className}>
      <Icon aria-hidden />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="[&_p:not(:last-child)]:mb-0">
        <p>
          <MessageText text={message} />
        </p>
        {onRetry && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="text-foreground mt-2"
            onClick={onRetry}
            disabled={retrying}
          >
            <RotateCcw data-icon="inline-start" aria-hidden />
            {retryLabel}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
