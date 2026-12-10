import {
  membershipUpdateSchema,
  shopCreateSchema,
  shopUpdateSchema,
  tenantCreateSchema,
  tenantUpdateSchema,
  type MembershipRole,
  type Role,
} from "@stockwatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { api } from "./api";
import { ItemsWorkspace } from "./items";
import { Panel, RequestState, roleLabels, SaveFeedback } from "./ui";

type Tenant = { _id: string; name: string; is_active: boolean };
type Shop = {
  _id: string;
  tenant_id: string;
  name: string;
  go_live_date: string;
  cutoff_time: string;
  is_active: boolean;
};
type User = {
  _id: string;
  display_name: string;
  role: Role | null;
  line_user_id: string;
};
type Membership = { user_id: string; role: MembershipRole };

const tenantQuery = {
  queryKey: ["platform", "tenants"],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    api<Tenant[]>("/platform/tenants", { signal }),
};
const shopQuery = {
  queryKey: ["platform", "shops"],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    api<Shop[]>("/platform/shops", { signal }),
};
const userQuery = {
  queryKey: ["platform", "users"],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    api<User[]>("/platform/users", { signal }),
};

const platformPages = [
  { to: "tenants", label: "ผู้เช่า" },
  { to: "shops", label: "สาขา" },
  { to: "memberships", label: "สิทธิ์ผู้ใช้" },
  { to: "items", label: "รายการสินค้า" },
];

export function PlatformNavigation() {
  return (
    <nav aria-label="เมนูผู้ดูแลระบบ" className="flex flex-wrap gap-2">
      {platformPages.map(({ to, label }) => (
        <NavLink className="stock-nav" key={to} to={to}>
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

function ActiveStatus({ active }: { active: boolean }) {
  return (
    <span className={active ? "text-emerald-300" : "text-stone-400"}>
      {active ? "เปิดใช้งาน" : "ปิดใช้งาน"}
    </span>
  );
}

export function PlatformTenants() {
  const tenants = useQuery(tenantQuery);
  const queryClient = useQueryClient();
  const [editingId, setEditingId] = useState("");
  const editing = tenants.data?.find((tenant) => tenant._id === editingId);

  const save = useMutation({
    mutationFn: ({
      id,
      name,
      isActive,
    }: {
      id?: string;
      name: string;
      isActive: boolean;
    }) =>
      id
        ? api(`/platform/tenants/${id}`, {
            method: "PATCH",
            body: tenantUpdateSchema.parse({ name, is_active: isActive }),
          })
        : api("/platform/tenants", {
            method: "POST",
            body: tenantCreateSchema.parse({ name }),
          }),
    onSuccess: () => {
      setEditingId("");
      void queryClient.invalidateQueries({ queryKey: tenantQuery.queryKey });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    save.mutate(
      {
        id: editing?._id,
        name: String(values.get("name")).trim(),
        isActive: values.has("is_active"),
      },
      { onSuccess: () => form.reset() },
    );
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <Panel>
        <h2 className="mb-4 text-xl font-semibold">ผู้เช่า</h2>
        <RequestState query={tenants} />
        {tenants.data?.length === 0 && (
          <p className="text-stone-300">ยังไม่มีผู้เช่า</p>
        )}
        {tenants.data && tenants.data.length > 0 && (
          <div className="overflow-x-auto">
            <table className="stock-table">
              <thead>
                <tr>
                  <th scope="col">ชื่อผู้เช่า</th>
                  <th scope="col">สถานะ</th>
                  <th scope="col">
                    <span className="sr-only">จัดการ</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {tenants.data.map((tenant) => (
                  <tr
                    key={tenant._id}
                    className={
                      editingId === tenant._id ? "bg-emerald-950/30" : ""
                    }
                  >
                    <th scope="row">{tenant.name}</th>
                    <td>
                      <ActiveStatus active={tenant.is_active} />
                    </td>
                    <td>
                      <button
                        className="stock-button"
                        type="button"
                        aria-label={`แก้ไข ${tenant.name}`}
                        disabled={save.isPending}
                        onClick={() => {
                          save.reset();
                          setEditingId(tenant._id);
                        }}
                      >
                        แก้ไข
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Panel className="self-start">
        <h2 className="mb-4 text-xl font-semibold">
          {editing ? "แก้ไขผู้เช่า" : "เพิ่มผู้เช่า"}
        </h2>
        <form
          key={editing?._id ?? "new"}
          className="grid gap-4"
          onSubmit={submit}
        >
          <label className="stock-field">
            ชื่อผู้เช่า
            <input
              className="stock-input"
              name="name"
              defaultValue={editing?.name}
              required
              maxLength={120}
            />
          </label>
          {editing && (
            <label className="stock-checkbox">
              <input
                name="is_active"
                type="checkbox"
                defaultChecked={editing.is_active}
              />
              เปิดใช้งาน
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <button className="stock-button-primary" disabled={save.isPending}>
              บันทึก
            </button>
            {editing && (
              <button
                className="stock-button"
                type="button"
                disabled={save.isPending}
                onClick={() => {
                  save.reset();
                  setEditingId("");
                }}
              >
                ยกเลิก
              </button>
            )}
          </div>
          <SaveFeedback error={save.error} saved={save.isSuccess} />
        </form>
      </Panel>
    </div>
  );
}

export function PlatformShops() {
  const shops = useQuery(shopQuery);
  const tenants = useQuery(tenantQuery);
  const queryClient = useQueryClient();
  const [editingId, setEditingId] = useState("");
  const editing = shops.data?.find((shop) => shop._id === editingId);
  const activeTenants = tenants.data?.filter((tenant) => tenant.is_active);
  const tenantNames = new Map(
    tenants.data?.map((tenant) => [tenant._id, tenant.name]),
  );

  const save = useMutation({
    mutationFn: ({
      id,
      tenantId,
      isActive,
      ...fields
    }: {
      id?: string;
      tenantId: string;
      isActive: boolean;
      name: string;
      go_live_date: string;
      cutoff_time: string;
    }) =>
      id
        ? api(`/platform/shops/${id}`, {
            method: "PATCH",
            body: shopUpdateSchema.parse({ ...fields, is_active: isActive }),
          })
        : api("/platform/shops", {
            method: "POST",
            body: shopCreateSchema.parse({ ...fields, tenant_id: tenantId }),
          }),
    onSuccess: () => {
      setEditingId("");
      void queryClient.invalidateQueries({ queryKey: shopQuery.queryKey });
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    save.mutate(
      {
        id: editing?._id,
        tenantId: String(fields.get("tenant_id") ?? ""),
        name: String(fields.get("name")).trim(),
        go_live_date: String(fields.get("go_live_date")),
        cutoff_time: String(fields.get("cutoff_time")),
        isActive: fields.has("is_active"),
      },
      { onSuccess: () => form.reset() },
    );
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <Panel>
        <h2 className="mb-4 text-xl font-semibold">สาขา</h2>
        <RequestState query={shops} />
        {shops.data?.length === 0 && (
          <p className="text-stone-300">ยังไม่มีสาขา</p>
        )}
        {shops.data && shops.data.length > 0 && (
          <div className="overflow-x-auto">
            <table className="stock-table">
              <thead>
                <tr>
                  <th scope="col">ชื่อสาขา</th>
                  <th scope="col">ผู้เช่า</th>
                  <th scope="col">วันเริ่มใช้</th>
                  <th scope="col">เวลาตัดรอบ</th>
                  <th scope="col">สถานะ</th>
                  <th scope="col">
                    <span className="sr-only">จัดการ</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shops.data.map((shop) => (
                  <tr
                    key={shop._id}
                    className={
                      editingId === shop._id ? "bg-emerald-950/30" : ""
                    }
                  >
                    <th scope="row">{shop.name}</th>
                    <td>{tenantNames.get(shop.tenant_id) ?? "—"}</td>
                    <td className="whitespace-nowrap">{shop.go_live_date}</td>
                    <td>{shop.cutoff_time}</td>
                    <td className="whitespace-nowrap">
                      <ActiveStatus active={shop.is_active} />
                    </td>
                    <td>
                      <button
                        className="stock-button"
                        type="button"
                        aria-label={`แก้ไข ${shop.name}`}
                        disabled={save.isPending}
                        onClick={() => {
                          save.reset();
                          setEditingId(shop._id);
                        }}
                      >
                        แก้ไข
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Panel className="self-start">
        <h2 className="mb-4 text-xl font-semibold">
          {editing ? "แก้ไขสาขา" : "เพิ่มสาขา"}
        </h2>
        <form
          key={editing?._id ?? "new"}
          className="grid gap-4"
          onSubmit={submit}
        >
          {!editing && (
            <label className="stock-field">
              ผู้เช่า
              <select
                className="stock-input"
                name="tenant_id"
                defaultValue=""
                required
              >
                <option value="" disabled>
                  เลือกผู้เช่า
                </option>
                {activeTenants?.map((tenant) => (
                  <option key={tenant._id} value={tenant._id}>
                    {tenant.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!editing && <RequestState query={tenants} />}
          <label className="stock-field">
            ชื่อสาขา
            <input
              className="stock-input"
              name="name"
              defaultValue={editing?.name}
              required
              maxLength={120}
            />
          </label>
          <label className="stock-field">
            วันเริ่มใช้งาน
            <input
              className="stock-input"
              name="go_live_date"
              type="date"
              defaultValue={editing?.go_live_date}
              required
            />
          </label>
          <label className="stock-field">
            เวลาตัดรอบ (เวลาไทย)
            <input
              className="stock-input"
              name="cutoff_time"
              type="time"
              defaultValue={editing?.cutoff_time ?? "06:00"}
              required
            />
          </label>
          {editing && (
            <label className="stock-checkbox">
              <input
                name="is_active"
                type="checkbox"
                defaultChecked={editing.is_active}
              />
              เปิดใช้งาน
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              className="stock-button-primary"
              disabled={save.isPending || (!editing && !activeTenants?.length)}
            >
              บันทึก
            </button>
            {editing && (
              <button
                className="stock-button"
                type="button"
                disabled={save.isPending}
                onClick={() => {
                  save.reset();
                  setEditingId("");
                }}
              >
                ยกเลิก
              </button>
            )}
          </div>
          <SaveFeedback error={save.error} saved={save.isSuccess} />
        </form>
      </Panel>
    </div>
  );
}

function ShopPicker({ children }: { children: (shop: Shop) => ReactNode }) {
  const shops = useQuery(shopQuery);
  const tenants = useQuery(tenantQuery);
  const [selectedId, setSelectedId] = useState("");
  const activeShops = shops.data?.filter((shop) => shop.is_active);
  const activeShop =
    activeShops?.find((shop) => shop._id === selectedId) ?? activeShops?.[0];
  const tenantNames = new Map(
    tenants.data?.map((tenant) => [tenant._id, tenant.name]),
  );

  return (
    <>
      <Panel>
        <RequestState query={shops} />
        {activeShops?.length === 0 && (
          <p className="text-stone-300">ยังไม่มีสาขาที่เปิดใช้งาน</p>
        )}
        {activeShop && (
          <label className="stock-field max-w-md">
            สาขา
            <select
              className="stock-input"
              value={activeShop._id}
              onChange={(event) => setSelectedId(event.target.value)}
            >
              {activeShops?.map((shop) => (
                <option key={shop._id} value={shop._id}>
                  {shop.name}
                  {tenantNames.get(shop.tenant_id)
                    ? ` · ${tenantNames.get(shop.tenant_id)}`
                    : ""}
                </option>
              ))}
            </select>
          </label>
        )}
      </Panel>
      {activeShop && children(activeShop)}
    </>
  );
}

const membershipKey = (shopId: string) => ["platform", "memberships", shopId];

function ShopMemberships({ shopId }: { shopId: string }) {
  const users = useQuery(userQuery);
  const memberships = useQuery({
    queryKey: membershipKey(shopId),
    queryFn: ({ signal }) =>
      api<Membership[]>(`/platform/shops/${shopId}/memberships`, { signal }),
  });
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState("");
  const eligible = users.data?.filter((user) => user.role !== "super_admin");
  const userIds = new Map(users.data?.map((user) => [user._id, user]));
  const role = memberships.data?.find(
    (membership) => membership.user_id === selectedId,
  )?.role;

  const save = useMutation({
    mutationFn: (newRole: MembershipRole | null) =>
      api(`/platform/shops/${shopId}/memberships/${selectedId}`, {
        method: "PUT",
        body: membershipUpdateSchema.parse({ role: newRole }),
      }),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: membershipKey(shopId) }),
  });

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <Panel>
        <h2 className="mb-4 text-xl font-semibold">ผู้ใช้ในสาขา</h2>
        <RequestState query={memberships} />
        {memberships.data?.length === 0 && (
          <p className="text-stone-300">ยังไม่มีผู้ใช้ในสาขานี้</p>
        )}
        {memberships.data && memberships.data.length > 0 && (
          <div className="overflow-x-auto">
            <table className="stock-table">
              <thead>
                <tr>
                  <th scope="col">บัญชี LINE</th>
                  <th scope="col">สิทธิ์</th>
                </tr>
              </thead>
              <tbody>
                {memberships.data.map((membership) => (
                  <tr key={membership.user_id}>
                    <th scope="row">
                      <button
                        type="button"
                        className="stock-link text-left"
                        disabled={save.isPending}
                        onClick={() => {
                          save.reset();
                          setSelectedId(membership.user_id);
                        }}
                      >
                        {userIds.get(membership.user_id)?.display_name ??
                          membership.user_id}
                      </button>
                    </th>
                    <td>{roleLabels[membership.role]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Panel className="self-start">
        <h2 className="mb-4 text-xl font-semibold">กำหนดสิทธิ์</h2>
        <RequestState query={users} />
        {eligible?.length === 0 && (
          <p className="text-stone-300">
            ผู้ใช้ต้องเข้าสู่ระบบด้วย LINE ก่อนจึงจะกำหนดสิทธิ์ได้
          </p>
        )}
        {!!eligible?.length && (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              const value = new FormData(event.currentTarget).get("role");
              save.mutate(
                value === "shop_admin" || value === "employee" ? value : null,
              );
            }}
          >
            <label className="stock-field">
              บัญชี LINE
              <select
                className="stock-input"
                value={selectedId}
                disabled={save.isPending}
                required
                onChange={(event) => {
                  save.reset();
                  setSelectedId(event.target.value);
                }}
              >
                <option value="" disabled>
                  เลือกผู้ใช้
                </option>
                {eligible.map((user) => (
                  <option key={user._id} value={user._id}>
                    {user.display_name} · {user.line_user_id.slice(-8)}
                  </option>
                ))}
              </select>
            </label>
            {selectedId && (
              <>
                <label className="stock-field">
                  สิทธิ์ในสาขา
                  <select
                    className="stock-input"
                    key={`${selectedId}:${role ?? ""}`}
                    name="role"
                    defaultValue={role ?? ""}
                  >
                    <option value="">ไม่มีสิทธิ์</option>
                    <option value="employee">{roleLabels.employee}</option>
                    <option value="shop_admin">{roleLabels.shop_admin}</option>
                  </select>
                </label>
                <button
                  className="stock-button-primary"
                  disabled={save.isPending || !memberships.data}
                >
                  บันทึก
                </button>
              </>
            )}
            <SaveFeedback error={save.error} saved={save.isSuccess} />
          </form>
        )}
      </Panel>
    </div>
  );
}

export function PlatformMemberships() {
  return (
    <ShopPicker>
      {(shop) => <ShopMemberships key={shop._id} shopId={shop._id} />}
    </ShopPicker>
  );
}

export function PlatformItems() {
  return (
    <ShopPicker>
      {(shop) => (
        <ItemsWorkspace
          key={shop._id}
          shopId={shop._id}
          canManage
          canImport
          treeMode
        />
      )}
    </ShopPicker>
  );
}
