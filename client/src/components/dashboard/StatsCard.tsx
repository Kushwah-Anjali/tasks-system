import { ArrowRight } from "../ui/icons";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

export interface StatCard {
  label: string;
  value?: string;
  icon: ReactNode;
  tone?: "blue" | "green" | "red" | "amber";
  to?: string;
  actionLabel?: string;
  action?: {
    label: string;
    to: string;
  };
}

type StatsCardProps = StatCard;

const cardTones = {
  blue: "border-blue-200 bg-blue-50/50",
  green: "border-green-200 bg-green-50/50",
  red: "border-red-200 bg-red-50/50",
  amber: "border-amber-200 bg-amber-50/50",
};

const iconTones = {
  blue: "bg-blue-100 text-blue-800",
  green: "bg-green-100 text-green-800",
  red: "bg-red-100 text-red-800",
  amber: "bg-amber-100 text-amber-900",
};

const shortcutTones = {
  blue: "text-blue-800",
  green: "text-green-800",
  red: "text-red-800",
  amber: "text-amber-900",
};

const interactiveTones = {
  blue: "group-hover:border-blue-300 group-hover:bg-blue-100/70 group-focus-visible:border-blue-400 group-active:bg-blue-100",
  green: "group-hover:border-green-300 group-hover:bg-green-100/70 group-focus-visible:border-green-400 group-active:bg-green-100",
  red: "group-hover:border-red-300 group-hover:bg-red-100/70 group-focus-visible:border-red-400 group-active:bg-red-100",
  amber: "group-hover:border-amber-300 group-hover:bg-amber-100/70 group-focus-visible:border-amber-400 group-active:bg-amber-100",
};

export default function StatsCard({
  label,
  value,
  icon,
  tone = "blue",
  to,
  actionLabel,
  action,
}: StatsCardProps) {
  const content = (
    <div className={`app-glass flex min-h-[5.25rem] min-w-0 items-center gap-2.5 rounded-xl border px-3 py-2.5 shadow-sm ${cardTones[tone]} ${to ? `transition-colors duration-200 group-hover:shadow-md ${interactiveTones[tone]}` : ""}`}>
      <span className={`app-shortcut-icon ${iconTones[tone]}`} aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        {value !== undefined ? (
          <p className="break-all text-[clamp(1.125rem,4vw,1.5rem)] font-bold leading-7 tracking-tight text-[#0F172A] tabular-nums">
            {value}
          </p>
        ) : null}
        <p className="break-words text-xs font-semibold leading-4 text-[#334155]">{label}</p>
        {to && actionLabel ? <span className={`mt-1 inline-flex min-h-5 items-center gap-1 text-xs font-semibold ${shortcutTones[tone]}`}>
          {actionLabel}<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </span> : null}
        {!to && action ? (
          <Link
            to={action.to}
            className="mt-1 inline-flex min-h-11 items-center justify-center gap-1 rounded-lg bg-blue-700 px-2.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            {action.label}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        ) : null}
      </div>
    </div>
  );

  if (to) {
    return <Link to={to} className="group block min-w-0 cursor-pointer touch-manipulation rounded-xl outline-none transition-transform duration-200 ease-out hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 active:translate-y-0 active:scale-[0.99] motion-reduce:transition-none motion-reduce:hover:translate-y-0 motion-reduce:active:scale-100">{content}</Link>;
  }

  return content;
}
