/**
 * @vitest-environment jsdom
 *
 * GH #523: on the Accounts list, hovering (or focusing) a liability row's note
 * icon shows the note in an app-styled tooltip; clicking still opens the
 * editor. With no note the icon only offers "Add a note".
 */
import { describe, it, expect, afterEach } from "vitest";
import React from "react";
import { render, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { AccountNoteButton } from "@/app/(app)/accounts/_components/account-note-button";

afterEach(() => cleanup());

describe("AccountNoteButton", () => {
  it("shows the note in a tooltip on hover and focus", async () => {
    render(<AccountNoteButton accountId={1} accountName="Visa" note="Pay this one first" onSaved={() => {}} />);
    const button = screen.getByRole("button", { name: /Note on Visa: Pay this one first/ });
    expect(screen.queryByText("Pay this one first")).toBeNull();

    fireEvent.focus(button);
    await waitFor(() => expect(screen.getByText("Pay this one first")).toBeTruthy());
  });

  it("still opens the editor on click", async () => {
    render(<AccountNoteButton accountId={1} accountName="Visa" note="Pay this one first" onSaved={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Note on Visa/ }));
    await waitFor(() => expect(screen.getByText("Note on Visa")).toBeTruthy());
    expect((screen.getByLabelText("Note") as HTMLInputElement).value).toBe("Pay this one first");
  });

  it("without a note offers to add one, with no tooltip", () => {
    render(<AccountNoteButton accountId={1} accountName="Visa" note="" onSaved={() => {}} />);
    const button = screen.getByRole("button", { name: "Add a note to Visa" });
    expect(button.getAttribute("title")).toBe("Add a note");
  });
});
