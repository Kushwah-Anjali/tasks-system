import { useState } from "react";

import { motion } from "framer-motion";

import { useNavigate } from "react-router-dom";

import AuthLayout from "../components/layout/AuthLayout";

import LoginForm, {
    type LoginFormValues,
} from "../components/auth/LoginForm";

import { login } from "../services/authService";

import { saveCurrentUser } from "../utils/authStorage";

const getApiErrorMessage = (
    error: unknown
): string => {
    if (
        typeof error === "object" &&
        error !== null &&
        "response" in error
    ) {
        const responseError = error as {
            response?: {
                data?: {
                    message?: string;
                };
            };
        };

        return (
            responseError.response?.data
                ?.message || "Login failed"
        );
    }

    return "Login failed";
};

export default function Login() {
    const navigate = useNavigate();

    const [isSubmitting, setIsSubmitting] =
        useState(false);

    const [errorMessage, setErrorMessage] =
        useState("");

    const handleSubmit = async (
        values: LoginFormValues
    ) => {
        if (isSubmitting) return;
        try {
            setIsSubmitting(true);
            setErrorMessage("");

            const data = await login(
                values.email,
                values.password
            );

            saveCurrentUser(data.user);

            if (data.user.role === "admin") {
                navigate("/admin/accounts", { replace: true });
                return;
            }

            if (data.user.role === "manager") {
                navigate("/dashboard", {
                    replace: true,
                });

                return;
            }

            navigate("/employee-dashboard", {
                replace: true,
            });
        } catch (error: unknown) {
            setErrorMessage(
                getApiErrorMessage(error)
            );
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <AuthLayout>
            <motion.div
                initial={{
                    opacity: 0,
                    y: 12,
                }}
                animate={{
                    opacity: 1,
                    y: 0,
                }}
                transition={{
                    duration: 0.4,
                    ease: "easeOut",
                }}
                className="app-glass rounded-2xl border border-[#E2E8F0]  p-7  sm:p-9"
            >
                <div className="mb-8">
                    <h1 id="login-heading" tabIndex={-1} className="text-2xl font-bold tracking-tight text-[#0F172A]">
                        Welcome back
                    </h1>

                    <p className="mt-2 text-sm text-[#64748B]">
                        Sign in with your work
                        email to access your
                        dashboard.
                    </p>
                </div>

                <LoginForm
                    onSubmit={handleSubmit}
                    isSubmitting={
                        isSubmitting
                    }
                    errorMessage={
                        errorMessage
                    }
                />
            </motion.div>

            <p className="mt-8 text-center text-xs text-[#94A3B8]">
                &copy;{" "}
                {new Date().getFullYear()} All
                rights reserved.
            </p>
        </AuthLayout>
    );
}
