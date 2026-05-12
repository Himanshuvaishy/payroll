"use client";

import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { api, clearToken, getToken, setCompanySlug, type Me } from "./api";

type AuthState = {
  loading: boolean;
  me: Me | null;
  refresh: () => Promise<void>;
  logout: () => void;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = async () => {
    if (!getToken()) {
      setMe(null);
      setLoading(false);
      return;
    }
    try {
      const data = await api<Me>("/me");
      setMe(data);
      if (data.company?.slug) setCompanySlug(data.company.slug);
    } catch {
      setMe(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const logout = () => {
    clearToken();
    setMe(null);
    window.location.href = "/";
  };

  return (
    <AuthContext.Provider value={{ loading, me, refresh, logout }}>{children}</AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
