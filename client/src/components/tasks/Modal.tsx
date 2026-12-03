import type { ReactNode } from "react";
import AppModal from "../ui/AppModal";

export default function Modal({ open, title, children, onClose }: {
  open: boolean;
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  return <AppModal open={open} title={title} onClose={onClose}>{children}</AppModal>;
}
