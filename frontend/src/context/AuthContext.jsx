import { createContext, useState, useEffect, useCallback } from "react";
import { STORAGE_KEYS } from "../utils/constants";
import { authAPI } from "../api/auth.api";

export const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [isGuest, setIsGuest] = useState(true);
  const [loading, setLoading] = useState(true);

  const clearClientSession = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Safe ignore
      }
    }

    localStorage.removeItem(STORAGE_KEYS.USER);
    localStorage.removeItem(STORAGE_KEYS.TOKEN);
    localStorage.removeItem(STORAGE_KEYS.GUEST_MESSAGES);
    localStorage.removeItem(STORAGE_KEYS.GUEST_COUNT);

    setUser(null);
    setToken(null);
    setIsGuest(true);
  }, []);

  // ✅ Handle logout: server invalidation + client purge + audio cleanup
  const logout = useCallback(async () => {
    const existingToken = localStorage.getItem(STORAGE_KEYS.TOKEN);

    // 1. Invalidate session on server only if a token exists
    if (existingToken) {
      try {
        await authAPI.logout();
      } catch {
        // Non-blocking
      }
    }

    // 2. Purge client state and storage
    clearClientSession();

    // 3. Notify all listeners (useChat, App) to abort in-flight requests & clear state
    window.dispatchEvent(new Event("auth:logout"));
  }, [clearClientSession]);

  // ✅ Load saved user/token from localStorage when app starts
  useEffect(() => {
    const savedUser = localStorage.getItem(STORAGE_KEYS.USER);
    const savedToken = localStorage.getItem(STORAGE_KEYS.TOKEN);

    if (savedUser && savedToken) {
      try {
        const parsedUser = JSON.parse(savedUser);
        if (parsedUser && typeof parsedUser === "object" && (parsedUser.id || parsedUser.email || parsedUser.phone)) {
          setUser(parsedUser);
          setToken(savedToken);
          setIsGuest(false);
        } else {
          clearClientSession();
        }
      } catch {
        clearClientSession();
      }
    } else {
      setIsGuest(true);
    }

    setLoading(false);

    // When backend rejects an expired/revoked token with 401, clear local state immediately
    // without firing a pointless /auth/logout call with the rejected token.
    const handleSessionExpired = () => {
      clearClientSession();
      window.dispatchEvent(new Event("auth:logout"));
    };

    window.addEventListener("auth:session_expired", handleSessionExpired);
    return () => {
      window.removeEventListener("auth:session_expired", handleSessionExpired);
    };
  }, [clearClientSession]);

  // ✅ Handle login
  const login = useCallback((data) => {
    if (!data?.token || !data?.user) return;

    setUser(data.user);
    setToken(data.token);
    setIsGuest(false);

    localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(data.user));
    localStorage.setItem(STORAGE_KEYS.TOKEN, data.token);

    // Clear guest session data
    localStorage.removeItem(STORAGE_KEYS.GUEST_MESSAGES);
    localStorage.removeItem(STORAGE_KEYS.GUEST_COUNT);

    window.dispatchEvent(new Event("auth:login"));
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        login,
        logout,
        isGuest,
        loading,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
