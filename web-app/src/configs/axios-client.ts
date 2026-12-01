import axios, { AxiosError, AxiosHeaders, type AxiosRequestConfig, type AxiosResponse } from 'axios';
import { API_BASE_URL } from './domain-config';
import { AUTH_BASEURL, AUTH_ENDPOINTS } from '@/configs/base-url.config';

interface CustomRequestConfig extends AxiosRequestConfig {
  public?: boolean;
  marketingPrivacy?: boolean;
}

declare module 'axios' {
  interface AxiosRequestConfig {
    /** Skip session CSRF headers and authenticated-session error handling. */
    public?: boolean;
    /** Suppress unsafe logging for authorized reference lookups used by marketing. */
    marketingPrivacy?: boolean;
  }
}

interface AxiosErrorResponse {
  message?: string | string[] | { message?: string };
}

const axiosClientInstance = axios.create({ baseURL: API_BASE_URL, withCredentials: true });
let csrfToken: string | null = null;
let csrfRequest: Promise<string | null> | null = null;
let csrfGeneration = 0;

const AUTH_SESSION_TRANSITIONS = [
  AUTH_ENDPOINTS.LOGIN,
  AUTH_ENDPOINTS.REGISTER,
  AUTH_ENDPOINTS.LOGOUT,
  AUTH_ENDPOINTS.LOGIN_MFA_VERIFY,
  AUTH_ENDPOINTS.PASSKEY_LOGIN_VERIFY,
].map((endpoint) => `${AUTH_BASEURL}${endpoint}`);

function resetCsrfState(): void {
  csrfGeneration += 1;
  csrfToken = null;
  csrfRequest = null;
}

async function getCsrfToken(): Promise<string | null> {
  if (csrfToken) return csrfToken;
  if (!csrfRequest) {
    const requestGeneration = csrfGeneration;
    csrfRequest = axiosClientInstance
      .get(`${AUTH_BASEURL}/csrf`, { public: true, withCredentials: true })
      .then((response) => {
        const body = response.data as { data?: { csrfToken?: unknown }; csrfToken?: unknown };
        const token = body?.data?.csrfToken ?? body?.csrfToken;
        const resolvedToken = typeof token === 'string' ? token : null;
        if (requestGeneration === csrfGeneration) csrfToken = resolvedToken;
        return resolvedToken;
      })
      .catch(() => null)
      .finally(() => { csrfRequest = null; });
  }
  return csrfRequest;
}

axiosClientInstance.interceptors.request.use(async (config) => {
  config.headers = AxiosHeaders.from(config.headers);
  config.withCredentials = true;
  const method = config.method?.toUpperCase() ?? 'GET';
  if (!config.public && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    const token = await getCsrfToken();
    if (token) config.headers.set('X-CSRF-Token', token);
  }
  return config;
});

axiosClientInstance.interceptors.response.use(
  (response: AxiosResponse) => {
    if (AUTH_SESSION_TRANSITIONS.some((path) => response.config.url?.endsWith(path))) {
      resetCsrfState();
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('auth:session-changed'));
    }
    return response;
  },
  async (error: unknown) => {
    if (!(error instanceof AxiosError)) return Promise.reject(error);
    const config = error.config as CustomRequestConfig | undefined;
    const data = error.response?.data as AxiosErrorResponse | undefined;
    const message = typeof data?.message === 'string'
      ? data.message
      : Array.isArray(data?.message)
        ? data.message.join(', ')
        : typeof data?.message === 'object' && data.message?.message
          ? data.message.message
          : error.message || 'Server Error';
    // Marketing errors can contain voucher/customer input even before controller execution.
    // Its adapter reports only fixed safe messages; never log the upstream message here.
    if (!config?.marketingPrivacy && !/(?:^|\/)marketing-growth(?:\/|$)/.test((config?.url ?? '').split(/[?#]/, 1)[0])) {
      console.error('API Error:', message);
    }
    if (error.response?.status === 401 && !config?.public && typeof window !== 'undefined') {
      resetCsrfState();
      window.dispatchEvent(new Event('auth:logout'));
    }
    return Promise.reject(error);
  },
);

export default axiosClientInstance;
