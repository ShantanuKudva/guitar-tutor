"use client"; // Error boundaries must be Client Components.

import { ErrorPage, type ErrorPageProps } from "@/components/app/ErrorPage";

export default function SegmentError(props: ErrorPageProps) {
  return <ErrorPage {...props} />;
}
