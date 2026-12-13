import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RedirectPage from "../redirect-page";

vi.mock("next/image", () => ({
  default: ({
    alt,
    src,
    width,
    height,
    className,
  }: {
    alt: string;
    src: string | { src: string };
    width?: number;
    height?: number;
    className?: string;
  }) => {
    const resolvedSrc = typeof src === "string" ? src : src.src;
    return React.createElement("img", {
      alt,
      src: resolvedSrc,
      width,
      height,
      className,
    });
  },
}));

describe("RedirectPage", () => {
  const originalLocation = window.location;
  const replaceMock = vi.fn<(url: string | URL) => void>();

  beforeEach(() => {
    vi.useFakeTimers();
    replaceMock.mockReset();

    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        ...originalLocation,
        href: "https://blood.barbosh.net/",
        replace: replaceMock,
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("renders initial state and counts down to redirect", () => {
    render(<RedirectPage redirectUrl="https://www.drk-blutspende.de/" />);

    expect(
      screen.getByRole("heading", { name: "Redirecting..." }),
    ).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /share link/i }),
    ).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(replaceMock).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(replaceMock).toHaveBeenCalledTimes(1);
    expect(replaceMock).toHaveBeenCalledWith("https://www.drk-blutspende.de/");
  });

  it("copies share URL with optional countryCode and resets copied label", async () => {
    const writeTextMock = vi.fn<(text: string) => Promise<void>>().mockResolvedValue();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    render(
      <RedirectPage
        redirectUrl="https://www.drk-blutspende.de/"
        countryCode="DE"
      />,
    );

    const shareButton = screen.getByRole("button", { name: /share link/i });

    await act(async () => {
      fireEvent.click(shareButton);
      await Promise.resolve();
    });

    expect(writeTextMock).toHaveBeenCalledWith(
      "https://blood.barbosh.net/?country=DE",
    );
    expect(screen.getByText("Copied Link!")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByText("Share Link")).toBeInTheDocument();
  });
});
