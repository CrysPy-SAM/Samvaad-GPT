import axios from "axios";
import { APP_CONFIG, STORAGE_KEYS } from "../utils/constants";

const apiClient = axios.create({
  baseURL: APP_CONFIG.API_URL,
  timeout: 30000,
  headers: {
    "Content-Type": "application/json",
  },
});

const AUTH_ENDPOINTS = [
  "/auth/login",
  "/auth/register",
  "/auth/send-otp",
  "/auth/verify-otp",
  "/auth/logout",
];

// Request interceptor
apiClient.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem(STORAGE_KEYS.TOKEN);
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    const requestUrl = error.config?.url || "";
    const isAuthEndpoint = AUTH_ENDPOINTS.some((path) =>
      requestUrl.includes(path)
    );
    const hadAuthHeader = Boolean(error.config?.headers?.Authorization);

    // Only expire session on genuine 401 from an authenticated non-auth API call.
    // Never wipe login state on 403 (e.g. CORS/permission) or invalid-password 401s.
    if (status === 401 && hadAuthHeader && !isAuthEndpoint) {
      localStorage.removeItem(STORAGE_KEYS.TOKEN);
      localStorage.removeItem(STORAGE_KEYS.USER);
      localStorage.removeItem(STORAGE_KEYS.GUEST_MESSAGES);
      localStorage.removeItem(STORAGE_KEYS.GUEST_COUNT);
      window.dispatchEvent(new Event("auth:session_expired"));
    }

    return Promise.reject(error);
  }
);

export default apiClient;
