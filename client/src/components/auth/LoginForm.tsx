import { useState } from "react";
import type { FormEvent } from "react";
import { motion } from "framer-motion";
import { Mail } from "../ui/icons";
import PasswordInput from "./PasswordInput";

export interface LoginFormValues {
  email: string;
  password: string;
  rememberMe: boolean;
}

interface LoginFormProps {
  onSubmit?: (values: LoginFormValues) => void;
  isSubmitting?: boolean;
  errorMessage?: string;
}

export default function LoginForm({
  onSubmit,
  isSubmitting = false,
  errorMessage,
}: LoginFormProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();

    if (isSubmitting) return;
    onSubmit?.({
      email,
      password,
      rememberMe: false,
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      {errorMessage ? (
        <div role="alert" className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {errorMessage}
        </div>
      ) : null}
      <div className="flex flex-col gap-2">
        <label htmlFor="email" className="text-sm font-semibold text-[#0F172A]">
          Work email
        </label>
        <div className="relative">
          <Mail
            className="pointer-events-none absolute left-4 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-[#64748B]"
            strokeWidth={2}
          />
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@company.com"
            className="h-12 w-full rounded-xl border border-[#E2E8F0] bg-white pl-11 pr-4 text-sm text-[#0F172A] placeholder:text-[#94A3B8] outline-none transition-all duration-150 focus:border-[#2563EB] focus:ring-4 focus:ring-[#2563EB]/10"
          />
        </div>
      </div>


      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <label htmlFor="password" className="text-sm font-semibold text-[#0F172A]">Password</label>
        </div>
        <PasswordInput id="password" value={password} onChange={setPassword} />
      </div>
      <p className="text-xs text-slate-600">Forgot your password? Contact your IT administrator to reset it.</p>
      <motion.button
        type="submit"
        disabled={isSubmitting}
        whileHover={{ scale: isSubmitting ? 1 : 1.01 }}
        whileTap={{ scale: isSubmitting ? 1 : 0.98 }}
        className="mt-2 flex h-12 w-full items-center justify-center rounded-xl bg-blue-700 text-sm font-semibold text-white shadow-sm transition-colors duration-150 hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isSubmitting ? (
          <span className="flex items-center gap-2">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
            Signing in
          </span>
        ) : (
          "Sign in"
        )}
      </motion.button>
    </form>
  );
}
