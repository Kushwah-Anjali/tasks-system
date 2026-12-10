import axios from "axios";

import {
    clearCurrentUser,
} from "../utils/authStorage";
import {
    mutationSuccessMessage,
    safeMutationErrorMessage,
    showResultDialog,
} from "../utils/resultDialog";
import { requestResultNavigation, resultDestinationForMutation } from "../utils/resultNavigation";


        const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL?.trim() || "/api",
    withCredentials: true,
    headers: {
        "Content-Type":
            "application/json",
    },
});

const mutationOrigin = new WeakMap<object, string>();
api.interceptors.request.use((config) => {
    const method = config.method?.toLowerCase() || "get";
    if (["post", "patch", "put", "delete"].includes(method)) mutationOrigin.set(config, window.location.href);
    return config;
});

api.interceptors.response.use(
    (response) => {
        const method = response.config.method?.toLowerCase() || "get";
        if (["post", "patch", "put", "delete"].includes(method)) {
            const origin = mutationOrigin.get(response.config);
            if (origin && origin !== window.location.href) return response;
            const message = mutationSuccessMessage(method, response.config.url || "", response.data, response.config.data);
            if (message) {
                const destination = resultDestinationForMutation(method, response.config.url || "");
                window.setTimeout(() => {
                    void showResultDialog({
                        icon: "success",
                        title: "Success",
                        message,
                        ...(destination ? { afterConfirm: () => requestResultNavigation(destination) } : {}),
                    });
                }, 0);
            }
        }
        return response;
    },

    (error: unknown) => {
        const request = axios.isAxiosError(error) ? error.config : undefined;
        const status = axios.isAxiosError(error) ? error.response?.status : undefined;
        const method = request?.method?.toLowerCase() || "get";
        const url = request?.url || "";
        const isMutation = ["post", "patch", "put", "delete"].includes(method);
        const origin = request ? mutationOrigin.get(request) : undefined;
        const operation = isMutation
            ? mutationSuccessMessage(method, url, undefined, request?.data)
            : null;

        if (status === 401) {
            clearCurrentUser();

            const isLoginPage =
                window.location.pathname ===
                "/login";

            if (!isLoginPage) {
                window.location.replace(
                    "/login"
                );
            }
        }

        if (operation && status !== 401 && (!origin || origin === window.location.href)) {
            const fallback = status === undefined
                ? "Unable to connect. Check your connection and try again."
                : status >= 500
                    ? "We couldn't complete this action. Please try again."
                    : "Please review your information and try again.";
            void showResultDialog({
                icon: "error",
                title: "Action failed",
                message: safeMutationErrorMessage(error, fallback),
            });
        }

        return Promise.reject(error);
    }
);

export default api;
