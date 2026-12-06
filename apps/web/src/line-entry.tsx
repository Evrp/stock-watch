import { Link, Navigate, useParams } from "react-router-dom";
import { useAuth } from "./auth";

const employee: Record<string, string> = {
  receive: "receive",
  count: "count",
  breakage: "breakage",
  pending: "pending",
  history: "history",
  help: "help",
} as const;

const administrator: Record<string, string> = {
  today: "dashboard",
  bills: "bills",
  sales: "sales",
  variance: "variance",
  report: "dashboard",
  settings: "items",
} as const;

export function LineEntry() {
  const { role, page } = useParams();
  const { session } = useAuth();
  if (!session || !page) return <Navigate to="/" replace />;
  const routes =
    role === "employee"
      ? employee
      : role === "shop_admin"
        ? administrator
        : undefined;
  if (!routes || !Object.hasOwn(routes, page))
    return <Navigate to="/" replace />;

  const target = routes[page];
  if (!target) return <Navigate to="/" replace />;
  const shops = session.shops.filter((shop) => shop.role === role);
  if (shops.length === 1 && shops[0]) {
    return <Navigate to={`/shops/${shops[0].id}/${target}`} replace />;
  }

  return (
    <section>
      <h1 className="text-2xl font-bold">เลือกร้าน</h1>
      {shops.length ? (
        <ul className="mt-4 grid gap-3 sm:grid-cols-2">
          {shops.map((shop) => (
            <li key={shop.id}>
              <Link
                className="stock-panel flex min-h-12 items-center hover:border-emerald-400"
                to={`/shops/${shop.id}/${target}`}
              >
                {shop.name}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-stone-300">บัญชีนี้ยังไม่มีสิทธิ์เปิดเมนูนี้</p>
      )}
      <Link className="stock-link mt-4" to="/">
        กลับหน้าหลัก
      </Link>
    </section>
  );
}
