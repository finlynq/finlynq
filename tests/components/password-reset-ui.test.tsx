/**
 * @vitest-environment jsdom
 *
 * Password-reset web UI (GH discussion #520). The API and the email existed,
 * but the emailed `/auth/reset-password` link 404'd and the sign-in form had
 * no "Forgot password?" entry point, so a user who lost their password had no
 * way out. These tests pin the two forms and the page's wiring.
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import React from "react";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";

import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import {
  ResetPasswordForm,
  resetFormProblem,
  RESET_CONFIRM_PHRASE,
} from "@/components/auth/reset-password-form";
import { passwordResetEmail } from "@/lib/email";

const STRONG = "Correct-Horse-42!";

function mockFetch(status: number, body: Record<string, unknown>) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("resetFormProblem", () => {
  it("uses the shared password policy", () => {
    expect(resetFormProblem({ password: "short", confirm: "short", phrase: "WIPE" })).toMatch(
      /12 characters/,
    );
  });
  it("requires matching passwords", () => {
    expect(
      resetFormProblem({ password: STRONG, confirm: `${STRONG}x`, phrase: "WIPE" }),
    ).toMatch(/don't match/);
  });
  it("requires the WIPE phrase", () => {
    expect(resetFormProblem({ password: STRONG, confirm: STRONG, phrase: "wipe" })).toMatch(
      /Type WIPE/,
    );
    expect(resetFormProblem({ password: STRONG, confirm: STRONG, phrase: " WIPE " })).toBeNull();
  });
});

describe("ResetPasswordForm", () => {
  function fill(phrase: string) {
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: STRONG } });
    fireEvent.change(screen.getByLabelText("Confirm new password"), {
      target: { value: STRONG },
    });
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: phrase } });
  }

  it("warns that all data is erased and stays disabled until WIPE is typed", () => {
    render(<ResetPasswordForm token="tok" onDone={() => {}} />);
    expect(screen.getByRole("alert").textContent).toMatch(/erases all of your Finlynq data/);
    const submit = screen.getByRole("button", { name: /Erase my data/ });
    fill("nope");
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    fill("WIPE");
    expect((submit as HTMLButtonElement).disabled).toBe(false);
  });

  it("sends the token, new password and confirmation WIPE, then finishes", async () => {
    const fetchMock = mockFetch(200, { success: true });
    const onDone = vi.fn();
    render(<ResetPasswordForm token="tok-123" onDone={onDone} />);
    fill("WIPE");
    fireEvent.click(screen.getByRole("button", { name: /Erase my data/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/auth/password-reset/confirm");
    expect(JSON.parse(String(init?.body))).toEqual({
      token: "tok-123",
      newPassword: STRONG,
      confirmation: RESET_CONFIRM_PHRASE,
    });
  });

  it("shows the server's error and a way to request a new link", async () => {
    mockFetch(400, { error: "This reset token has expired. Please request a new one." });
    const onDone = vi.fn();
    render(<ResetPasswordForm token="old" onDone={onDone} />);
    fill("WIPE");
    fireEvent.click(screen.getByRole("button", { name: /Erase my data/ }));
    await screen.findByText(/has expired/);
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Request a new link" }).getAttribute("href")).toBe(
      "/cloud?tab=forgot",
    );
  });
});

describe("ForgotPasswordForm", () => {
  it("says username-only accounts can't be recovered", () => {
    render(<ForgotPasswordForm onBack={() => {}} />);
    expect(document.body.textContent).toMatch(/username only and no email can.t be reset/);
    expect(document.body.textContent).toMatch(/erases everything in your account/);
  });

  it("posts the email and shows the generic answer", async () => {
    const message = "If an account with that email exists, a password reset link has been sent.";
    const fetchMock = mockFetch(200, { success: true, message });
    render(<ForgotPasswordForm onBack={() => {}} />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: " me@example.com " } });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    await screen.findByText(message);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/auth/password-reset/request");
    expect(JSON.parse(String(init?.body))).toEqual({ email: "me@example.com" });
  });
});

describe("reset page wiring", () => {
  const root = path.resolve(__dirname, "../..");
  const read = (p: string) => readFileSync(path.join(root, p), "utf8");

  it("the emailed link points at a page that exists", () => {
    const msg = passwordResetEmail("u@example.com", "abc");
    expect(msg.text).toMatch(/\/auth\/reset-password\?token=abc/);
    expect(msg.text).toMatch(/erases all the data/);
    expect(existsSync(path.join(root, "src/app/auth/reset-password/page.tsx"))).toBe(true);
  });

  it("is noindex, sends no referrer, and never loads analytics", () => {
    const layout = read("src/app/auth/reset-password/layout.tsx");
    expect(layout).toMatch(/index:\s*false/);
    expect(layout).toMatch(/referrer:\s*"no-referrer"/);
    // The URL carries a live token: GA must never see it.
    expect(read("src/app/auth/reset-password/page.tsx")).not.toMatch(/AnalyticsConsent/);
    expect(read("src/middleware.ts")).not.toMatch(/["']\/auth/);
    expect(read("src/lib/seo/site.ts")).not.toMatch(/reset-password/);
  });

  it("the sign-in page offers Forgot password?", () => {
    const cloud = read("src/components/site/cloud-auth.tsx");
    expect(cloud).toMatch(/t\("forgot"\)/);
    expect(cloud).toMatch(/ForgotPasswordForm/);
  });
});
