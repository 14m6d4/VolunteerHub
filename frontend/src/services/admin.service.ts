import apiFetch from "./api";

/** A user row of the admin table: the API fields, with `id` in place of `_id`. */
export interface AdminUser {
    id: string;
    username: string;
    name?: string;
    email?: string;
    role: string;
    isBanned: boolean;
    bannedReason?: string;
    bannedUntil?: string;
    profilePicture?: string;
    createdAt?: string;
    isActive: boolean;
}

type ApiAdminUser = Omit<AdminUser, "id"> & { _id: string };

export interface AdminUserForm {
    name: string;
    username: string;
    email: string;
    role: "volunteer" | "manager" | "admin";
    password: string;
    confirmPassword: string;
}

/** One page of the admin user table. */
export async function searchUsers(filters: {
    q?: string; status?: string; role?: string; sortBy?: string; sortOrder: "asc" | "desc"; page: number; limit: number;
}) {
    const res = await apiFetch<{ data: ApiAdminUser[]; meta: { totalPages: number } }>("/users/admin/search", { query: filters });
    return {
        users: res.data.map(({ _id, ...rest }) => ({ id: _id, ...rest }) as AdminUser),
        totalPages: res.meta.totalPages,
    };
}

export async function createUser(form: AdminUserForm) {
    await apiFetch("/users/admin/create", { method: "POST", body: JSON.stringify(form) });
}

export async function updateUser(id: string, form: AdminUserForm) {
    await apiFetch(`/users/admin/${id}`, { method: "PUT", body: JSON.stringify(form) });
}

export async function deleteUser(id: string) {
    await apiFetch(`/users/admin/${id}`, { method: "DELETE" });
}

/** Bans a user; the reason is optional (bulk bans send none). */
export async function banUser(id: string, reason?: string) {
    await apiFetch(`/users/admin/ban/${id}`, {
        method: "POST",
        body: reason === undefined ? undefined : JSON.stringify({ reason }),
    });
}

export async function unbanUser(id: string) {
    await apiFetch(`/users/admin/unban/${id}`, { method: "POST" });
}

export async function approveEvent(id: string) {
    return apiFetch(`/events/${id}/approve`, {
        method: "PATCH",
    });
}

export async function deleteEvent(id: string) {
    return apiFetch(`/events/${id}`, {
        method: "DELETE",
    });
}

export async function getAnalytics() {
    return apiFetch(`/admin/analytics`, {
        method: "GET",
    });
}
