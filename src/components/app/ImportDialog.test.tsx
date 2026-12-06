import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImportDialog } from "./ImportDialog";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

class MockEventSource {
  static instances: MockEventSource[] = [];
  onmessage: ((e: MessageEvent<string>) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    MockEventSource.instances.push(this);
  }
  close() {}
  emit(data: unknown) {
    act(() => this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent<string>));
  }
}

const json = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
});
const fetchMock = vi.fn();

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ImportDialog />
    </QueryClientProvider>,
  );
}

describe("ImportDialog notes for Claude", () => {
  beforeEach(() => {
    MockEventSource.instances = [];
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("EventSource", MockEventSource);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("sends the notes with a link, and Retry with notes sends new notes prefilled with the old ones", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/import") return json({ id: "job1" });
      if (url === "/api/import/job1/retry") return json({ id: "job2" });
      return json({ error: "unexpected" }, 500);
    });
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("button", { name: "Import song" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Tab page link"), "https://tabs.ultimate-guitar.com/tab/x");
    const box = within(dialog).getByRole("textbox", { name: /Notes for Claude/ });
    expect(box).toHaveAttribute("placeholder", expect.stringContaining("What you hear on the record"));
    expect(box).toHaveAttribute("maxlength", "2000");
    await user.type(box, "Bridge in 6/8");
    expect(within(dialog).getByText("13 / 2000")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Import" }));

    await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
    const form = fetchMock.mock.calls.find(([url]) => url === "/api/import")![1].body as FormData;
    expect(form.get("url")).toBe("https://tabs.ultimate-guitar.com/tab/x");
    expect(form.get("notes")).toBe("Bridge in 6/8");

    MockEventSource.instances[0].emit({ type: "error", message: "Claude couldn't turn this sheet into a playable song.", retryable: true });
    await user.click(await within(dialog).findByRole("button", { name: "Retry with notes" }));
    const again = within(dialog).getByRole("textbox", { name: /Notes for Claude/ });
    expect(again).toHaveValue("Bridge in 6/8");
    await user.clear(again);
    await user.type(again, "Verse in triplets");
    await user.click(within(dialog).getByRole("button", { name: "Retry with these notes" }));

    await waitFor(() => expect(MockEventSource.instances).toHaveLength(2));
    const retry = fetchMock.mock.calls.find(([url]) => url === "/api/import/job1/retry")!;
    expect(JSON.parse(retry[1].body as string)).toEqual({ notes: "Verse in triplets" });
  });

  it("sends no notes when the box is empty", async () => {
    fetchMock.mockResolvedValue(json({ id: "job3" }));
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole("button", { name: "Import song" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Tab page link"), "https://example.com/tab");
    await user.click(within(dialog).getByRole("button", { name: "Import" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const form = fetchMock.mock.calls[0][1].body as FormData;
    expect(form.get("notes")).toBeNull();
  });
});
