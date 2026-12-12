import {
  Link,
  Navigate,
  NavLink,
  Outlet,
  Route,
  Routes,
} from "react-router-dom";
import { useState, type FormEvent } from "react";
import { AuthProvider, useAuth } from "./auth";
import {
  adminBillingPages,
  AdminRoutes,
  BillPage,
  BillsPage,
  SalesPage,
} from "./billing";
import {
  BreakagePage,
  CountPage,
  EmployeeRoutes,
  HelpPage,
  HistoryPage,
  PendingPage,
  ReceivePage,
  employeePages,
} from "./employee";
import { CommandAlerts, EmployeeCommandProvider } from "./employee-commands";
import { ShopItemsPage } from "./items";
import {
  PlatformItems,
  PlatformMemberships,
  PlatformNavigation,
  PlatformShops,
  PlatformTenants,
} from "./platform";
import { Panel, roleLabels } from "./ui";
import { VariancePage } from "./variance";

export { Panel, roleLabels } from "./ui";

function SignIn() {
  const {
    liffEnabled,
    devLoginEnabled,
    loading,
    signingIn,
    error,
    retry,
    signIn,
  } = useAuth();
  const [username, setUsername] = useState("");

  function submitDevLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    signIn(username);
  }

  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-xl content-center px-6 py-12">
      <div className="mb-7">
        <span className="stock-brand">Stockwatch</span>
        <h1 className="mt-3 text-3xl font-bold sm:text-4xl">ตรวจสต็อกเครื่องดื่ม</h1>
      </div>
      <Panel className="grid gap-5">
        <h2 className="text-xl font-semibold">เข้าสู่ระบบ</h2>
        {loading ? (
          <p className="text-stone-300" role="status">
            กำลังตรวจสอบการเข้าสู่ระบบ
          </p>
        ) : devLoginEnabled ? (
          <form className="grid gap-4" onSubmit={submitDevLogin}>
            <p className="text-sm text-amber-200">
              โหมดทดลองสำหรับ Development และ Preview เท่านั้น
            </p>
            <label className="stock-field">
              Username ทดลอง
              <input
                className="stock-input"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                minLength={2}
                maxLength={40}
                pattern="[A-Za-z0-9_-]+"
                autoComplete="username"
                required
              />
            </label>
            <button
              className="stock-button-primary"
              type="submit"
              disabled={signingIn}
            >
              {signingIn ? "กำลังเข้าสู่ระบบ" : "ทดลองเข้าสู่ระบบ"}
            </button>
          </form>
        ) : liffEnabled ? (
          <button
            className="stock-button-primary"
            type="button"
            onClick={() => signIn()}
            disabled={signingIn}
          >
            {signingIn ? "กำลังเข้าสู่ระบบ" : "เข้าสู่ระบบด้วย LINE"}
          </button>
        ) : (
          <>
            <p className="text-stone-300">ยังไม่ได้ตั้งค่าการเข้าสู่ระบบ LINE</p>
            {error && (
              <button className="stock-button" type="button" onClick={retry}>
                ลองอีกครั้ง
              </button>
            )}
          </>
        )}
        {error && (
          <p className="text-rose-300" role="alert">
            {error}
          </p>
        )}
      </Panel>
    </main>
  );
}

function ExternalBrowser() {
  const { signOut, signingOut, logoutError, openInBrowser } = useAuth();

  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-xl content-center px-6 py-12">
      <Panel className="grid gap-4">
        <h1 className="text-2xl font-semibold">จัดการระบบ Stockwatch</h1>
        <p className="text-stone-300">ผู้ดูแลระบบเข้าสู่หน้าจัดการผ่านเว็บเบราว์เซอร์</p>
        <button
          className="stock-button-primary"
          type="button"
          onClick={() => void openInBrowser()}
        >
          เปิดในเบราว์เซอร์
        </button>
        <button
          className="stock-button"
          type="button"
          onClick={signOut}
          disabled={signingOut}
        >
          ออกจากระบบ
        </button>
        {logoutError && (
          <p className="text-rose-300" role="alert">
            ออกจากระบบไม่ได้ กรุณาลองอีกครั้ง
          </p>
        )}
      </Panel>
    </main>
  );
}

export function AppShell() {
  const { session, activeShop, inLiff, signingOut, logoutError, signOut } =
    useAuth();

  if (!session) return <SignIn />;
  if (session.user.role === "super_admin" && inLiff) return <ExternalBrowser />;

  return (
    <div className="min-h-dvh">
      <header className="border-b border-white/10 bg-[#131a16]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6">
          <Link
            className="stock-brand inline-flex min-h-12 items-center"
            to="/"
          >
            Stockwatch
          </Link>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {activeShop && (
              <Link className="stock-link" to="/">
                เปลี่ยนร้าน
              </Link>
            )}
            <span className="hidden max-w-56 truncate text-sm text-stone-300 sm:inline">
              {session.user.display_name}
            </span>
            <button
              className="stock-button"
              type="button"
              onClick={signOut}
              disabled={signingOut}
            >
              {signingOut ? "กำลังออกจากระบบ" : "ออกจากระบบ"}
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto grid w-full max-w-6xl gap-5 px-4 py-7 sm:px-6 sm:py-10">
        {logoutError && (
          <p className="text-rose-300" role="alert">
            ออกจากระบบไม่ได้ กรุณาลองอีกครั้ง
          </p>
        )}
        <Outlet />
      </main>
    </div>
  );
}

function Home() {
  const { session, selectShop } = useAuth();
  if (!session) return null;
  if (session.user.role === "super_admin")
    return <Navigate to="/super-admin" replace />;

  return (
    <>
      <header>
        <h1 className="text-3xl font-bold">เลือกร้าน</h1>
        <p className="mt-2 text-stone-300">{session.user.display_name}</p>
      </header>
      {session.shops.length ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {session.shops.map((shop) => (
            <li key={shop.id}>
              <button
                className="stock-panel w-full text-left hover:border-emerald-400"
                type="button"
                onClick={() => selectShop(shop.id)}
              >
                <span className="block font-semibold">{shop.name}</span>
                <span className="mt-1 block text-sm text-stone-300">
                  {roleLabels[shop.role]}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Panel>
          <p>บัญชีนี้ยังไม่ได้รับสิทธิ์เข้าร้าน</p>
          <p className="mt-2 text-stone-300">ติดต่อผู้ดูแลระบบเพื่อเพิ่มบัญชีของคุณ</p>
        </Panel>
      )}
    </>
  );
}

export function ShopWorkspace() {
  const { activeShop, session } = useAuth();
  if (!activeShop) return <NotFound title="ไม่พบร้านที่คุณเข้าถึงได้" />;

  const employee = activeShop.role === "employee";
  const content = (
    <>
      <header>
        <h1 className="text-3xl font-bold">{activeShop.name}</h1>
        <p className="mt-2 text-stone-300">{roleLabels[activeShop.role]}</p>
      </header>
      <nav
        aria-label="เมนูสาขา"
        className={
          employee
            ? "grid grid-cols-3 gap-2 md:flex md:flex-wrap"
            : "flex flex-wrap gap-2"
        }
      >
        {employee &&
          employeePages.map(({ path, label }) => (
            <NavLink
              className="stock-nav justify-center px-1 text-center text-sm sm:px-4"
              key={path}
              to={path}
            >
              {label}
            </NavLink>
          ))}
        {!employee &&
          adminBillingPages.map(({ path, label }) => (
            <NavLink className="stock-nav" key={path} to={path}>
              {label}
            </NavLink>
          ))}
        <NavLink className="stock-nav" to="items">
          {activeShop.role === "shop_admin" ? "จัดการสินค้า" : "รายการสินค้า"}
        </NavLink>
      </nav>
      {employee && <CommandAlerts shopId={activeShop.id} />}
      <Outlet />
    </>
  );
  return employee && session ? (
    <EmployeeCommandProvider
      key={session.user.id + activeShop.id}
      userId={session.user.id}
      shopId={activeShop.id}
    >
      {content}
    </EmployeeCommandProvider>
  ) : (
    content
  );
}

function ShopIndex() {
  return (
    <Navigate
      to={useAuth().activeShop?.role === "employee" ? "receive" : "items"}
      replace
    />
  );
}

function SuperAdminWorkspace() {
  const { session } = useAuth();
  if (session?.user.role !== "super_admin") return <NotFound />;

  return (
    <>
      <h1 className="text-3xl font-bold">จัดการระบบ</h1>
      <PlatformNavigation />
      <Outlet />
    </>
  );
}

function NotFound({ title = "ไม่พบหน้านี้" }: { title?: string }) {
  return (
    <Panel>
      <h1 className="text-2xl font-bold">{title}</h1>
      <Link className="stock-link mt-3" to="/">
        กลับหน้าหลัก
      </Link>
    </Panel>
  );
}

export function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<Home />} />
          <Route path="shops/:shopId" element={<ShopWorkspace />}>
            <Route index element={<ShopIndex />} />
            <Route path="items" element={<ShopItemsPage />} />
            <Route element={<AdminRoutes />}>
              <Route path="bills" element={<BillsPage />} />
              <Route path="bills/:billId" element={<BillPage />} />
              <Route path="sales" element={<SalesPage />} />
              <Route path="variance" element={<VariancePage />} />
            </Route>
            <Route element={<EmployeeRoutes />}>
              <Route path="receive" element={<ReceivePage />} />
              <Route path="count" element={<CountPage />} />
              <Route path="breakage" element={<BreakagePage />} />
              <Route path="pending" element={<PendingPage />} />
              <Route path="history" element={<HistoryPage />} />
              <Route path="help" element={<HelpPage />} />
            </Route>
          </Route>
          <Route path="super-admin" element={<SuperAdminWorkspace />}>
            <Route index element={<Navigate to="tenants" replace />} />
            <Route path="tenants" element={<PlatformTenants />} />
            <Route path="shops" element={<PlatformShops />} />
            <Route path="memberships" element={<PlatformMemberships />} />
            <Route path="items" element={<PlatformItems />} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </AuthProvider>
  );
}
