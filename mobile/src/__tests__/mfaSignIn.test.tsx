/**
 * GH #506 — signing in to an account with two-factor on.
 */
import React from "react";
import { renderHook, act, waitFor, render, fireEvent } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import * as LocalAuthentication from "expo-local-authentication";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AuthProvider, useAuth } from "../hooks/useAuth";
import LoginScreen from "../screens/LoginScreen";
import { StyleSheet } from "react-native";
import {
  canSubmitMfaCode,
  isAuthenticatorCode,
  isRecoveryCodeShape,
  mfaPendingToken,
  mfaVerifyOutcome,
} from "../lib/mfa";

const mockLogin = jest.fn();
const mockMfaVerify = jest.fn();
const mockGetSession = jest.fn();
const mockSetAuthToken = jest.fn();
jest.mock("../api/client", () => ({
  endpoints: {
    login: (...args: unknown[]) => mockLogin(...args),
    mfaVerify: (...args: unknown[]) => mockMfaVerify(...args),
    register: jest.fn(),
  },
  getSession: (...args: unknown[]) => mockGetSession(...args),
  getServerUrl: jest.fn(() => "http://localhost:3000"),
  setServerUrl: jest.fn(),
  setAuthToken: (...args: unknown[]) => mockSetAuthToken(...args),
  setAuthFailureHandler: jest.fn(),
}));

const SECURE = SecureStore as jest.Mocked<typeof SecureStore>;
const ASYNC = AsyncStorage as jest.Mocked<typeof AsyncStorage>;
const LOCAL = LocalAuthentication as jest.Mocked<typeof LocalAuthentication>;
const SESSION_TOKEN_KEY = "pf_session_token";
const STORED_CREDENTIALS_KEY = "pf_stored_credentials";
const BIOMETRIC_KEY = "pf_biometric_enabled";

const wrapper = ({ children }: { children: React.ReactNode }) => <AuthProvider>{children}</AuthProvider>;
const PENDING = { ok: true, status: 200, data: { mfaRequired: true, mfaPendingToken: "pending-jwt" } };

beforeEach(() => {
  jest.clearAllMocks();
  LOCAL.hasHardwareAsync.mockResolvedValue(false);
  LOCAL.isEnrolledAsync.mockResolvedValue(true);
  SECURE.getItemAsync.mockResolvedValue(null);
  SECURE.setItemAsync.mockResolvedValue(undefined);
  SECURE.deleteItemAsync.mockResolvedValue(undefined);
  ASYNC.getItem.mockResolvedValue(null);
  ASYNC.setItem.mockResolvedValue(undefined);
  mockLogin.mockReset();
  mockMfaVerify.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ authenticated: true, isAdmin: false });
});

async function ready() {
  const hook = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(hook.result.current.isLoading).toBe(false));
  return hook;
}

describe("pure rules", () => {
  it("reads the pending token only from a real two-factor reply", () => {
    expect(mfaPendingToken({ mfaRequired: true, mfaPendingToken: "t" })).toBe("t");
    expect(mfaPendingToken({ success: true })).toBeNull();
    expect(mfaPendingToken({ mfaRequired: true })).toBeNull();
    expect(mfaPendingToken(null)).toBeNull();
  });
  it("knows a finished code of either kind", () => {
    expect(isAuthenticatorCode("123456")).toBe(true);
    expect(isAuthenticatorCode("12345")).toBe(false);
    expect(isRecoveryCodeShape("ABCD-efgh-jkmn")).toBe(true);
    expect(isRecoveryCodeShape("abcd-efgh")).toBe(false);
    expect(canSubmitMfaCode("123456", false)).toBe(true);
    expect(canSubmitMfaCode("123456", true)).toBe(false);
    expect(canSubmitMfaCode("abcd efgh jkmn", true)).toBe(true);
  });
  it("a wrong code retries; an expired or used-up sign-in starts over", () => {
    expect(mfaVerifyOutcome(401, "Invalid verification code.").kind).toBe("retry");
    expect(mfaVerifyOutcome(429, "Too many MFA attempts. Please try again later.").kind).toBe("retry");
    expect(mfaVerifyOutcome(401, "Invalid or expired pending token. Please log in again.").kind).toBe("restart");
    expect(mfaVerifyOutcome(429, "Too many incorrect verification codes. Please log in again.").kind).toBe("restart");
    expect(mfaVerifyOutcome(401, "Pending session has no DEK. Please sign in again.").kind).toBe("restart");
  });
});

describe("useAuth with two-factor on", () => {
  it("a correct password asks for a code and does NOT sign in", async () => {
    mockLogin.mockResolvedValue(PENDING);
    const { result } = await ready();
    let ok = true;
    await act(async () => {
      ok = await result.current.signIn("alice", "hunter2hunter2");
    });
    expect(ok).toBe(false);
    expect(result.current.mfaRequired).toBe(true);
    expect(result.current.isUnlocked).toBe(false);
    expect(result.current.hasSession).toBe(false);
    expect(result.current.error).toBeNull();
    expect(mockSetAuthToken).not.toHaveBeenCalled();
  });

  it("the right code signs in and stores the session", async () => {
    mockLogin.mockResolvedValue(PENDING);
    mockMfaVerify.mockResolvedValue({ ok: true, status: 200, data: { success: true }, token: "real-jwt" });
    const { result } = await ready();
    await act(async () => {
      await result.current.signIn("alice", "hunter2hunter2");
    });
    let ok = false;
    await act(async () => {
      ok = await result.current.verifyMfa(" 123456 ");
    });
    expect(ok).toBe(true);
    expect(mockMfaVerify).toHaveBeenCalledWith("pending-jwt", "123456");
    expect(mockSetAuthToken).toHaveBeenCalledWith("real-jwt");
    expect(SECURE.setItemAsync).toHaveBeenCalledWith(SESSION_TOKEN_KEY, "real-jwt");
    expect(result.current.isUnlocked).toBe(true);
    expect(result.current.mfaRequired).toBe(false);
  });

  it("a wrong code stays on the code step with a message", async () => {
    mockLogin.mockResolvedValue(PENDING);
    mockMfaVerify.mockResolvedValue({ ok: false, status: 401, data: { error: "Invalid verification code." } });
    const { result } = await ready();
    await act(async () => {
      await result.current.signIn("alice", "hunter2hunter2");
    });
    await act(async () => {
      await result.current.verifyMfa("000000");
    });
    expect(result.current.mfaRequired).toBe(true);
    expect(result.current.isUnlocked).toBe(false);
    expect(result.current.error).toMatch(/isn't right/);
  });

  it("an expired sign-in or too many tries goes back to the password", async () => {
    mockLogin.mockResolvedValue(PENDING);
    mockMfaVerify.mockResolvedValue({
      ok: false,
      status: 429,
      data: { error: "Too many incorrect verification codes. Please log in again." },
    });
    const { result } = await ready();
    await act(async () => {
      await result.current.signIn("alice", "hunter2hunter2");
    });
    await act(async () => {
      await result.current.verifyMfa("000000");
    });
    expect(result.current.mfaRequired).toBe(false);
    expect(result.current.error).toMatch(/password again/);
    // The dead pending token is gone: another try does not call the server.
    mockMfaVerify.mockClear();
    await act(async () => {
      await result.current.verifyMfa("123456");
    });
    expect(mockMfaVerify).not.toHaveBeenCalled();
  });

  it("Back drops the pending sign-in", async () => {
    mockLogin.mockResolvedValue(PENDING);
    const { result } = await ready();
    await act(async () => {
      await result.current.signIn("alice", "hunter2hunter2");
    });
    act(() => result.current.cancelMfa());
    expect(result.current.mfaRequired).toBe(false);
  });

  it("biometric sign-in at startup lands on the code step instead of a fake session", async () => {
    SECURE.getItemAsync.mockImplementation(async (key: string) =>
      key === STORED_CREDENTIALS_KEY ? JSON.stringify({ identifier: "alice", password: "hunter2hunter2" }) : null
    );
    ASYNC.getItem.mockImplementation(async (key: string) => (key === BIOMETRIC_KEY ? "true" : null));
    LOCAL.hasHardwareAsync.mockResolvedValue(true);
    mockLogin.mockResolvedValue(PENDING);
    mockMfaVerify.mockResolvedValue({ ok: true, status: 200, data: { success: true }, token: "real-jwt" });
    const { result } = await ready();
    expect(result.current.hasSession).toBe(false);
    expect(result.current.isUnlocked).toBe(false);
    expect(result.current.mfaRequired).toBe(true);
    await act(async () => {
      await result.current.verifyMfa("123456");
    });
    expect(mockMfaVerify).toHaveBeenCalledWith("pending-jwt", "123456");
    expect(result.current.isUnlocked).toBe(true);
  });
});

describe("LoginScreen code step", () => {
  const base = {
    onLogin: jest.fn(),
    onRegister: jest.fn(),
    onServerUrlChange: jest.fn(),
    error: null,
    isLoading: false,
  };
  it("asks for the code and sends it only once it is complete", async () => {
    const onVerifyMfa = jest.fn().mockResolvedValue(true);
    const { getByTestId, getByText } = render(
      <LoginScreen {...base} mfaRequired onVerifyMfa={onVerifyMfa} onCancelMfa={jest.fn()} />
    );
    expect(getByText("Two-factor code")).toBeTruthy();
    fireEvent.changeText(getByTestId("mfa-code-input"), "12a34");
    fireEvent.press(getByTestId("mfa-verify"));
    expect(onVerifyMfa).not.toHaveBeenCalled();
    fireEvent.changeText(getByTestId("mfa-code-input"), "123456");
    await act(async () => {
      fireEvent.press(getByTestId("mfa-verify"));
    });
    expect(onVerifyMfa).toHaveBeenCalledWith("123456");
  });
  // GH #522: the code sat left of center because the field inherited the
  // password field's room for the show/hide button. Resolve padding the way
  // the layout engine does (a side value beats paddingHorizontal beats padding).
  it("centers the code with equal left and right padding, in both modes", () => {
    const { getByTestId, getByText } = render(
      <LoginScreen {...base} mfaRequired onVerifyMfa={jest.fn()} onCancelMfa={jest.fn()} />
    );
    const expectCentered = () => {
      const st = StyleSheet.flatten(getByTestId("mfa-code-input").props.style) as Record<string, unknown>;
      const side = (k: "paddingLeft" | "paddingRight") => st[k] ?? st.paddingHorizontal ?? st.padding ?? 0;
      expect(st.textAlign).toBe("center");
      expect(side("paddingLeft")).toBe(side("paddingRight"));
    };
    expectCentered();
    fireEvent.press(getByText("Use a recovery code instead"));
    expectCentered();
  });
  it("takes a recovery code and offers a way back", async () => {
    const onVerifyMfa = jest.fn().mockResolvedValue(true);
    const onCancelMfa = jest.fn();
    const { getByTestId, getByText } = render(
      <LoginScreen {...base} mfaRequired onVerifyMfa={onVerifyMfa} onCancelMfa={onCancelMfa} />
    );
    fireEvent.press(getByText("Use a recovery code instead"));
    fireEvent.changeText(getByTestId("mfa-code-input"), "abcd-efgh-jkmn");
    await act(async () => {
      fireEvent.press(getByTestId("mfa-verify"));
    });
    expect(onVerifyMfa).toHaveBeenCalledWith("abcd-efgh-jkmn");
    fireEvent.press(getByText("Back to sign in"));
    expect(onCancelMfa).toHaveBeenCalled();
  });
});
