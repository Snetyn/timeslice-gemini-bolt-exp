import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OverlayFrame } from "./OverlayFrame";

describe("OverlayFrame", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.style.overflow = "";
  });

  it("enters the overlay, closes on Escape, and returns focus", async () => {
    const opener = document.createElement("button");
    opener.textContent = "Open";
    document.body.append(opener);
    const onClose = vi.fn();
    opener.focus();

    await act(async () => {
      root.render(
        <OverlayFrame open onClose={onClose} labelledBy="overlay-title">
          <h2 id="overlay-title">Decision</h2>
          <button data-overlay-autofocus>Close</button>
        </OverlayFrame>,
      );
    });
    await act(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve()),
        ),
    );

    expect(document.activeElement?.textContent).toBe("Close");
    expect(document.body.style.overflow).toBe("hidden");

    await act(async () => {
      document
        .querySelector('[role="dialog"]')
        ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(
        <OverlayFrame open={false} onClose={onClose}>
          {null}
        </OverlayFrame>,
      );
    });
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("keeps Tab focus inside the overlay", async () => {
    await act(async () => {
      root.render(
        <OverlayFrame open onClose={vi.fn()} label="Test overlay">
          <button data-overlay-autofocus>First</button>
          <button>Last</button>
        </OverlayFrame>,
      );
    });
    await act(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve()),
        ),
    );

    const buttons = Array.from(container.querySelectorAll("button"));
    buttons[1].focus();
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    document.querySelector('[role="dialog"]')?.dispatchEvent(event);
    expect(document.activeElement).toBe(buttons[0]);
  });
});
