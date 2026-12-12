import {
  sessionSchema,
  type Session,
  type SessionShop,
} from "@stockwatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, type PropsWithChildren } from "react";
import { useMatch, useNavigate } from "react-router-dom";
import { api, ApiError } from "./api";

const liffId = import.meta.env.VITE_LIFF_ID?.trim();
const devLoginEnabled = import.meta.env.VITE_DEV_LOGIN_ENABLED === "true";
const sessionKey = ["session"] as const;
const signedOutKey = "stockwatch.signedOut";
let liffInitialization: ReturnType<typeof initializeLiff> | undefined;
let signedOutInTab = false;

function isSignedOut() {
  try {
    return signedOutInTab || sessionStorage.getItem(signedOutKey) === "1";
  } catch {
    return signedOutInTab;
  }
}

function setSignedOut(signedOut: boolean) {
  signedOutInTab = signedOut;
  try {
    if (signedOut) sessionStorage.setItem(signedOutKey, "1");
    else sessionStorage.removeItem(signedOutKey);
  } catch {
    return;
  }
}

async function initializeLiff() {
  if (!liffId) return null;
  const { default: liff } = await import("@line/liff");
  await liff.init({ liffId });
  return liff;
}

function getLiff() {
  liffInitialization ??= initializeLiff().catch((error: unknown) => {
    liffInitialization = undefined;
    throw error;
  });
  return liffInitialization;
}

async function readSession(signal?: AbortSignal) {
  return sessionSchema.parse(await api("/auth/me", { signal }));
}

function isUnauthorized(error: unknown) {
  return error instanceof ApiError && error.status === 401;
}

async function exchangeToken(idToken: string, signal?: AbortSignal) {
  await api("/auth/line", {
    method: "POST",
    body: { id_token: idToken },
    signal,
  });
  return readSession(signal);
}

async function restoreSession(signal: AbortSignal) {
  const liff = await getLiff();
  const inLiff = liff?.isInClient() ?? false;

  try {
    return { session: await readSession(signal), inLiff };
  } catch (error) {
    if (!isUnauthorized(error)) throw error;
  }

  const idToken = liff?.isLoggedIn() ? liff.getIDToken() : null;
  if (!idToken || isSignedOut()) return { session: null, inLiff };

  try {
    return { session: await exchangeToken(idToken, signal), inLiff };
  } catch (error) {
    if (!isUnauthorized(error)) throw error;
    return { session: null, inLiff };
  }
}

type AuthContextValue = {
  session: Session | null;
  activeShop: SessionShop | null;
  inLiff: boolean;
  liffEnabled: boolean;
  devLoginEnabled: boolean;
  loading: boolean;
  signingIn: boolean;
  signingOut: boolean;
  error: string | null;
  logoutError: boolean;
  retry: () => void;
  selectShop: (shopId: string) => void;
  signIn: (username?: string) => void;
  signOut: () => void;
  openInBrowser: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const shopId = useMatch("/shops/:shopId/*")?.params.shopId;

  const sessionQuery = useQuery({
    queryKey: sessionKey,
    queryFn: ({ signal }) => restoreSession(signal),
    retry: false,
    staleTime: 60_000,
  });
  const session = sessionQuery.data?.session ?? null;
  const activeShop = session?.shops.find((shop) => shop.id === shopId) ?? null;

  const signIn = useMutation({
    mutationFn: async (username?: string) => {
      if (devLoginEnabled && username) {
        setSignedOut(false);
        await api("/auth/dev", {
          method: "POST",
          body: { username },
        });
        return { session: await readSession(), inLiff: false };
      }
      const liff = await getLiff();
      if (!liff) return;
      const inLiff = liff.isInClient();
      const redirectUri = window.location.origin + window.location.pathname;
      setSignedOut(false);

      if (liff.isLoggedIn()) {
        const idToken = liff.getIDToken();
        if (!idToken) throw new Error("LINE ID token is unavailable");
        try {
          return { session: await exchangeToken(idToken), inLiff };
        } catch (error) {
          if (!isUnauthorized(error) || inLiff) throw error;
          liff.logout();
        }
      }

      if (inLiff) throw new Error("LINE ID token is unavailable");
      liff.login({ redirectUri });
    },
    onSuccess: (result) => {
      if (result) queryClient.setQueryData(sessionKey, result);
    },
  });

  const signOut = useMutation({
    mutationFn: async () => {
      setSignedOut(true);
      await queryClient.cancelQueries();
      await api("/auth/logout", { method: "POST" });
    },
    onError: () => setSignedOut(false),
    onSuccess: () => {
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== sessionKey[0],
      });
      queryClient.setQueryData(sessionKey, {
        session: null,
        inLiff: sessionQuery.data?.inLiff ?? false,
      });
      signIn.reset();
      navigate("/", { replace: true });
      void getLiff()
        .then((liff) => {
          if (liff?.isLoggedIn() && !liff.isInClient()) liff.logout();
        })
        .catch(() => undefined);
    },
  });

  const error = sessionQuery.isError
    ? "โหลดข้อมูลการเข้าสู่ระบบไม่ได้"
    : signIn.isError
      ? "เข้าสู่ระบบด้วย LINE ไม่สำเร็จ"
      : null;

  return (
    <AuthContext.Provider
      value={{
        session,
        activeShop,
        inLiff: sessionQuery.data?.inLiff ?? false,
        liffEnabled: Boolean(liffId) || devLoginEnabled,
        devLoginEnabled,
        loading: sessionQuery.isPending,
        signingIn: signIn.isPending,
        signingOut: signOut.isPending,
        error,
        logoutError: signOut.isError,
        retry: () => void sessionQuery.refetch(),
        selectShop: (id) => {
          if (session?.shops.some((shop) => shop.id === id))
            navigate(`/shops/${id}`);
        },
        signIn: (username) => {
          if (sessionQuery.isError) {
            void sessionQuery.refetch().then((result) => {
              if (result.isSuccess && !result.data.session)
                signIn.mutate(username);
            });
            return;
          }
          signIn.mutate(username);
        },
        signOut: signOut.mutate,
        openInBrowser: async () => {
          const liff = await getLiff();
          liff?.openWindow({
            url: `${window.location.origin}/super-admin`,
            external: true,
          });
        },
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth requires AuthProvider");
  return context;
}
