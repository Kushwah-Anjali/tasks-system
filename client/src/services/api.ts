import axios from "axios";

import {
    clearCurrentUser,
} from "../utils/authStorage";
import { mutationSuccessMessage, showToast } from "../utils/toast";


        const api = axios.create({
  baseURL: "/api",
    withCredentials: true,
    headers: {
        "Content-Type":
            "application/json",
    },
});

api.interceptors.response.use(
    (response) => {
        const method = response.config.method?.toLowerCase() || "get";
        if (["post", "patch", "put", "delete"].includes(method)) {
            const message = mutationSuccessMessage(method, response.config.url || "", response.data, response.config.data);
            if (message) showToast(message);
        }
        return response;
    },

    (error: unknown) => {
        if (
            typeof error === "object" &&
            error !== null &&
            "response" in error
        ) {
            const responseError = error as {
                response?: {
                    status?: number;
                };
            };

            if (
                responseError.response
                    ?.status === 401
            ) {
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
        }

        return Promise.reject(error);
    }
);

export default api;
