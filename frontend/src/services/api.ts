// Simple fetch wrapper for API calls
const API_BASE = (import.meta.env.VITE_API_URL as string) || '/api';

type FetchOptions = RequestInit & { query?: Record<string, string | number | boolean | undefined> };

function buildUrl(path: string, query?: Record<string, string | number | boolean | undefined>) {
  const url = new URL(path.startsWith('/') ? `${API_BASE}${path}` : `${API_BASE}/${path}`, window.location.origin);
  if (query) {
    // An unset filter is left out; String(undefined) would send "undefined".
    Object.entries(query).forEach(([k, v]) => { if (v !== undefined) url.searchParams.set(k, String(v)); });
  }
  return url.toString();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- intentional loose default: most call sites don't pin a response shape
export async function apiFetch<T = any>(path: string, opts: FetchOptions = {}): Promise<T> {
  const token = localStorage.getItem('accessToken');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(opts.headers as Record<string, string> || {}),
  };

  if (opts.body instanceof FormData) {
    delete headers['Content-Type'];
  } else if (headers['Content-Type'] === 'application/json' && opts.body && typeof opts.body === 'object') {
    opts.body = JSON.stringify(opts.body);
  }

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
    console.debug('[apiFetch] Token found, sending Authorization header');
  } else {
    console.debug('[apiFetch] No token in localStorage for path:', path);
  }

  const { query, ...fetchOpts } = opts;
  const url = buildUrl(path, query);

  let res: Response;
  try {
    res = await fetch(url, { ...fetchOpts, headers });
  } catch (err) {
    const e = new Error('Network error: failed to reach API') as Error & { isNetworkError?: boolean; original?: unknown };
    e.isNetworkError = true;
    e.original = err;
    throw e;
  }

  const contentType = res.headers.get('content-type') || '';
  let data: unknown = null;

  if (contentType.includes('application/json')) {
    try {
      data = await res.json();
    } catch {
      const text = await res.text();
      data = text ? { message: text } : null;
    }
  } else {
    const text = await res.text();
    data = text ? { message: text } : null;
  }

  if (!res.ok) {
    const body = data as { message?: string; error?: string; code?: string } | null;
    // A ban takes effect on the caller's next request (backend auth.middleware).
    if (res.status === 403 && body?.code === 'banned' && window.location.pathname !== '/banned') {
      window.location.href = '/banned';
    }
    const message = (body && (body.message || body.error)) || res.statusText || 'API error';
    throw new Error(typeof message === 'string' ? message : JSON.stringify(message));
  }

  return data as T;
}

/** apiFetch for endpoints that answer an envelope carrying `data` ({ success, data } or { status, data }); returns that data. */
export async function apiData<T>(path: string, opts: FetchOptions = {}): Promise<T> {
  const body = await apiFetch<{ data: T }>(path, opts);
  return body.data;
}

/**
 * GET a file (a calendar export) with the same auth header as apiFetch. A
 * plain link cannot carry the Bearer token, so the file is fetched and the
 * caller hands the blob to the browser. Errors are thrown as apiFetch throws them.
 */
export async function apiDownload(path: string): Promise<{ blob: Blob; disposition: string | null }> {
  const token = localStorage.getItem('accessToken');
  let res: Response;
  try {
    res = await fetch(buildUrl(path), { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  } catch (err) {
    const e = new Error('Network error: failed to reach API') as Error & { isNetworkError?: boolean; original?: unknown };
    e.isNetworkError = true;
    e.original = err;
    throw e;
  }
  if (!res.ok) {
    let message = res.statusText || 'API error';
    try {
      const body = await res.json() as { message?: string; error?: string };
      message = body.message || body.error || message;
    } catch {
      // Not JSON: keep the status text.
    }
    throw new Error(message);
  }
  return { blob: await res.blob(), disposition: res.headers.get('content-disposition') };
}

export function clearAuth() {
  localStorage.removeItem('accessToken');
}

export function setAuthToken(token: string) {
  try {
    localStorage.setItem('accessToken', token);
    console.debug('[api] set accessToken in localStorage');
    window.dispatchEvent(new Event('authTokenChanged'));
  } catch (e) {
    console.error('[api] failed to set accessToken in localStorage', e);
  }
}

// const api = {
//   get: <T = any>(path: string, opts?: FetchOptions) => apiFetch<T>(path, { ...opts, method: 'GET' }),
//   post: <T = any>(path: string, body?: any, opts?: FetchOptions) => 
//     apiFetch<T>(path, { ...opts, method: 'POST', body: body ? JSON.stringify(body) : undefined }),
//   patch: <T = any>(path: string, body?: any, opts?: FetchOptions) => 
//     apiFetch<T>(path, { ...opts, method: 'PATCH', body: body ? JSON.stringify(body) : undefined }),
//   delete: <T = any>(path: string, opts?: FetchOptions) => 
//     apiFetch<T>(path, { ...opts, method: 'DELETE' }),
//   put: <T = any>(path: string, body?: any, opts?: FetchOptions) => 
//     apiFetch<T>(path, { ...opts, method: 'PUT', body: body ? JSON.stringify(body) : undefined }),
// };

// export default api;

export default apiFetch;
